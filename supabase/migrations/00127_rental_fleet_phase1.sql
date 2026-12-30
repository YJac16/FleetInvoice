-- =============================================================================
-- 00127: Uber / Taxi Rental Fleet, Phase 1 (PREVIEW / DEMO ONLY)
--
-- Not applied to any remote database. Needs 00123 (access helpers, feature flags) and
-- 00126 (vehicle costs). Does NOT use or change 00124 / 00125.
--
--  * vehicles.fleet_label / drivers.fleet_label  'staff_travel' (default) | 'rental_fleet'.
--    Rental cars/drivers can never be assigned to trips (trigger), and rental vehicles are
--    left out of Staff & Travel profitability (00126 functions re-created with one filter).
--  * rental_* tables, org scoped, RLS on, admin read only (rental_access = organisation_admin
--    / platform owner + Scale + feature flag). No client write grants: every write is a
--    SECURITY DEFINER RPC that checks rental_access, the organisation, and writes the audit log.
--  * rental_ledger + rental_allocations are append-only (trigger). Corrections are new rows.
--  * Payment waterfall rental_i_allocate(): oldest unpaid rent (incl. this week) -> overdue
--    fine/excess/repair oldest first -> due this week -> due deposit top-ups -> credit.
--  * Handover gate rental_i_gate_check(): no override. Check-in tokens: sha256 only; public
--    RPCs are service_role only (the Next.js route calls them after its own checks).
--  * Private bucket 'rental-files': org admins read, no client insert/update/delete.
-- Rollback: supabase/rollback-00127.sql (undoes only 00127).
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 0. Helpers and feature flag
-- ---------------------------------------------------------------------------

insert into public.platform_feature_flags (key, label, description, default_enabled)
values (
  'rental_fleet_module',
  'Rental Fleet',
  'Kill switch for the Uber / Taxi Rental Fleet module (Scale plan, admins only).',
  true
)
on conflict (key) do nothing;

create or replace function public.rental_access(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
     and p_org is not null
     and (
       public.is_platform_owner()
       or exists (
         select 1
           from public.organisation_members m
          where m.organisation_id = p_org
            and m.user_id = auth.uid()
            and m.status = 'active'
            and m.deleted_at is null
            and m.role::text = 'organisation_admin'
       )
     )
     and public.org_is_scale(p_org)
     and public.platform_feature_enabled('rental_fleet_module', p_org);
$$;

create or replace function public.rental_today()
returns date language sql stable as $$
  select (now() at time zone 'Africa/Johannesburg')::date;
$$;

-- Monday of the week of a date (weeks run Monday..Sunday, SAST).
create or replace function public.rental_week_start(p_d date)
returns date language sql immutable as $$
  select (p_d - ((extract(isodow from p_d)::int) - 1))::date;
$$;

create or replace function public.rental_append_only()
returns trigger
language plpgsql
as $$
begin
  -- Deleting through a parent cascade (organisation / driver removal) runs one trigger level deeper.
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then
    return old;
  end if;
  raise exception 'rental_append_only: % is append-only, post a correcting entry instead', tg_table_name
    using errcode = '42501';
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. Fleet label on existing tables (existing rows default to staff_travel)
-- ---------------------------------------------------------------------------

alter table public.vehicles add column if not exists fleet_label text not null default 'staff_travel';
alter table public.drivers add column if not exists fleet_label text not null default 'staff_travel';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'vehicles_fleet_label_check') then
    alter table public.vehicles add constraint vehicles_fleet_label_check
      check (fleet_label in ('staff_travel', 'rental_fleet'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'drivers_fleet_label_check') then
    alter table public.drivers add constraint drivers_fleet_label_check
      check (fleet_label in ('staff_travel', 'rental_fleet'));
  end if;
end $$;

create index if not exists vehicles_org_fleet_label_idx on public.vehicles (organisation_id, fleet_label);
create index if not exists drivers_org_fleet_label_idx on public.drivers (organisation_id, fleet_label);

-- No rental trips: a rental car or driver can never be put on a staff trip.
create or replace function public.rental_block_trip_assignment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.vehicles v where v.id = new.vehicle_id and v.fleet_label = 'rental_fleet')
     or exists (select 1 from public.drivers d where d.id = new.driver_id and d.fleet_label = 'rental_fleet') then
    raise exception 'rental_fleet_no_trips: rental vehicles and drivers cannot be assigned to trips'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists rental_block_trip_assignment on public.trip_assignments;
create trigger rental_block_trip_assignment
before insert or update of driver_id, vehicle_id on public.trip_assignments
for each row execute function public.rental_block_trip_assignment();

-- ---------------------------------------------------------------------------
-- 2. Settings, profiles, compliance, insurance
-- ---------------------------------------------------------------------------

create table if not exists public.rental_settings (
  organisation_id uuid primary key references public.organisations (id) on delete cascade,
  checkin_dow smallint not null default 0,          -- 0 = Sunday
  checkin_time time not null default '18:00',       -- SAST
  settlement_dow smallint not null default 1,       -- 1 = Monday
  weekly_km_limit integer not null default 3000,
  cap_deposit_factor numeric(5, 2) not null default 1.0,
  cap_rent_factor numeric(5, 2) not null default 1.5,
  checkin_grace_days integer not null default 2,
  missed_pause_after integer not null default 2,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default timezone('utc', now()),
  constraint rental_settings_dow_check check (checkin_dow between 0 and 6 and settlement_dow between 0 and 6),
  constraint rental_settings_values_check check (
    weekly_km_limit > 0 and cap_deposit_factor >= 0 and cap_rent_factor >= 0
    and checkin_grace_days between 0 and 14 and missed_pause_after between 1 and 10
  )
);

create table if not exists public.rental_vehicle_profiles (
  vehicle_id uuid primary key references public.vehicles (id) on delete cascade,
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  status text not null default 'available',
  key_location text,
  spare_key_location text,
  tracker_provider text,
  tracker_reference text,
  tracker_working boolean,
  notes text,
  status_changed_at timestamptz not null default timezone('utc', now()),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint rental_vehicle_profiles_status_check
    check (status in ('available', 'rented', 'workshop', 'impounded', 'missing', 'retired'))
);

create table if not exists public.rental_vehicle_status_log (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  status text not null,
  from_at timestamptz not null default timezone('utc', now()),
  note text
);
create index if not exists rental_vehicle_status_log_idx on public.rental_vehicle_status_log (vehicle_id, from_at);

create table if not exists public.rental_driver_profiles (
  driver_id uuid primary key references public.drivers (id) on delete cascade,
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  status text not null default 'awaiting_approval',
  is_foreign boolean not null default false,
  emergency_contact_name text,
  emergency_contact_phone text,
  platform_name text,             -- Uber / Bolt
  platform_profile_ref text,
  cap_review_until date,          -- admin reviewed the over-cap driver; handovers allowed until this date
  cap_review_note text,
  status_note text,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint rental_driver_profiles_status_check
    check (status in ('awaiting_approval', 'approved', 'deactivated', 'suspended', 'ended'))
);

create table if not exists public.rental_compliance_items (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  driver_id uuid references public.drivers (id) on delete cascade,
  vehicle_id uuid references public.vehicles (id) on delete cascade,
  item_key text not null,
  present boolean not null default true,
  expires_on date,
  document_path text,
  note text,
  verified_by uuid references auth.users (id) on delete set null,
  verified_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint rental_compliance_items_subject_check check ((driver_id is null) <> (vehicle_id is null)),
  constraint rental_compliance_items_key_check check (
    item_key in ('id_document', 'work_permit', 'proof_of_address', 'platform_profile', 'cof_roadworthy')
  )
);
create unique index if not exists rental_compliance_driver_uidx
  on public.rental_compliance_items (driver_id, item_key) where driver_id is not null;
create unique index if not exists rental_compliance_vehicle_uidx
  on public.rental_compliance_items (vehicle_id, item_key) where vehicle_id is not null;

create table if not exists public.rental_insurance_cover (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  insurer text not null,
  policy_number text,
  valid_from date not null,
  valid_to date not null,
  covers_vehicle boolean not null default false,   -- confirmed with the insurer: this car is covered
  confirmed_by uuid references auth.users (id) on delete set null,
  confirmed_at timestamptz,
  document_path text,
  created_at timestamptz not null default timezone('utc', now()),
  constraint rental_insurance_dates_check check (valid_to >= valid_from)
);
create index if not exists rental_insurance_vehicle_idx on public.rental_insurance_cover (vehicle_id, valid_to);

create table if not exists public.rental_insurance_drivers (
  insurance_id uuid not null references public.rental_insurance_cover (id) on delete cascade,
  driver_id uuid not null references public.drivers (id) on delete cascade,
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  primary key (insurance_id, driver_id)
);

-- ---------------------------------------------------------------------------
-- 3. Agreements and handovers
-- ---------------------------------------------------------------------------

create table if not exists public.rental_agreements (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete restrict,
  driver_id uuid not null references public.drivers (id) on delete restrict,   -- main driver (debt follows them)
  weekly_rent numeric(12, 2) not null,
  payment_day smallint not null default 1,          -- 0 = Sunday .. 6 = Saturday
  deposit_required numeric(12, 2) not null default 0,
  deposit_plan_weekly numeric(12, 2),               -- weekly top-up instalment, null = paid up front
  reduced_rent_rules text,
  start_date date not null,
  planned_end_date date,
  end_date date,                                    -- confirmed end: no weekly charge after this
  end_type text,
  end_reason text,
  status text not null default 'draft',
  signed_at timestamptz,
  signed_document_path text,
  settled_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint rental_agreements_status_check check (status in ('draft', 'active', 'ended')),
  constraint rental_agreements_end_type_check
    check (end_type is null or end_type in ('normal', 'termination', 'absconding', 'theft')),
  constraint rental_agreements_money_check check (
    weekly_rent > 0 and deposit_required >= 0 and (deposit_plan_weekly is null or deposit_plan_weekly > 0)
  ),
  constraint rental_agreements_dow_check check (payment_day between 0 and 6),
  constraint rental_agreements_end_check check (status <> 'ended' or (end_date is not null and end_type is not null))
);
create unique index if not exists rental_agreements_live_vehicle_uidx
  on public.rental_agreements (vehicle_id) where status in ('draft', 'active');
create unique index if not exists rental_agreements_live_driver_uidx
  on public.rental_agreements (driver_id) where status in ('draft', 'active');
create index if not exists rental_agreements_org_idx on public.rental_agreements (organisation_id, status);

create table if not exists public.rental_agreement_drivers (
  agreement_id uuid not null references public.rental_agreements (id) on delete cascade,
  driver_id uuid not null references public.drivers (id) on delete restrict,
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  role text not null default 'relief',
  primary key (agreement_id, driver_id),
  constraint rental_agreement_drivers_role_check check (role in ('main', 'relief'))
);

create table if not exists public.rental_rent_reductions (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  agreement_id uuid not null references public.rental_agreements (id) on delete cascade,
  from_week date not null,
  to_week date not null,
  reduced_rent numeric(12, 2) not null,
  reason text not null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  constraint rental_rent_reductions_check check (
    to_week >= from_week and reduced_rent >= 0 and char_length(btrim(reason)) > 0
  )
);

create table if not exists public.rental_handovers (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  agreement_id uuid not null references public.rental_agreements (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete restrict,
  driver_id uuid not null references public.drivers (id) on delete restrict,
  kind text not null,
  is_final boolean not null default true,     -- return only: false = swap to a relief driver, the rental continues
  occurred_at timestamptz not null default timezone('utc', now()),
  odometer integer not null,
  fuel_level text not null,
  spare_wheel boolean not null,
  jack boolean not null,
  tools boolean not null,
  keys_count smallint not null,
  tracker_working boolean not null,
  damage_notes text,
  driver_signed_at timestamptz,
  office_signed_by uuid references auth.users (id) on delete set null,
  office_signed_at timestamptz,
  office_completed_reason text,               -- return only: office completed it because the driver would not sign
  created_at timestamptz not null default timezone('utc', now()),
  constraint rental_handovers_kind_check check (kind in ('handover', 'return')),
  constraint rental_handovers_fuel_check check (fuel_level in ('empty', 'quarter', 'half', 'three_quarter', 'full')),
  constraint rental_handovers_odometer_check check (odometer >= 0 and keys_count >= 0),
  constraint rental_handovers_sign_check check (
    office_signed_at is not null
    and (driver_signed_at is not null or (kind = 'return' and char_length(btrim(coalesce(office_completed_reason, ''))) > 0))
  )
);
create index if not exists rental_handovers_vehicle_idx on public.rental_handovers (vehicle_id, occurred_at);
create index if not exists rental_handovers_agreement_idx on public.rental_handovers (agreement_id, occurred_at);

create table if not exists public.rental_handover_photos (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  handover_id uuid not null references public.rental_handovers (id) on delete cascade,
  angle text not null,
  storage_path text not null,
  taken_at timestamptz not null,
  constraint rental_handover_photos_angle_check
    check (angle in ('dash_odometer', 'front_left', 'front_right', 'rear_left', 'rear_right', 'damage', 'other'))
);
create index if not exists rental_handover_photos_idx on public.rental_handover_photos (handover_id);

-- ---------------------------------------------------------------------------
-- 4. Ledger (append-only), payments, allocations
-- ---------------------------------------------------------------------------

create table if not exists public.rental_ledger (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  driver_id uuid not null references public.drivers (id) on delete restrict,   -- the debt follows the driver
  agreement_id uuid references public.rental_agreements (id) on delete restrict,
  vehicle_id uuid references public.vehicles (id) on delete restrict,
  bucket text not null default 'account',      -- account | deposit | closed_debt
  entry_type text not null,
  amount numeric(12, 2) not null,              -- account: + owed by driver, - credit. deposit: + held, - released.
  week_start date,
  due_date date,
  reason text,
  document_path text,
  ref_id uuid,                                  -- fine id / payment id / charge id this row belongs to
  instalment_group uuid,
  instalment_no smallint,
  instalment_total smallint,
  received_by text,
  note text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  constraint rental_ledger_bucket_check check (bucket in ('account', 'deposit', 'closed_debt')),
  constraint rental_ledger_type_check check (entry_type in (
    'rent', 'fine', 'excess', 'repair', 'adjustment', 'deposit_topup',
    'payment', 'deposit_in', 'deposit_deducted', 'deposit_applied', 'deposit_refund',
    'closed_debt_out', 'closed_debt_in', 'closed_debt_collect', 'closed_debt_writeoff'
  )),
  constraint rental_ledger_amount_check check (amount <> 0),
  constraint rental_ledger_sign_check check (
    case entry_type
      when 'rent' then bucket = 'account' and amount > 0
      when 'fine' then bucket = 'account' and amount > 0
      when 'excess' then bucket = 'account' and amount > 0
      when 'repair' then bucket = 'account' and amount > 0
      when 'deposit_topup' then bucket = 'account' and amount > 0
      when 'adjustment' then bucket = 'account'
      when 'payment' then bucket = 'account' and amount < 0
      when 'deposit_applied' then bucket = 'account' and amount < 0
      when 'closed_debt_out' then bucket = 'account' and amount < 0
      when 'deposit_in' then bucket = 'deposit' and amount > 0
      when 'deposit_deducted' then bucket = 'deposit' and amount < 0
      when 'deposit_refund' then bucket = 'deposit' and amount < 0
      when 'closed_debt_in' then bucket = 'closed_debt' and amount > 0
      when 'closed_debt_collect' then bucket = 'closed_debt' and amount < 0
      when 'closed_debt_writeoff' then bucket = 'closed_debt' and amount < 0
    end
  ),
  -- Fines, excess and repair contributions need a reason and a document; adjustments need a reason.
  constraint rental_ledger_reason_check check (
    case
      when entry_type in ('fine', 'excess', 'repair') then
        char_length(btrim(coalesce(reason, ''))) > 0 and char_length(btrim(coalesce(document_path, ''))) > 0
      when entry_type in ('adjustment', 'closed_debt_writeoff') then char_length(btrim(coalesce(reason, ''))) > 0
      else true
    end
  ),
  constraint rental_ledger_due_check check (
    entry_type not in ('rent', 'fine', 'excess', 'repair', 'deposit_topup') or due_date is not null
  )
);
create index if not exists rental_ledger_driver_idx on public.rental_ledger (driver_id, created_at);
create index if not exists rental_ledger_org_idx on public.rental_ledger (organisation_id, entry_type);
create index if not exists rental_ledger_vehicle_idx on public.rental_ledger (vehicle_id) where vehicle_id is not null;
-- Idempotent weekly charge: one rent row and one top-up row per agreement and week.
create unique index if not exists rental_ledger_rent_week_uidx
  on public.rental_ledger (agreement_id, week_start) where entry_type = 'rent';
create unique index if not exists rental_ledger_topup_week_uidx
  on public.rental_ledger (agreement_id, week_start) where entry_type = 'deposit_topup';

drop trigger if exists rental_ledger_append_only on public.rental_ledger;
create trigger rental_ledger_append_only
before update or delete on public.rental_ledger
for each row execute function public.rental_append_only();
drop trigger if exists rental_ledger_no_truncate on public.rental_ledger;
create trigger rental_ledger_no_truncate
before truncate on public.rental_ledger
for each statement execute function public.rental_append_only();

create table if not exists public.rental_payments (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  driver_id uuid not null references public.drivers (id) on delete restrict,
  agreement_id uuid references public.rental_agreements (id) on delete restrict,
  amount numeric(12, 2) not null,
  method text not null,                          -- eft | cash
  source text not null default 'office',         -- office | driver_proof
  received_by text,                              -- who received the cash
  received_on date,
  reference text,
  proof_path text,
  deposit_marked boolean not null default false, -- goes straight to the deposit, not income
  status text not null default 'pending',        -- a proof counts only once confirmed
  confirmed_by uuid references auth.users (id) on delete set null,
  confirmed_at timestamptz,
  reject_reason text,
  ledger_id uuid references public.rental_ledger (id) on delete restrict,
  created_at timestamptz not null default timezone('utc', now()),
  constraint rental_payments_method_check check (method in ('eft', 'cash')),
  constraint rental_payments_source_check check (source in ('office', 'driver_proof')),
  constraint rental_payments_status_check check (status in ('pending', 'confirmed', 'rejected')),
  constraint rental_payments_amount_check check (amount > 0),
  constraint rental_payments_cash_check check (
    method <> 'cash' or char_length(btrim(coalesce(received_by, ''))) > 0
  )
);
create index if not exists rental_payments_driver_idx on public.rental_payments (driver_id, created_at);
create index if not exists rental_payments_pending_idx on public.rental_payments (organisation_id) where status = 'pending';

create table if not exists public.rental_allocations (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  driver_id uuid not null references public.drivers (id) on delete restrict,
  source_ledger_id uuid not null references public.rental_ledger (id) on delete restrict,  -- payment / credit
  charge_ledger_id uuid not null references public.rental_ledger (id) on delete restrict,
  kind text not null default 'auto',             -- auto | reallocation | closed_debt
  amount numeric(12, 2) not null,                -- negative = a reversal
  reason text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  constraint rental_allocations_kind_check check (kind in ('auto', 'reallocation', 'closed_debt')),
  constraint rental_allocations_amount_check check (amount <> 0),
  constraint rental_allocations_reason_check check (
    kind <> 'reallocation' or char_length(btrim(coalesce(reason, ''))) > 0
  )
);
create index if not exists rental_allocations_charge_idx on public.rental_allocations (charge_ledger_id);
create index if not exists rental_allocations_source_idx on public.rental_allocations (source_ledger_id);
create index if not exists rental_allocations_driver_idx on public.rental_allocations (driver_id);

drop trigger if exists rental_allocations_append_only on public.rental_allocations;
create trigger rental_allocations_append_only
before update or delete on public.rental_allocations
for each row execute function public.rental_append_only();
drop trigger if exists rental_allocations_no_truncate on public.rental_allocations;
create trigger rental_allocations_no_truncate
before truncate on public.rental_allocations
for each statement execute function public.rental_append_only();

-- Closed-rental debt: what is still owed after the deposit was applied (outside active arrears).
create table if not exists public.rental_closed_debts (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  driver_id uuid not null references public.drivers (id) on delete restrict,
  agreement_id uuid not null references public.rental_agreements (id) on delete restrict,
  amount numeric(12, 2) not null,
  status text not null default 'open',           -- open | collected | written_off
  closed_reason text,
  created_at timestamptz not null default timezone('utc', now()),
  constraint rental_closed_debts_status_check check (status in ('open', 'collected', 'written_off')),
  constraint rental_closed_debts_amount_check check (amount > 0)
);

-- ---------------------------------------------------------------------------
-- 5. Fines, impoundments, deactivations
-- ---------------------------------------------------------------------------

create table if not exists public.rental_fines (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete restrict,
  driver_id uuid references public.drivers (id) on delete restrict,   -- the holder at the offence time
  offence_at timestamptz not null,
  notice_number text not null,
  authority text not null,
  amount numeric(12, 2) not null default 0,
  issued_on date,
  due_on date,
  nomination_deadline date,                       -- the deadline printed on the notice
  status text not null default 'received',        -- received | nominated | accepted | transferred | rejected
  status_note text,
  document_path text,
  charged_at timestamptz,                         -- charging the driver does not close nomination tracking
  charged_by uuid references auth.users (id) on delete set null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint rental_fines_status_check
    check (status in ('received', 'nominated', 'accepted', 'transferred', 'rejected')),
  constraint rental_fines_amount_check check (amount >= 0)
);
create index if not exists rental_fines_org_idx on public.rental_fines (organisation_id, status);

create table if not exists public.rental_impoundments (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete restrict,
  driver_id uuid references public.drivers (id) on delete restrict,
  place text not null,
  impounded_on date not null,
  fees numeric(12, 2) not null default 0,
  fee_payer text not null default 'owner',        -- owner | driver
  release_papers_path text,
  released_on date,
  rent_effect text not null default 'continues',  -- continues | reduced | stops
  reduced_rent numeric(12, 2),
  notes text,
  created_at timestamptz not null default timezone('utc', now()),
  constraint rental_impoundments_payer_check check (fee_payer in ('owner', 'driver')),
  constraint rental_impoundments_effect_check check (
    rent_effect in ('continues', 'reduced', 'stops')
    and (rent_effect <> 'reduced' or (reduced_rent is not null and reduced_rent >= 0))
  ),
  constraint rental_impoundments_dates_check check (released_on is null or released_on >= impounded_on)
);

create table if not exists public.rental_deactivations (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  driver_id uuid not null references public.drivers (id) on delete restrict,
  platform text not null,                         -- Uber | Bolt | other
  deactivated_on date not null,
  reason text not null,
  rent_effect text not null default 'continues',
  reduced_rent numeric(12, 2),
  reinstated_on date,
  created_at timestamptz not null default timezone('utc', now()),
  constraint rental_deactivations_effect_check check (
    rent_effect in ('continues', 'reduced', 'stops')
    and (rent_effect <> 'reduced' or (reduced_rent is not null and reduced_rent >= 0))
  ),
  constraint rental_deactivations_dates_check check (reinstated_on is null or reinstated_on >= deactivated_on)
);

-- ---------------------------------------------------------------------------
-- 6. Weekly check-ins and tokens
-- ---------------------------------------------------------------------------

create table if not exists public.rental_checkin_tokens (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  agreement_id uuid not null references public.rental_agreements (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  driver_id uuid not null references public.drivers (id) on delete cascade,
  week_start date not null,
  token_hash text not null,                       -- sha256 hex of 32 random bytes; the token itself is never stored
  expires_at timestamptz not null,
  locked_at timestamptz,
  revoked_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  constraint rental_checkin_tokens_hash_check check (token_hash ~ '^[0-9a-f]{64}$')
);
create unique index if not exists rental_checkin_tokens_hash_uidx on public.rental_checkin_tokens (token_hash);
create unique index if not exists rental_checkin_tokens_active_uidx
  on public.rental_checkin_tokens (agreement_id, driver_id, week_start) where revoked_at is null;

create table if not exists public.rental_token_failures (
  id bigint generated always as identity primary key,
  ip_hash text not null,
  at timestamptz not null default timezone('utc', now())
);
create index if not exists rental_token_failures_idx on public.rental_token_failures (ip_hash, at);

create table if not exists public.rental_checkins (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  agreement_id uuid not null references public.rental_agreements (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  driver_id uuid not null references public.drivers (id) on delete cascade,
  token_id uuid references public.rental_checkin_tokens (id) on delete set null,
  week_start date not null,
  submitted_at timestamptz not null default timezone('utc', now()),
  odometer integer not null,
  odometer_flags text[] not null default '{}',
  odometer_status text not null default 'accepted',   -- accepted | flagged | corrected | rejected
  corrected_odometer integer,
  review_note text,
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  all_ok boolean not null default true,
  issues text[] not null default '{}',
  notes text,
  needs_attention boolean not null default false,     -- brakes / warning lights
  acknowledged_by uuid references auth.users (id) on delete set null,
  acknowledged_at timestamptz,
  constraint rental_checkins_status_check check (odometer_status in ('accepted', 'flagged', 'corrected', 'rejected')),
  constraint rental_checkins_odometer_check check (odometer >= 0),
  constraint rental_checkins_issues_check check (
    issues <@ array['tyres', 'brakes', 'windscreen', 'lights', 'warning_lights', 'cleanliness', 'missing_spare_tools', 'new_damage']::text[]
  )
);
create unique index if not exists rental_checkins_token_uidx on public.rental_checkins (token_id) where token_id is not null;
create index if not exists rental_checkins_vehicle_idx on public.rental_checkins (vehicle_id, submitted_at);
create index if not exists rental_checkins_week_idx on public.rental_checkins (agreement_id, week_start);

create table if not exists public.rental_checkin_photos (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  checkin_id uuid not null references public.rental_checkins (id) on delete cascade,
  kind text not null,
  storage_path text not null,
  taken_at timestamptz not null default timezone('utc', now()),
  constraint rental_checkin_photos_kind_check
    check (kind in ('dash_odometer', 'selfie', 'exterior', 'damage', 'payment_proof'))
);
create index if not exists rental_checkin_photos_idx on public.rental_checkin_photos (checkin_id);

-- ---------------------------------------------------------------------------
-- 7. RLS: admins read (rental_access); nobody writes tables directly
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array[
    'rental_settings', 'rental_vehicle_profiles', 'rental_vehicle_status_log', 'rental_driver_profiles',
    'rental_compliance_items', 'rental_insurance_cover', 'rental_insurance_drivers', 'rental_agreements',
    'rental_agreement_drivers', 'rental_rent_reductions', 'rental_handovers', 'rental_handover_photos',
    'rental_ledger', 'rental_payments', 'rental_allocations', 'rental_closed_debts', 'rental_fines',
    'rental_impoundments', 'rental_deactivations', 'rental_checkin_tokens', 'rental_checkins',
    'rental_checkin_photos'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select using (public.rental_access(organisation_id))', t || '_select', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

-- The failure counter is service-only: RLS on, no policy, no grant.
alter table public.rental_token_failures enable row level security;
revoke all on public.rental_token_failures from anon, authenticated;

-- Token hashes are never readable by clients, not even admins.
revoke select on public.rental_checkin_tokens from authenticated;
grant select (id, organisation_id, agreement_id, vehicle_id, driver_id, week_start, expires_at, locked_at,
              revoked_at, created_by, created_at)
  on public.rental_checkin_tokens to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Private bucket: org admins read, no client insert / update / delete
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'rental-files', 'rental-files', false, 10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Path: <organisation_id>/<area>/<id>/<file>. Never raises on bad input.
create or replace function public.rental_file_path_allowed(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_first text;
begin
  if auth.uid() is null or p_name is null then
    return false;
  end if;
  v_first := split_part(p_name, '/', 1);
  if v_first !~ '^[0-9a-fA-F-]{36}$' then
    return false;
  end if;
  return public.rental_access(v_first::uuid);
end;
$$;

revoke all on function public.rental_file_path_allowed(text) from public, anon;
grant execute on function public.rental_file_path_allowed(text) to authenticated;

drop policy if exists rental_files_storage_select on storage.objects;
create policy rental_files_storage_select on storage.objects
  for select to authenticated
  using (bucket_id = 'rental-files' and public.rental_file_path_allowed(name));
-- No insert / update / delete policy for clients: uploads run server-side with the service role.

-- ---------------------------------------------------------------------------
-- 9. Internal functions (no auth check; executed only inside the RPCs below,
--    by the service role, or by the demo seed). Never granted to clients.
-- ---------------------------------------------------------------------------

create or replace function public.rental_i_settings(p_org uuid)
returns public.rental_settings
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select s from public.rental_settings s where s.organisation_id = p_org),
    row(p_org, 0::smallint, '18:00'::time, 1::smallint, 3000, 1.0::numeric, 1.5::numeric, 2, 2, null::uuid, now())::public.rental_settings
  );
$$;

-- Open (unpaid) debits of a driver's account. A row without a due date is due when it was posted.
create or replace function public.rental_i_open_charges(p_driver uuid)
returns table (
  ledger_id uuid, entry_type text, due_date date, week_start date, created_at timestamptz,
  amount numeric, remaining numeric, vehicle_id uuid, agreement_id uuid
)
language sql
stable
security definer
set search_path = public
as $$
  select x.id, x.entry_type, x.due, x.week_start, x.created_at, x.amount, x.remaining, x.vehicle_id, x.agreement_id
    from (
      select l.id, l.entry_type,
             coalesce(l.due_date, (l.created_at at time zone 'Africa/Johannesburg')::date) as due,
             l.week_start, l.created_at, l.amount, l.vehicle_id, l.agreement_id,
             l.amount - coalesce((select sum(a.amount) from public.rental_allocations a where a.charge_ledger_id = l.id), 0) as remaining
        from public.rental_ledger l
       where l.driver_id = p_driver and l.bucket = 'account' and l.amount > 0
    ) x
   where x.remaining > 0;
$$;

-- Unspent credit on a driver's account: confirmed payments, deposit applied, negative adjustments.
create or replace function public.rental_i_open_credits(p_driver uuid)
returns table (ledger_id uuid, entry_type text, created_at timestamptz, remaining numeric)
language sql
stable
security definer
set search_path = public
as $$
  select x.id, x.entry_type, x.created_at, x.remaining
    from (
      select l.id, l.entry_type, l.created_at,
             -l.amount - coalesce((select sum(a.amount) from public.rental_allocations a where a.source_ledger_id = l.id), 0) as remaining
        from public.rental_ledger l
       where l.driver_id = p_driver and l.bucket = 'account' and l.amount < 0
    ) x
   where x.remaining > 0;
$$;

-- Payment order:
--   1 oldest unpaid rent (including this week)
--   2 overdue fine / excess / repair / adjustment instalments, oldest first
--   3 the same items due this week
--   4 due deposit top-ups
--   then whatever is left stays as credit.
create or replace function public.rental_i_allocate(p_driver uuid, p_as_of date default null, p_actor uuid default null)
returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  v_as_of date := coalesce(p_as_of, public.rental_today());
  v_week_end date := public.rental_week_start(coalesce(p_as_of, public.rental_today())) + 6;
  v_org uuid;
  v_cr record;
  v_ch record;
  v_left numeric;
  v_take numeric;
  v_total numeric := 0;
begin
  select d.organisation_id into v_org from public.drivers d where d.id = p_driver;
  if v_org is null then
    raise exception 'driver_not_found' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_driver::text, 127));

  for v_cr in select * from public.rental_i_open_credits(p_driver) c order by c.created_at, c.ledger_id loop
    v_left := v_cr.remaining;
    for v_ch in
      select c.ledger_id, c.remaining, c.entry_type, c.agreement_id, c.vehicle_id,
             case when c.entry_type = 'rent' then 1
                  when c.entry_type = 'deposit_topup' then 4
                  when c.due_date < v_as_of then 2
                  else 3 end as grp,
             c.due_date, c.created_at
        from public.rental_i_open_charges(p_driver) c
       where (c.entry_type = 'rent' and c.week_start <= v_week_end)
          or (c.entry_type <> 'rent' and c.due_date <= v_week_end)
       order by grp, c.due_date, c.created_at, c.ledger_id
    loop
      exit when v_left <= 0;
      v_take := least(v_left, v_ch.remaining);
      insert into public.rental_allocations (organisation_id, driver_id, source_ledger_id, charge_ledger_id, kind, amount, created_by)
      values (v_org, p_driver, v_cr.ledger_id, v_ch.ledger_id, 'auto', v_take, p_actor);
      if v_ch.entry_type = 'deposit_topup' then
        -- a paid top-up becomes deposit held (not income)
        insert into public.rental_ledger (organisation_id, driver_id, agreement_id, vehicle_id, bucket, entry_type, amount, ref_id, created_by, note)
        values (v_org, p_driver, v_ch.agreement_id, v_ch.vehicle_id, 'deposit', 'deposit_in', v_take, v_ch.ledger_id, p_actor, 'Deposit top-up paid');
      end if;
      v_left := v_left - v_take;
      v_total := v_total + v_take;
    end loop;
  end loop;
  return v_total;
end;
$$;

-- One row per driver: balance, rent vs other, ageing, deposit and the arrears cap.
--   current   = not yet overdue; 1-2 weeks = 1..20 days late; 3+ weeks = 21+ days late.
--   cap       = least(deposit held x deposit factor, weekly rent x rent factor); no deposit held -> rent factor only.
--   over_cap  = overdue arrears (rent + fines/excess/repair/adjustments) are above the cap.
create or replace function public.rental_i_position(p_driver uuid, p_as_of date default null)
returns table (
  balance numeric, rent_owed numeric, other_owed numeric, topup_owed numeric,
  overdue_rent numeric, overdue_other numeric, overdue_total numeric,
  current_due numeric, late_1_20 numeric, late_21_plus numeric, credit numeric,
  deposit_required numeric, deposit_held numeric, weekly_rent numeric,
  cap numeric, over_cap boolean, closed_debt numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_as_of date := coalesce(p_as_of, public.rental_today());
  v_org uuid;
  v_s public.rental_settings;
  v_a public.rental_agreements;
  o record;
  v_bal numeric;
  v_credit numeric;
  v_held numeric;
  v_cd numeric;
  v_cap numeric;
begin
  select d.organisation_id into v_org from public.drivers d where d.id = p_driver;
  v_s := public.rental_i_settings(v_org);
  select a.* into v_a from public.rental_agreements a where a.driver_id = p_driver
   order by (a.status in ('draft', 'active')) desc, a.created_at desc limit 1;

  select
    coalesce(sum(c.remaining) filter (where c.entry_type = 'rent'), 0) as rent_owed,
    coalesce(sum(c.remaining) filter (where c.entry_type not in ('rent', 'deposit_topup')), 0) as other_owed,
    coalesce(sum(c.remaining) filter (where c.entry_type = 'deposit_topup'), 0) as topup_owed,
    coalesce(sum(c.remaining) filter (where c.entry_type = 'rent' and c.due_date < v_as_of), 0) as overdue_rent,
    coalesce(sum(c.remaining) filter (where c.entry_type not in ('rent', 'deposit_topup') and c.due_date < v_as_of), 0) as overdue_other,
    coalesce(sum(c.remaining) filter (where c.entry_type <> 'deposit_topup' and c.due_date >= v_as_of), 0) as current_due,
    coalesce(sum(c.remaining) filter (where c.entry_type <> 'deposit_topup' and v_as_of - c.due_date between 1 and 20), 0) as l1,
    coalesce(sum(c.remaining) filter (where c.entry_type <> 'deposit_topup' and v_as_of - c.due_date >= 21), 0) as l21
    into o
    from public.rental_i_open_charges(p_driver) c;

  select coalesce(sum(l.amount), 0) into v_bal from public.rental_ledger l where l.driver_id = p_driver and l.bucket = 'account';
  select coalesce(sum(c.remaining), 0) into v_credit from public.rental_i_open_credits(p_driver) c;
  select coalesce(sum(l.amount), 0) into v_held from public.rental_ledger l where l.driver_id = p_driver and l.bucket = 'deposit';
  select coalesce(sum(l.amount), 0) into v_cd from public.rental_ledger l where l.driver_id = p_driver and l.bucket = 'closed_debt';

  if v_a.id is not null then
    v_cap := case when v_held > 0
                  then least(v_held * v_s.cap_deposit_factor, v_a.weekly_rent * v_s.cap_rent_factor)
                  else v_a.weekly_rent * v_s.cap_rent_factor end;
  end if;

  return query select v_bal, o.rent_owed, o.other_owed, o.topup_owed, o.overdue_rent, o.overdue_other,
    o.overdue_rent + o.overdue_other, o.current_due, o.l1, o.l21, v_credit,
    coalesce(v_a.deposit_required, 0), v_held, v_a.weekly_rent, v_cap,
    (v_cap is not null and o.overdue_rent + o.overdue_other > v_cap), v_cd;
end;
$$;

-- Rent for one agreement week, or null when no rent is charged (a "stops" deactivation / impound).
create or replace function public.rental_i_week_rent(p_agreement uuid, p_week date)
returns numeric
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  a public.rental_agreements;
  v_rent numeric;
  v_red numeric;
begin
  select * into a from public.rental_agreements where id = p_agreement;
  if a.id is null then return null; end if;
  v_rent := a.weekly_rent;

  select min(r.reduced_rent) into v_red from public.rental_rent_reductions r
   where r.agreement_id = a.id and p_week between r.from_week and r.to_week;
  if v_red is not null then v_rent := least(v_rent, v_red); end if;

  if exists (select 1 from public.rental_deactivations d
              where d.driver_id = a.driver_id and d.rent_effect = 'stops'
                and d.deactivated_on <= p_week + 6 and (d.reinstated_on is null or d.reinstated_on >= p_week))
     or exists (select 1 from public.rental_impoundments i
              where i.vehicle_id = a.vehicle_id and i.rent_effect = 'stops'
                and i.impounded_on <= p_week + 6 and (i.released_on is null or i.released_on >= p_week)) then
    return null;
  end if;

  select min(d.reduced_rent) into v_red from public.rental_deactivations d
   where d.driver_id = a.driver_id and d.rent_effect = 'reduced'
     and d.deactivated_on <= p_week + 6 and (d.reinstated_on is null or d.reinstated_on >= p_week);
  if v_red is not null then v_rent := least(v_rent, v_red); end if;
  select min(i.reduced_rent) into v_red from public.rental_impoundments i
   where i.vehicle_id = a.vehicle_id and i.rent_effect = 'reduced'
     and i.impounded_on <= p_week + 6 and (i.released_on is null or i.released_on >= p_week);
  if v_red is not null then v_rent := least(v_rent, v_red); end if;
  return v_rent;
end;
$$;

-- Weekly rent (and deposit top-up) charges from the agreement's first week up to p_upto, stopping
-- at the confirmed end date. Idempotent: unique (agreement, week) rows; re-running adds nothing.
create or replace function public.rental_i_charge_agreement(p_agreement uuid, p_upto date default null, p_actor uuid default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.rental_agreements;
  v_upto date := coalesce(p_upto, public.rental_today());
  v_last date;
  v_week date;
  v_rent numeric;
  v_n integer := 0;
  v_rows integer;
  v_paid numeric;
  v_open numeric;
  v_top numeric;
begin
  select * into a from public.rental_agreements where id = p_agreement;
  if a.id is null or a.status = 'draft' then return 0; end if;
  v_last := least(v_upto, coalesce(a.end_date, v_upto));
  v_week := public.rental_week_start(a.start_date);
  while v_week <= v_last loop
    v_rent := public.rental_i_week_rent(a.id, v_week);
    if v_rent is not null and v_rent > 0 then
      insert into public.rental_ledger (
        organisation_id, driver_id, agreement_id, vehicle_id, bucket, entry_type, amount, week_start, due_date, created_by, note
      ) values (
        a.organisation_id, a.driver_id, a.id, a.vehicle_id, 'account', 'rent', v_rent, v_week,
        v_week + ((a.payment_day + 6) % 7), p_actor, 'Weekly rent'
      ) on conflict (agreement_id, week_start) where entry_type = 'rent' do nothing;
      get diagnostics v_rows = row_count;
      v_n := v_n + v_rows;
    end if;
    if a.deposit_plan_weekly is not null then
      select coalesce(sum(l.amount), 0) into v_paid from public.rental_ledger l
       where l.driver_id = a.driver_id and l.bucket = 'deposit' and l.entry_type = 'deposit_in';
      select coalesce(sum(c.remaining), 0) into v_open from public.rental_i_open_charges(a.driver_id) c where c.entry_type = 'deposit_topup';
      v_top := least(a.deposit_plan_weekly, a.deposit_required - v_paid - v_open);
      if v_top > 0 then
        insert into public.rental_ledger (
          organisation_id, driver_id, agreement_id, vehicle_id, bucket, entry_type, amount, week_start, due_date, created_by, note
        ) values (
          a.organisation_id, a.driver_id, a.id, a.vehicle_id, 'account', 'deposit_topup', v_top, v_week, v_week, p_actor, 'Weekly deposit top-up'
        ) on conflict (agreement_id, week_start) where entry_type = 'deposit_topup' do nothing;
      end if;
    end if;
    v_week := v_week + 7;
  end loop;
  perform public.rental_i_allocate(a.driver_id, null, p_actor);
  return v_n;
end;
$$;

-- Handover gate. NO override: every line must be ok. Used by the handover RPC and the UI.
create or replace function public.rental_i_gate_check(p_agreement uuid, p_driver uuid, p_as_of date default null)
returns table (item_key text, label text, ok boolean, detail text, sort_order integer)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_today date := coalesce(p_as_of, public.rental_today());
  a public.rental_agreements;
  d public.drivers;
  v public.vehicles;
  rp public.rental_driver_profiles;
  c public.rental_compliance_items;
  ins public.rental_insurance_cover;
  v_held numeric;
  v_named boolean;
begin
  select * into a from public.rental_agreements where id = p_agreement;
  select * into d from public.drivers where id = p_driver;
  select * into v from public.vehicles where id = a.vehicle_id;
  select * into rp from public.rental_driver_profiles where driver_id = p_driver;
  select coalesce(sum(l.amount), 0) into v_held from public.rental_ledger l
   where l.driver_id = a.driver_id and l.bucket = 'deposit';

  -- named drivers only
  select exists (select 1 from public.rental_agreement_drivers x where x.agreement_id = a.id and x.driver_id = p_driver) into v_named;
  return query select 'named_driver', 'Driver is named on the agreement', v_named,
    case when v_named then 'Named' else 'Not a named driver on this agreement' end, 10;
  return query select 'driver_approved', 'Driver approved', coalesce(rp.status = 'approved', false),
    case when rp.status is null then 'No rental profile' else replace(rp.status, '_', ' ') end, 20;

  select * into c from public.rental_compliance_items i where i.driver_id = p_driver and i.item_key = 'id_document';
  return query select 'id_document', 'ID / passport', coalesce(c.present and (c.expires_on is null or c.expires_on >= v_today), false),
    case when c.id is null or not c.present then 'Missing' when c.expires_on < v_today then 'Expired ' || c.expires_on else 'On file' end, 30;

  select * into c from public.rental_compliance_items i where i.driver_id = p_driver and i.item_key = 'work_permit';
  if coalesce(rp.is_foreign, false) then
    return query select 'work_permit', 'Work permit (foreign driver)', coalesce(c.present and c.expires_on is not null and c.expires_on >= v_today, false),
      case when c.id is null or not c.present then 'Missing' when c.expires_on is null then 'No expiry date' when c.expires_on < v_today then 'Expired ' || c.expires_on else 'Valid to ' || c.expires_on end, 40;
  else
    return query select 'work_permit', 'Work permit (foreign driver)', true, 'Not required', 40;
  end if;

  return query select 'licence', 'Driving licence', coalesce(d.license_expires_on >= v_today, false),
    case when d.license_expires_on is null then 'Missing or no expiry date' when d.license_expires_on < v_today then 'Expired ' || d.license_expires_on else 'Valid to ' || d.license_expires_on end, 50;
  return query select 'prdp', 'PrDP', coalesce(d.pdp_expires_on >= v_today, false),
    case when d.pdp_expires_on is null then 'Missing or no expiry date' when d.pdp_expires_on < v_today then 'Expired ' || d.pdp_expires_on else 'Valid to ' || d.pdp_expires_on end, 60;

  select * into c from public.rental_compliance_items i where i.driver_id = p_driver and i.item_key = 'proof_of_address';
  return query select 'proof_of_address', 'Proof of address', coalesce(c.present and (c.expires_on is null or c.expires_on >= v_today), false),
    case when c.id is null or not c.present then 'Missing' when c.expires_on < v_today then 'Expired ' || c.expires_on else 'On file' end, 70;

  return query select 'emergency_contact', 'Emergency contact',
    char_length(btrim(coalesce(rp.emergency_contact_name, ''))) > 0 and char_length(btrim(coalesce(rp.emergency_contact_phone, ''))) > 0,
    case when char_length(btrim(coalesce(rp.emergency_contact_name, ''))) > 0 and char_length(btrim(coalesce(rp.emergency_contact_phone, ''))) > 0 then 'On file' else 'Missing' end, 80;

  return query select 'signed_agreement', 'Signed agreement', a.signed_at is not null,
    case when a.signed_at is null then 'Not signed' else 'Signed ' || (a.signed_at at time zone 'Africa/Johannesburg')::date end, 90;

  select * into c from public.rental_compliance_items i where i.driver_id = p_driver and i.item_key = 'platform_profile';
  return query select 'platform_profile', 'Uber / Bolt profile', coalesce(c.present, false),
    case when c.id is null or not c.present then 'Missing' else 'On file' end, 100;

  return query select 'deposit_plan', 'Deposit paid or plan agreed',
    a.deposit_required = 0 or v_held >= a.deposit_required or a.deposit_plan_weekly is not null,
    case when a.deposit_required = 0 then 'No deposit required'
         when v_held >= a.deposit_required then 'Deposit held'
         when a.deposit_plan_weekly is not null then 'Weekly plan agreed'
         else 'Deposit not paid and no plan' end, 110;

  return query select 'licence_disc', 'Vehicle licence disc', coalesce(v.license_disc_expires_on >= v_today, false),
    case when v.license_disc_expires_on is null then 'Missing or no expiry date' when v.license_disc_expires_on < v_today then 'Expired ' || v.license_disc_expires_on else 'Valid to ' || v.license_disc_expires_on end, 120;

  select * into c from public.rental_compliance_items i where i.vehicle_id = a.vehicle_id and i.item_key = 'cof_roadworthy';
  return query select 'cof_roadworthy', 'COF / roadworthy', coalesce(c.present and c.expires_on is not null and c.expires_on >= v_today, false),
    case when c.id is null or not c.present then 'Missing' when c.expires_on is null then 'No expiry date' when c.expires_on < v_today then 'Expired ' || c.expires_on else 'Valid to ' || c.expires_on end, 130;

  return query select 'operating_permit', 'E-hailing operating permit', coalesce(v.operating_permit_expires_on >= v_today, false),
    case when v.operating_permit_expires_on is null then 'Missing or no expiry date' when v.operating_permit_expires_on < v_today then 'Expired ' || v.operating_permit_expires_on else 'Valid to ' || v.operating_permit_expires_on end, 140;

  select i.* into ins from public.rental_insurance_cover i
   where i.vehicle_id = a.vehicle_id and i.covers_vehicle and i.confirmed_at is not null
     and v_today between i.valid_from and i.valid_to
   order by i.valid_to desc limit 1;
  return query select 'insurance_vehicle', 'Insurance confirmed to cover this car', ins.id is not null,
    case when ins.id is null then 'No confirmed, current cover' else ins.insurer || ' to ' || ins.valid_to end, 150;
  return query select 'insurance_driver', 'Insurance names / authorises this driver',
    ins.id is not null and exists (select 1 from public.rental_insurance_drivers x where x.insurance_id = ins.id and x.driver_id = p_driver),
    case when ins.id is null then 'No confirmed, current cover'
         when exists (select 1 from public.rental_insurance_drivers x where x.insurance_id = ins.id and x.driver_id = p_driver) then 'Driver named on the policy'
         else 'Driver not named on the policy' end, 160;
end;
$$;

-- ---------------------------------------------------------------------------
-- 10. Admin RPCs (each: rental_access + organisation check + audit entry)
-- ---------------------------------------------------------------------------

create or replace function public.rental_i_require(p_org uuid)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.rental_access(p_org) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.rental_i_vehicle_in_org(p_org uuid, p_vehicle uuid)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.vehicles v where v.id = p_vehicle and v.organisation_id = p_org and v.deleted_at is null) then
    raise exception 'vehicle_not_in_organisation' using errcode = '22023';
  end if;
end;
$$;

create or replace function public.rental_i_driver_in_org(p_org uuid, p_driver uuid)
returns void
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.drivers d where d.id = p_driver and d.organisation_id = p_org and d.deleted_at is null) then
    raise exception 'driver_not_in_organisation' using errcode = '22023';
  end if;
end;
$$;

create or replace function public.rental_i_agreement_in_org(p_org uuid, p_agreement uuid)
returns public.rental_agreements
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  a public.rental_agreements;
begin
  select * into a from public.rental_agreements x where x.id = p_agreement and x.organisation_id = p_org;
  if a.id is null then
    raise exception 'agreement_not_in_organisation' using errcode = '22023';
  end if;
  return a;
end;
$$;

create or replace function public.rental_i_set_vehicle_status(p_vehicle uuid, p_status text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid;
  v_old text;
begin
  select organisation_id into v_org from public.vehicles where id = p_vehicle;
  insert into public.rental_vehicle_profiles (vehicle_id, organisation_id) values (p_vehicle, v_org)
    on conflict (vehicle_id) do nothing;
  select status into v_old from public.rental_vehicle_profiles where vehicle_id = p_vehicle;
  if v_old is distinct from p_status then
    update public.rental_vehicle_profiles
       set status = p_status, status_changed_at = timezone('utc', now()), updated_at = timezone('utc', now())
     where vehicle_id = p_vehicle;
    insert into public.rental_vehicle_status_log (organisation_id, vehicle_id, status, note)
    values (v_org, p_vehicle, p_status, p_note);
  end if;
end;
$$;

create or replace function public.rental_save_settings(
  p_org uuid, p_checkin_dow integer, p_checkin_time time, p_settlement_dow integer,
  p_weekly_km_limit integer, p_cap_deposit_factor numeric, p_cap_rent_factor numeric,
  p_grace_days integer, p_missed_pause_after integer
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.rental_i_require(p_org);
  insert into public.rental_settings as s (
    organisation_id, checkin_dow, checkin_time, settlement_dow, weekly_km_limit,
    cap_deposit_factor, cap_rent_factor, checkin_grace_days, missed_pause_after, updated_by
  ) values (
    p_org, p_checkin_dow, p_checkin_time, p_settlement_dow, p_weekly_km_limit,
    p_cap_deposit_factor, p_cap_rent_factor, p_grace_days, p_missed_pause_after, auth.uid()
  )
  on conflict (organisation_id) do update set
    checkin_dow = excluded.checkin_dow, checkin_time = excluded.checkin_time,
    settlement_dow = excluded.settlement_dow, weekly_km_limit = excluded.weekly_km_limit,
    cap_deposit_factor = excluded.cap_deposit_factor, cap_rent_factor = excluded.cap_rent_factor,
    checkin_grace_days = excluded.checkin_grace_days, missed_pause_after = excluded.missed_pause_after,
    updated_by = auth.uid(), updated_at = timezone('utc', now());
  perform public.write_audit_log(p_org, 'rental.settings_saved', 'organisation', p_org, '{}'::jsonb);
end;
$$;

-- Fleet switch only when the vehicle / driver is free (no live agreement, no open staff trip, nothing owed).
create or replace function public.rental_set_fleet_label(p_org uuid, p_kind text, p_id uuid, p_label text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cur text;
begin
  perform public.rental_i_require(p_org);
  if p_label not in ('staff_travel', 'rental_fleet') or p_kind not in ('vehicle', 'driver') then
    raise exception 'invalid_fleet_label' using errcode = '22023';
  end if;

  if p_kind = 'vehicle' then
    perform public.rental_i_vehicle_in_org(p_org, p_id);
    select fleet_label into v_cur from public.vehicles where id = p_id;
    if v_cur = p_label then return; end if;
    if exists (select 1 from public.rental_agreements a where a.vehicle_id = p_id and a.status in ('draft', 'active')) then
      raise exception 'fleet_switch_blocked: vehicle has a live rental agreement' using errcode = '23514';
    end if;
    if exists (
      select 1 from public.trip_assignments ta join public.trips t on t.id = ta.trip_id and t.deleted_at is null
       where ta.vehicle_id = p_id and ta.released_at is null and ta.deleted_at is null
         and t.status in ('planned', 'assigned', 'in_progress', 'en_route_pickup', 'en_route_company')
    ) then
      raise exception 'fleet_switch_blocked: vehicle is on an open staff trip' using errcode = '23514';
    end if;
    update public.vehicles set fleet_label = p_label where id = p_id;
    if p_label = 'rental_fleet' then
      insert into public.rental_vehicle_profiles (vehicle_id, organisation_id) values (p_id, p_org) on conflict (vehicle_id) do nothing;
    end if;
  else
    perform public.rental_i_driver_in_org(p_org, p_id);
    select fleet_label into v_cur from public.drivers where id = p_id;
    if v_cur = p_label then return; end if;
    if exists (select 1 from public.rental_agreements a where a.driver_id = p_id and a.status in ('draft', 'active')) then
      raise exception 'fleet_switch_blocked: driver has a live rental agreement' using errcode = '23514';
    end if;
    if exists (
      select 1 from public.trip_assignments ta join public.trips t on t.id = ta.trip_id and t.deleted_at is null
       where ta.driver_id = p_id and ta.released_at is null and ta.deleted_at is null
         and t.status in ('planned', 'assigned', 'in_progress', 'en_route_pickup', 'en_route_company')
    ) then
      raise exception 'fleet_switch_blocked: driver is on an open staff trip' using errcode = '23514';
    end if;
    if p_label = 'staff_travel' and exists (
      select 1 from public.rental_ledger l where l.driver_id = p_id and l.bucket in ('account', 'closed_debt')
       group by l.driver_id, l.bucket having sum(l.amount) <> 0
    ) then
      raise exception 'fleet_switch_blocked: driver still has a rental balance' using errcode = '23514';
    end if;
    update public.drivers set fleet_label = p_label where id = p_id;
    if p_label = 'rental_fleet' then
      insert into public.rental_driver_profiles (driver_id, organisation_id) values (p_id, p_org) on conflict (driver_id) do nothing;
    end if;
  end if;
  perform public.write_audit_log(p_org, 'rental.fleet_label_set', p_kind, p_id, jsonb_build_object('label', p_label));
end;
$$;

create or replace function public.rental_save_vehicle_profile(
  p_org uuid, p_vehicle uuid, p_key_location text, p_spare_key_location text,
  p_tracker_provider text, p_tracker_reference text, p_tracker_working boolean, p_notes text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.rental_i_require(p_org);
  perform public.rental_i_vehicle_in_org(p_org, p_vehicle);
  if not exists (select 1 from public.vehicles v where v.id = p_vehicle and v.fleet_label = 'rental_fleet') then
    raise exception 'not_a_rental_vehicle' using errcode = '22023';
  end if;
  insert into public.rental_vehicle_profiles as r (vehicle_id, organisation_id, key_location, spare_key_location, tracker_provider, tracker_reference, tracker_working, notes)
  values (p_vehicle, p_org, nullif(btrim(p_key_location), ''), nullif(btrim(p_spare_key_location), ''),
          nullif(btrim(p_tracker_provider), ''), nullif(btrim(p_tracker_reference), ''), p_tracker_working, nullif(btrim(p_notes), ''))
  on conflict (vehicle_id) do update set
    key_location = excluded.key_location, spare_key_location = excluded.spare_key_location,
    tracker_provider = excluded.tracker_provider, tracker_reference = excluded.tracker_reference,
    tracker_working = excluded.tracker_working, notes = excluded.notes, updated_at = timezone('utc', now());
  perform public.write_audit_log(p_org, 'rental.vehicle_profile_saved', 'vehicle', p_vehicle, '{}'::jsonb);
end;
$$;

create or replace function public.rental_set_vehicle_status(p_org uuid, p_vehicle uuid, p_status text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.rental_i_require(p_org);
  perform public.rental_i_vehicle_in_org(p_org, p_vehicle);
  if p_status not in ('available', 'rented', 'workshop', 'impounded', 'missing', 'retired') then
    raise exception 'invalid_vehicle_status' using errcode = '22023';
  end if;
  if not exists (select 1 from public.vehicles v where v.id = p_vehicle and v.fleet_label = 'rental_fleet') then
    raise exception 'not_a_rental_vehicle' using errcode = '22023';
  end if;
  perform public.rental_i_set_vehicle_status(p_vehicle, p_status, p_note);
  perform public.write_audit_log(p_org, 'rental.vehicle_status_set', 'vehicle', p_vehicle,
    jsonb_build_object('status', p_status));
end;
$$;

create or replace function public.rental_save_driver_profile(
  p_org uuid, p_driver uuid, p_is_foreign boolean, p_emergency_name text, p_emergency_phone text,
  p_platform_name text, p_platform_ref text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.rental_i_require(p_org);
  perform public.rental_i_driver_in_org(p_org, p_driver);
  if not exists (select 1 from public.drivers d where d.id = p_driver and d.fleet_label = 'rental_fleet') then
    raise exception 'not_a_rental_driver' using errcode = '22023';
  end if;
  insert into public.rental_driver_profiles (driver_id, organisation_id, is_foreign, emergency_contact_name, emergency_contact_phone, platform_name, platform_profile_ref)
  values (p_driver, p_org, coalesce(p_is_foreign, false), nullif(btrim(p_emergency_name), ''), nullif(btrim(p_emergency_phone), ''),
          nullif(btrim(p_platform_name), ''), nullif(btrim(p_platform_ref), ''))
  on conflict (driver_id) do update set
    is_foreign = excluded.is_foreign, emergency_contact_name = excluded.emergency_contact_name,
    emergency_contact_phone = excluded.emergency_contact_phone, platform_name = excluded.platform_name,
    platform_profile_ref = excluded.platform_profile_ref, updated_at = timezone('utc', now());
  perform public.write_audit_log(p_org, 'rental.driver_profile_saved', 'driver', p_driver, '{}'::jsonb);
end;
$$;

create or replace function public.rental_set_driver_status(p_org uuid, p_driver uuid, p_status text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.rental_i_require(p_org);
  perform public.rental_i_driver_in_org(p_org, p_driver);
  if p_status not in ('awaiting_approval', 'approved', 'deactivated', 'suspended', 'ended') then
    raise exception 'invalid_driver_status' using errcode = '22023';
  end if;
  if not exists (select 1 from public.drivers d where d.id = p_driver and d.fleet_label = 'rental_fleet') then
    raise exception 'not_a_rental_driver' using errcode = '22023';
  end if;
  insert into public.rental_driver_profiles (driver_id, organisation_id, status, status_note)
  values (p_driver, p_org, p_status, p_note)
  on conflict (driver_id) do update set status = excluded.status, status_note = excluded.status_note, updated_at = timezone('utc', now());
  perform public.write_audit_log(p_org, 'rental.driver_status_set', 'driver', p_driver, jsonb_build_object('status', p_status));
end;
$$;

create or replace function public.rental_save_compliance_item(
  p_org uuid, p_driver uuid, p_vehicle uuid, p_key text, p_present boolean, p_expires_on date,
  p_document_path text, p_note text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.rental_i_require(p_org);
  if (p_driver is null) = (p_vehicle is null) then
    raise exception 'driver_or_vehicle_required' using errcode = '22023';
  end if;
  if p_key not in ('id_document', 'work_permit', 'proof_of_address', 'platform_profile', 'cof_roadworthy') then
    raise exception 'invalid_item' using errcode = '22023';
  end if;
  if p_document_path is not null and p_document_path not like (p_org::text || '/%') then
    raise exception 'invalid_document_path' using errcode = '22023';
  end if;
  if p_driver is not null then
    perform public.rental_i_driver_in_org(p_org, p_driver);
    if p_key = 'cof_roadworthy' then raise exception 'invalid_item' using errcode = '22023'; end if;
    insert into public.rental_compliance_items (organisation_id, driver_id, item_key, present, expires_on, document_path, note, verified_by, verified_at)
    values (p_org, p_driver, p_key, coalesce(p_present, true), p_expires_on, p_document_path, p_note, auth.uid(), now())
    on conflict (driver_id, item_key) where driver_id is not null do update set
      present = excluded.present, expires_on = excluded.expires_on,
      document_path = coalesce(excluded.document_path, public.rental_compliance_items.document_path),
      note = excluded.note, verified_by = auth.uid(), verified_at = now(), updated_at = timezone('utc', now());
  else
    perform public.rental_i_vehicle_in_org(p_org, p_vehicle);
    if p_key <> 'cof_roadworthy' then raise exception 'invalid_item' using errcode = '22023'; end if;
    insert into public.rental_compliance_items (organisation_id, vehicle_id, item_key, present, expires_on, document_path, note, verified_by, verified_at)
    values (p_org, p_vehicle, p_key, coalesce(p_present, true), p_expires_on, p_document_path, p_note, auth.uid(), now())
    on conflict (vehicle_id, item_key) where vehicle_id is not null do update set
      present = excluded.present, expires_on = excluded.expires_on,
      document_path = coalesce(excluded.document_path, public.rental_compliance_items.document_path),
      note = excluded.note, verified_by = auth.uid(), verified_at = now(), updated_at = timezone('utc', now());
  end if;
  perform public.write_audit_log(p_org, 'rental.compliance_saved', case when p_driver is null then 'vehicle' else 'driver' end,
    coalesce(p_driver, p_vehicle), jsonb_build_object('item', p_key));
end;
$$;

-- Insurance cover for one vehicle. covers_vehicle = confirmed with the insurer that this car is covered.
create or replace function public.rental_save_insurance(
  p_org uuid, p_id uuid, p_vehicle uuid, p_insurer text, p_policy text, p_from date, p_to date,
  p_covers boolean, p_document_path text, p_named uuid[]
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := p_id;
  x uuid;
begin
  perform public.rental_i_require(p_org);
  perform public.rental_i_vehicle_in_org(p_org, p_vehicle);
  if char_length(btrim(coalesce(p_insurer, ''))) = 0 or p_from is null or p_to is null or p_to < p_from then
    raise exception 'invalid_insurance' using errcode = '22023';
  end if;
  foreach x in array coalesce(p_named, '{}'::uuid[]) loop
    perform public.rental_i_driver_in_org(p_org, x);
  end loop;
  if v_id is null then
    insert into public.rental_insurance_cover (organisation_id, vehicle_id, insurer, policy_number, valid_from, valid_to, covers_vehicle, confirmed_by, confirmed_at, document_path)
    values (p_org, p_vehicle, btrim(p_insurer), p_policy, p_from, p_to, coalesce(p_covers, false),
            case when p_covers then auth.uid() end, case when p_covers then now() end, p_document_path)
    returning id into v_id;
  else
    update public.rental_insurance_cover c set
      vehicle_id = p_vehicle, insurer = btrim(p_insurer), policy_number = p_policy, valid_from = p_from, valid_to = p_to,
      covers_vehicle = coalesce(p_covers, false),
      confirmed_by = case when p_covers then coalesce(c.confirmed_by, auth.uid()) end,
      confirmed_at = case when p_covers then coalesce(c.confirmed_at, now()) end,
      document_path = coalesce(p_document_path, c.document_path)
     where c.id = v_id and c.organisation_id = p_org;
    if not found then raise exception 'insurance_not_found' using errcode = '22023'; end if;
    delete from public.rental_insurance_drivers where insurance_id = v_id;
  end if;
  insert into public.rental_insurance_drivers (insurance_id, driver_id, organisation_id)
  select v_id, d, p_org from unnest(coalesce(p_named, '{}'::uuid[])) d on conflict do nothing;
  perform public.write_audit_log(p_org, 'rental.insurance_saved', 'vehicle', p_vehicle, jsonb_build_object('covers', p_covers));
  return v_id;
end;
$$;

create or replace function public.rental_save_agreement(
  p_org uuid, p_id uuid, p_vehicle uuid, p_driver uuid, p_weekly_rent numeric, p_payment_day integer,
  p_deposit_required numeric, p_deposit_plan_weekly numeric, p_rules text, p_start date, p_planned_end date,
  p_relief uuid[]
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := p_id;
  x uuid;
  a public.rental_agreements;
begin
  perform public.rental_i_require(p_org);
  perform public.rental_i_vehicle_in_org(p_org, p_vehicle);
  perform public.rental_i_driver_in_org(p_org, p_driver);
  if not exists (select 1 from public.vehicles v where v.id = p_vehicle and v.fleet_label = 'rental_fleet')
     or not exists (select 1 from public.drivers d where d.id = p_driver and d.fleet_label = 'rental_fleet') then
    raise exception 'rental_fleet_only: vehicle and driver must be in the Rental Fleet' using errcode = '23514';
  end if;
  foreach x in array coalesce(p_relief, '{}'::uuid[]) loop
    perform public.rental_i_driver_in_org(p_org, x);
    if not exists (select 1 from public.drivers d where d.id = x and d.fleet_label = 'rental_fleet') then
      raise exception 'rental_fleet_only: relief drivers must be in the Rental Fleet' using errcode = '23514';
    end if;
    if x = p_driver then raise exception 'relief_is_main_driver' using errcode = '22023'; end if;
  end loop;

  if v_id is null then
    insert into public.rental_agreements (
      organisation_id, vehicle_id, driver_id, weekly_rent, payment_day, deposit_required, deposit_plan_weekly,
      reduced_rent_rules, start_date, planned_end_date, created_by
    ) values (
      p_org, p_vehicle, p_driver, p_weekly_rent, coalesce(p_payment_day, 1), coalesce(p_deposit_required, 0),
      p_deposit_plan_weekly, p_rules, p_start, p_planned_end, auth.uid()
    ) returning id into v_id;
  else
    a := public.rental_i_agreement_in_org(p_org, v_id);
    if a.status <> 'draft' then
      raise exception 'agreement_locked: only a draft agreement can be edited, post a reduction instead' using errcode = '23514';
    end if;
    update public.rental_agreements set
      vehicle_id = p_vehicle, driver_id = p_driver, weekly_rent = p_weekly_rent, payment_day = coalesce(p_payment_day, 1),
      deposit_required = coalesce(p_deposit_required, 0), deposit_plan_weekly = p_deposit_plan_weekly,
      reduced_rent_rules = p_rules, start_date = p_start, planned_end_date = p_planned_end,
      signed_at = null, updated_at = timezone('utc', now())
     where id = v_id;
    delete from public.rental_agreement_drivers where agreement_id = v_id;
  end if;

  insert into public.rental_agreement_drivers (agreement_id, driver_id, organisation_id, role) values (v_id, p_driver, p_org, 'main');
  insert into public.rental_agreement_drivers (agreement_id, driver_id, organisation_id, role)
  select v_id, d, p_org, 'relief' from unnest(coalesce(p_relief, '{}'::uuid[])) d on conflict do nothing;
  perform public.write_audit_log(p_org, 'rental.agreement_saved', 'agreement', v_id, '{}'::jsonb);
  return v_id;
end;
$$;

create or replace function public.rental_sign_agreement(p_org uuid, p_agreement uuid, p_document_path text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.rental_agreements;
begin
  perform public.rental_i_require(p_org);
  a := public.rental_i_agreement_in_org(p_org, p_agreement);
  if a.status = 'ended' then raise exception 'agreement_ended' using errcode = '23514'; end if;
  if p_document_path is null or p_document_path not like (p_org::text || '/%') then
    raise exception 'signed_document_required' using errcode = '22023';
  end if;
  update public.rental_agreements set signed_at = now(), signed_document_path = p_document_path, updated_at = timezone('utc', now())
   where id = p_agreement;
  perform public.write_audit_log(p_org, 'rental.agreement_signed', 'agreement', p_agreement, '{}'::jsonb);
end;
$$;

create or replace function public.rental_add_reduction(
  p_org uuid, p_agreement uuid, p_from date, p_to date, p_reduced_rent numeric, p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  perform public.rental_i_require(p_org);
  perform public.rental_i_agreement_in_org(p_org, p_agreement);
  if char_length(btrim(coalesce(p_reason, ''))) = 0 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  insert into public.rental_rent_reductions (organisation_id, agreement_id, from_week, to_week, reduced_rent, reason, created_by)
  values (p_org, p_agreement, public.rental_week_start(p_from), public.rental_week_start(p_to), p_reduced_rent, btrim(p_reason), auth.uid())
  returning id into v_id;
  perform public.write_audit_log(p_org, 'rental.rent_reduced', 'agreement', p_agreement, jsonb_build_object('reduced_rent', p_reduced_rent));
  return v_id;
end;
$$;

create or replace function public.rental_gate_check(p_org uuid, p_agreement uuid, p_driver uuid)
returns table (item_key text, label text, ok boolean, detail text, sort_order integer)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.rental_i_require(p_org);
  perform public.rental_i_agreement_in_org(p_org, p_agreement);
  perform public.rental_i_driver_in_org(p_org, p_driver);
  return query select g.item_key, g.label, g.ok, g.detail, g.sort_order
    from public.rental_i_gate_check(p_agreement, p_driver) g order by g.sort_order;
end;
$$;

-- Handover / return. A handover is blocked (no override) while anything on the gate is missing or
-- expired, or while the driver is over the arrears cap and an admin has not reviewed it.
create or replace function public.rental_record_handover(
  p_org uuid, p_agreement uuid, p_driver uuid, p_kind text, p_occurred_at timestamptz,
  p_odometer integer, p_fuel text, p_spare_wheel boolean, p_jack boolean, p_tools boolean, p_keys integer,
  p_tracker_working boolean, p_damage_notes text, p_driver_signed boolean, p_office_reason text,
  p_is_final boolean, p_photos jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.rental_agreements;
  v_missing text;
  v_pos record;
  v_rp public.rental_driver_profiles;
  v_last record;
  v_id uuid;
  p jsonb;
  v_angles text[];
  v_when timestamptz := coalesce(p_occurred_at, now());
begin
  perform public.rental_i_require(p_org);
  a := public.rental_i_agreement_in_org(p_org, p_agreement);
  perform public.rental_i_driver_in_org(p_org, p_driver);
  if p_kind not in ('handover', 'return') then raise exception 'invalid_kind' using errcode = '22023'; end if;
  if a.status = 'ended' and p_kind = 'handover' then raise exception 'agreement_ended' using errcode = '23514'; end if;

  select h.kind, h.driver_id, h.odometer into v_last from public.rental_handovers h
   where h.vehicle_id = a.vehicle_id order by h.occurred_at desc, h.created_at desc limit 1;

  if p_kind = 'handover' then
    select string_agg(g.label || ' (' || g.detail || ')', '; ' order by g.sort_order) into v_missing
      from public.rental_i_gate_check(p_agreement, p_driver) g where not g.ok;
    if v_missing is not null then
      raise exception 'handover_blocked: %', v_missing using errcode = '23514';
    end if;
    select * into v_rp from public.rental_driver_profiles where driver_id = a.driver_id;
    select * into v_pos from public.rental_i_position(a.driver_id);
    if v_pos.over_cap and (v_rp.cap_review_until is null or v_rp.cap_review_until < public.rental_today()) then
      raise exception 'handover_blocked: driver is over the arrears cap, an admin must review first' using errcode = '23514';
    end if;
    if v_last.kind = 'handover' then
      raise exception 'handover_blocked: the vehicle has not been returned by its current holder' using errcode = '23514';
    end if;
    if (select status from public.rental_vehicle_profiles where vehicle_id = a.vehicle_id) not in ('available', 'rented') then
      raise exception 'handover_blocked: vehicle is not available' using errcode = '23514';
    end if;
    if not coalesce(p_driver_signed, false) then
      raise exception 'both_signatures_required' using errcode = '23514';
    end if;
  else
    if v_last.kind is distinct from 'handover' or v_last.driver_id is distinct from p_driver then
      raise exception 'return_blocked: this driver does not currently hold the vehicle' using errcode = '23514';
    end if;
    if not coalesce(p_driver_signed, false) and char_length(btrim(coalesce(p_office_reason, ''))) = 0 then
      raise exception 'driver_signature_or_office_reason_required' using errcode = '23514';
    end if;
  end if;

  if p_odometer is null or p_odometer < 0 or p_fuel is null or p_keys is null or p_tracker_working is null
     or p_spare_wheel is null or p_jack is null or p_tools is null then
    raise exception 'handover_incomplete: odometer, fuel, inventory and tracker status are required' using errcode = '22023';
  end if;

  select array_agg(distinct e->>'angle') into v_angles from jsonb_array_elements(coalesce(p_photos, '[]'::jsonb)) e;
  if not (coalesce(v_angles, '{}') @> array['dash_odometer', 'front_left', 'front_right', 'rear_left', 'rear_right']) then
    raise exception 'handover_incomplete: dash/odometer photo and all four corner photos are required' using errcode = '22023';
  end if;

  insert into public.rental_handovers (
    organisation_id, agreement_id, vehicle_id, driver_id, kind, is_final, occurred_at, odometer, fuel_level,
    spare_wheel, jack, tools, keys_count, tracker_working, damage_notes,
    driver_signed_at, office_signed_by, office_signed_at, office_completed_reason
  ) values (
    p_org, p_agreement, a.vehicle_id, p_driver, p_kind, coalesce(p_is_final, true), v_when, p_odometer, p_fuel,
    p_spare_wheel, p_jack, p_tools, p_keys, p_tracker_working, nullif(btrim(p_damage_notes), ''),
    case when p_driver_signed then now() end, auth.uid(), now(), nullif(btrim(p_office_reason), '')
  ) returning id into v_id;

  for p in select * from jsonb_array_elements(p_photos) loop
    if (p->>'path') is null or (p->>'path') not like (p_org::text || '/%') then
      raise exception 'invalid_photo_path' using errcode = '22023';
    end if;
    insert into public.rental_handover_photos (organisation_id, handover_id, angle, storage_path, taken_at)
    values (p_org, v_id, p->>'angle', p->>'path', coalesce((p->>'taken_at')::timestamptz, now()));
  end loop;

  if p_kind = 'handover' then
    perform public.rental_i_set_vehicle_status(a.vehicle_id, 'rented', 'Handover');
    if a.status = 'draft' then
      update public.rental_agreements set status = 'active', updated_at = timezone('utc', now()) where id = a.id;
    end if;
    update public.rental_driver_profiles set updated_at = timezone('utc', now()) where driver_id = p_driver;
  elsif coalesce(p_is_final, true) then
    perform public.rental_i_set_vehicle_status(a.vehicle_id, 'available', 'Returned');
  end if;
  perform public.write_audit_log(p_org, 'rental.' || p_kind || '_recorded', 'agreement', p_agreement,
    jsonb_build_object('driver_id', p_driver, 'odometer', p_odometer));
  return v_id;
end;
$$;

-- Handover vs return, for the deposit settlement decision.
create or replace function public.rental_handover_compare(p_org uuid, p_agreement uuid, p_driver uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  h public.rental_handovers;
  r public.rental_handovers;
  fuel_rank text[] := array['empty', 'quarter', 'half', 'three_quarter', 'full'];
begin
  perform public.rental_i_require(p_org);
  perform public.rental_i_agreement_in_org(p_org, p_agreement);
  select * into h from public.rental_handovers x
   where x.agreement_id = p_agreement and x.kind = 'handover' and (p_driver is null or x.driver_id = p_driver)
   order by x.occurred_at asc limit 1;
  select * into r from public.rental_handovers x
   where x.agreement_id = p_agreement and x.kind = 'return' and (p_driver is null or x.driver_id = p_driver)
   order by x.occurred_at desc limit 1;
  if h.id is null or r.id is null then
    return jsonb_build_object('complete', false, 'has_handover', h.id is not null, 'has_return', r.id is not null);
  end if;
  return jsonb_build_object(
    'complete', true,
    'km_driven', r.odometer - h.odometer,
    'fuel_out', h.fuel_level, 'fuel_back', r.fuel_level,
    'fuel_lower', array_position(fuel_rank, r.fuel_level) < array_position(fuel_rank, h.fuel_level),
    'spare_wheel_missing', h.spare_wheel and not r.spare_wheel,
    'jack_missing', h.jack and not r.jack,
    'tools_missing', h.tools and not r.tools,
    'keys_missing', greatest(h.keys_count - r.keys_count, 0),
    'tracker_ok_back', r.tracker_working,
    'damage_notes_back', r.damage_notes,
    'damage_photos_back', (select count(*) from public.rental_handover_photos p where p.handover_id = r.id and p.angle = 'damage'),
    'office_completed', r.driver_signed_at is null
  );
end;
$$;

-- "Who had the car": the holder of a vehicle at a date and time.
create or replace function public.rental_who_had_vehicle(p_org uuid, p_vehicle uuid, p_at timestamptz)
returns table (driver_id uuid, driver_name text, agreement_id uuid, since timestamptz)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.rental_i_require(p_org);
  perform public.rental_i_vehicle_in_org(p_org, p_vehicle);
  return query
  select h.driver_id, d.full_name::text, h.agreement_id, h.occurred_at
    from (
      select x.* from public.rental_handovers x
       where x.vehicle_id = p_vehicle and x.occurred_at <= p_at
       order by x.occurred_at desc, x.created_at desc limit 1
    ) h
    join public.drivers d on d.id = h.driver_id
   where h.kind = 'handover';
end;
$$;

-- ---------------------------------------------------------------------------
-- 11. Money RPCs
-- ---------------------------------------------------------------------------

create or replace function public.rental_generate_charges(p_org uuid, p_upto date default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  a record;
  v_n integer := 0;
begin
  perform public.rental_i_require(p_org);
  for a in select id from public.rental_agreements where organisation_id = p_org and status in ('active', 'ended') and settled_at is null loop
    v_n := v_n + public.rental_i_charge_agreement(a.id, p_upto, auth.uid());
  end loop;
  perform public.write_audit_log(p_org, 'rental.charges_generated', 'organisation', p_org, jsonb_build_object('created', v_n));
  return v_n;
end;
$$;

-- Fine / excess / repair contribution / adjustment, optionally in manual instalments.
-- p_instalments: [{"amount": 150, "due_date": "2027-01-04"}, ...]; null = one charge due today.
-- A negative adjustment is a credit and is applied by the payment order straight away.
create or replace function public.rental_add_charge(
  p_org uuid, p_driver uuid, p_agreement uuid, p_entry_type text, p_amount numeric,
  p_reason text, p_document_path text, p_instalments jsonb default null, p_ref uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_vehicle uuid;
  v_group uuid := gen_random_uuid();
  v_n integer;
  v_i integer := 0;
  e jsonb;
  v_sum numeric := 0;
  v_first uuid;
  v_id uuid;
begin
  perform public.rental_i_require(p_org);
  perform public.rental_i_driver_in_org(p_org, p_driver);
  if p_entry_type not in ('fine', 'excess', 'repair', 'adjustment') then
    raise exception 'invalid_charge_type' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) = 0 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  if p_entry_type in ('fine', 'excess', 'repair') then
    if p_document_path is null or p_document_path not like (p_org::text || '/%') then
      raise exception 'document_required' using errcode = '22023';
    end if;
    if p_amount is null or p_amount <= 0 then raise exception 'amount_must_be_positive' using errcode = '22023'; end if;
  end if;
  if p_agreement is not null then
    perform public.rental_i_agreement_in_org(p_org, p_agreement);
    select vehicle_id into v_vehicle from public.rental_agreements where id = p_agreement;
  end if;

  if p_instalments is null or jsonb_typeof(p_instalments) <> 'array' or jsonb_array_length(p_instalments) = 0 then
    p_instalments := jsonb_build_array(jsonb_build_object('amount', p_amount, 'due_date', public.rental_today()));
  end if;
  v_n := jsonb_array_length(p_instalments);
  for e in select * from jsonb_array_elements(p_instalments) loop
    v_sum := v_sum + (e->>'amount')::numeric;
  end loop;
  if v_sum <> p_amount then
    raise exception 'instalments_must_add_up: % <> %', v_sum, p_amount using errcode = '22023';
  end if;

  for e in select * from jsonb_array_elements(p_instalments) loop
    v_i := v_i + 1;
    insert into public.rental_ledger (
      organisation_id, driver_id, agreement_id, vehicle_id, bucket, entry_type, amount, due_date, reason, document_path,
      ref_id, instalment_group, instalment_no, instalment_total, created_by
    ) values (
      p_org, p_driver, p_agreement, v_vehicle, 'account', p_entry_type, (e->>'amount')::numeric,
      coalesce((e->>'due_date')::date, public.rental_today()), btrim(p_reason), p_document_path,
      p_ref, v_group, v_i, v_n, auth.uid()
    ) returning id into v_id;
    v_first := coalesce(v_first, v_id);
  end loop;
  perform public.rental_i_allocate(p_driver, null, auth.uid());
  perform public.write_audit_log(p_org, 'rental.charge_added', 'driver', p_driver,
    jsonb_build_object('type', p_entry_type, 'amount', p_amount, 'instalments', v_n));
  return v_first;
end;
$$;

-- Office records an EFT / cash payment. p_confirm = false keeps it pending (a proof still to be checked).
create or replace function public.rental_record_payment(
  p_org uuid, p_driver uuid, p_amount numeric, p_method text, p_received_by text, p_received_on date,
  p_reference text, p_proof_path text, p_deposit_marked boolean default false, p_confirm boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_agreement uuid;
begin
  perform public.rental_i_require(p_org);
  perform public.rental_i_driver_in_org(p_org, p_driver);
  if p_proof_path is not null and p_proof_path not like (p_org::text || '/%') then
    raise exception 'invalid_document_path' using errcode = '22023';
  end if;
  select a.id into v_agreement from public.rental_agreements a where a.driver_id = p_driver
   order by (a.status in ('draft', 'active')) desc, a.created_at desc limit 1;
  insert into public.rental_payments (
    organisation_id, driver_id, agreement_id, amount, method, source, received_by, received_on, reference,
    proof_path, deposit_marked
  ) values (
    p_org, p_driver, v_agreement, p_amount, p_method, 'office', nullif(btrim(p_received_by), ''),
    coalesce(p_received_on, public.rental_today()), p_reference, p_proof_path, coalesce(p_deposit_marked, false)
  ) returning id into v_id;
  if coalesce(p_confirm, true) then
    perform public.rental_i_confirm_payment(v_id, p_amount, auth.uid());
  end if;
  perform public.write_audit_log(p_org, 'rental.payment_recorded', 'driver', p_driver,
    jsonb_build_object('amount', p_amount, 'method', p_method, 'confirmed', coalesce(p_confirm, true)));
  return v_id;
end;
$$;

-- Confirms a payment: posts the ledger row and runs the payment order. A proof counts only from here.
create or replace function public.rental_i_confirm_payment(p_payment uuid, p_amount numeric, p_actor uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.rental_payments;
  v_ledger uuid;
begin
  select * into p from public.rental_payments where id = p_payment for update;
  if p.id is null then raise exception 'payment_not_found' using errcode = '22023'; end if;
  if p.status <> 'pending' then raise exception 'payment_already_%', p.status using errcode = '23514'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'amount_must_be_positive' using errcode = '22023'; end if;

  if p.deposit_marked then
    insert into public.rental_ledger (organisation_id, driver_id, agreement_id, bucket, entry_type, amount, ref_id, received_by, created_by, note)
    values (p.organisation_id, p.driver_id, p.agreement_id, 'deposit', 'deposit_in', p_amount, p.id, p.received_by, p_actor, 'Deposit payment')
    returning id into v_ledger;
  else
    insert into public.rental_ledger (organisation_id, driver_id, agreement_id, bucket, entry_type, amount, ref_id, received_by, created_by, note)
    values (p.organisation_id, p.driver_id, p.agreement_id, 'account', 'payment', -p_amount, p.id, p.received_by, p_actor,
            initcap(p.method) || ' payment')
    returning id into v_ledger;
  end if;
  update public.rental_payments
     set status = 'confirmed', amount = p_amount, confirmed_by = p_actor, confirmed_at = now(), ledger_id = v_ledger
   where id = p.id;
  if not p.deposit_marked then
    perform public.rental_i_allocate(p.driver_id, null, p_actor);
  end if;
end;
$$;

create or replace function public.rental_confirm_payment(p_org uuid, p_payment uuid, p_amount numeric)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.rental_payments;
begin
  perform public.rental_i_require(p_org);
  select * into p from public.rental_payments where id = p_payment and organisation_id = p_org;
  if p.id is null then raise exception 'payment_not_found' using errcode = '22023'; end if;
  perform public.rental_i_confirm_payment(p_payment, coalesce(p_amount, p.amount), auth.uid());
  perform public.write_audit_log(p_org, 'rental.payment_confirmed', 'driver', p.driver_id, jsonb_build_object('amount', coalesce(p_amount, p.amount)));
end;
$$;

create or replace function public.rental_reject_payment(p_org uuid, p_payment uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.rental_payments;
begin
  perform public.rental_i_require(p_org);
  if char_length(btrim(coalesce(p_reason, ''))) = 0 then raise exception 'reason_required' using errcode = '22023'; end if;
  select * into p from public.rental_payments where id = p_payment and organisation_id = p_org and status = 'pending';
  if p.id is null then raise exception 'payment_not_pending' using errcode = '22023'; end if;
  update public.rental_payments set status = 'rejected', reject_reason = btrim(p_reason), confirmed_by = auth.uid(), confirmed_at = now()
   where id = p.id;
  perform public.write_audit_log(p_org, 'rental.payment_rejected', 'driver', p.driver_id, '{}'::jsonb);
end;
$$;

-- Moves part of a payment from one charge to another. Append-only: a reversal row and a new row, with a reason.
create or replace function public.rental_reallocate(
  p_org uuid, p_source_ledger uuid, p_from_charge uuid, p_to_charge uuid, p_amount numeric, p_reason text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  s public.rental_ledger;
  v_from_alloc numeric;
  v_to_remaining numeric;
begin
  perform public.rental_i_require(p_org);
  if char_length(btrim(coalesce(p_reason, ''))) = 0 then raise exception 'reason_required' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 or p_from_charge = p_to_charge then raise exception 'invalid_reallocation' using errcode = '22023'; end if;
  select * into s from public.rental_ledger where id = p_source_ledger and organisation_id = p_org and bucket = 'account' and amount < 0;
  if s.id is null then raise exception 'source_not_found' using errcode = '22023'; end if;
  select coalesce(sum(a.amount), 0) into v_from_alloc from public.rental_allocations a
   where a.source_ledger_id = p_source_ledger and a.charge_ledger_id = p_from_charge;
  if v_from_alloc < p_amount then raise exception 'not_enough_allocated_to_source_charge' using errcode = '22023'; end if;
  select c.remaining into v_to_remaining from public.rental_i_open_charges(s.driver_id) c where c.ledger_id = p_to_charge;
  if coalesce(v_to_remaining, 0) < p_amount then raise exception 'target_charge_not_open_enough' using errcode = '22023'; end if;
  insert into public.rental_allocations (organisation_id, driver_id, source_ledger_id, charge_ledger_id, kind, amount, reason, created_by)
  values (p_org, s.driver_id, p_source_ledger, p_from_charge, 'reallocation', -p_amount, btrim(p_reason), auth.uid()),
         (p_org, s.driver_id, p_source_ledger, p_to_charge, 'reallocation', p_amount, btrim(p_reason), auth.uid());
  perform public.write_audit_log(p_org, 'rental.payment_reallocated', 'driver', s.driver_id,
    jsonb_build_object('amount', p_amount, 'reason', p_reason));
end;
$$;

-- Admin reviewed an over-cap driver: new handovers are allowed again until p_until.
create or replace function public.rental_review_cap(p_org uuid, p_driver uuid, p_until date, p_note text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.rental_i_require(p_org);
  perform public.rental_i_driver_in_org(p_org, p_driver);
  if char_length(btrim(coalesce(p_note, ''))) = 0 then raise exception 'reason_required' using errcode = '22023'; end if;
  insert into public.rental_driver_profiles (driver_id, organisation_id, cap_review_until, cap_review_note)
  values (p_driver, p_org, p_until, btrim(p_note))
  on conflict (driver_id) do update set cap_review_until = excluded.cap_review_until, cap_review_note = excluded.cap_review_note,
    updated_at = timezone('utc', now());
  perform public.write_audit_log(p_org, 'rental.cap_reviewed', 'driver', p_driver, jsonb_build_object('until', p_until));
end;
$$;

-- ---------------------------------------------------------------------------
-- 12. Fines, impoundments, deactivations
-- ---------------------------------------------------------------------------

create or replace function public.rental_save_fine(
  p_org uuid, p_id uuid, p_vehicle uuid, p_offence_at timestamptz, p_notice text, p_authority text,
  p_amount numeric, p_issued_on date, p_due_on date, p_nomination_deadline date, p_document_path text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := p_id;
  v_driver uuid;
begin
  perform public.rental_i_require(p_org);
  perform public.rental_i_vehicle_in_org(p_org, p_vehicle);
  if char_length(btrim(coalesce(p_notice, ''))) = 0 or char_length(btrim(coalesce(p_authority, ''))) = 0 then
    raise exception 'notice_and_authority_required' using errcode = '22023';
  end if;
  if p_document_path is not null and p_document_path not like (p_org::text || '/%') then
    raise exception 'invalid_document_path' using errcode = '22023';
  end if;
  select w.driver_id into v_driver from public.rental_who_had_vehicle(p_org, p_vehicle, p_offence_at) w;
  if v_id is null then
    insert into public.rental_fines (organisation_id, vehicle_id, driver_id, offence_at, notice_number, authority, amount, issued_on, due_on, nomination_deadline, document_path, created_by)
    values (p_org, p_vehicle, v_driver, p_offence_at, btrim(p_notice), btrim(p_authority), coalesce(p_amount, 0), p_issued_on, p_due_on, p_nomination_deadline, p_document_path, auth.uid())
    returning id into v_id;
  else
    update public.rental_fines f set vehicle_id = p_vehicle, driver_id = v_driver, offence_at = p_offence_at,
      notice_number = btrim(p_notice), authority = btrim(p_authority), amount = coalesce(p_amount, 0), issued_on = p_issued_on,
      due_on = p_due_on, nomination_deadline = p_nomination_deadline,
      document_path = coalesce(p_document_path, f.document_path), updated_at = timezone('utc', now())
     where f.id = v_id and f.organisation_id = p_org;
    if not found then raise exception 'fine_not_found' using errcode = '22023'; end if;
  end if;
  perform public.write_audit_log(p_org, 'rental.fine_saved', 'vehicle', p_vehicle, jsonb_build_object('notice', p_notice));
  return v_id;
end;
$$;

create or replace function public.rental_set_fine_status(p_org uuid, p_fine uuid, p_status text, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  f public.rental_fines;
  v_ok boolean;
begin
  perform public.rental_i_require(p_org);
  select * into f from public.rental_fines where id = p_fine and organisation_id = p_org;
  if f.id is null then raise exception 'fine_not_found' using errcode = '22023'; end if;
  v_ok := case f.status
    when 'received' then p_status in ('nominated', 'rejected')
    when 'nominated' then p_status in ('accepted', 'transferred', 'rejected')
    else false end;
  if not v_ok then raise exception 'invalid_fine_transition: % -> %', f.status, p_status using errcode = '23514'; end if;
  update public.rental_fines set status = p_status, status_note = p_note, updated_at = timezone('utc', now()) where id = p_fine;
  perform public.write_audit_log(p_org, 'rental.fine_status', 'vehicle', f.vehicle_id, jsonb_build_object('status', p_status));
end;
$$;

-- Charging the driver posts ledger rows; it does NOT change the nomination status, so deadline tracking continues.
create or replace function public.rental_charge_fine(
  p_org uuid, p_fine uuid, p_reason text, p_document_path text, p_instalments jsonb default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  f public.rental_fines;
  v_agreement uuid;
begin
  perform public.rental_i_require(p_org);
  select * into f from public.rental_fines where id = p_fine and organisation_id = p_org;
  if f.id is null then raise exception 'fine_not_found' using errcode = '22023'; end if;
  if f.driver_id is null then raise exception 'no_holder_at_offence_time' using errcode = '22023'; end if;
  if f.charged_at is not null then raise exception 'fine_already_charged' using errcode = '23514'; end if;
  select a.id into v_agreement from public.rental_agreements a where a.driver_id = f.driver_id order by a.created_at desc limit 1;
  perform public.rental_add_charge(p_org, f.driver_id, v_agreement, 'fine', f.amount, p_reason,
    coalesce(p_document_path, f.document_path), p_instalments, f.id);
  update public.rental_fines set charged_at = now(), charged_by = auth.uid() where id = f.id;
end;
$$;

create or replace function public.rental_save_impound(
  p_org uuid, p_id uuid, p_vehicle uuid, p_driver uuid, p_place text, p_impounded_on date, p_fees numeric,
  p_fee_payer text, p_release_papers_path text, p_released_on date, p_rent_effect text, p_reduced_rent numeric, p_notes text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := p_id;
  v_status text;
begin
  perform public.rental_i_require(p_org);
  perform public.rental_i_vehicle_in_org(p_org, p_vehicle);
  if p_release_papers_path is not null and p_release_papers_path not like (p_org::text || '/%') then
    raise exception 'invalid_document_path' using errcode = '22023';
  end if;
  if v_id is null then
    insert into public.rental_impoundments (organisation_id, vehicle_id, driver_id, place, impounded_on, fees, fee_payer, release_papers_path, released_on, rent_effect, reduced_rent, notes)
    values (p_org, p_vehicle, coalesce(p_driver, (select w.driver_id from public.rental_who_had_vehicle(p_org, p_vehicle, p_impounded_on::timestamp at time zone 'Africa/Johannesburg') w)),
            btrim(p_place), p_impounded_on, coalesce(p_fees, 0), coalesce(p_fee_payer, 'owner'), p_release_papers_path, p_released_on,
            coalesce(p_rent_effect, 'continues'), p_reduced_rent, p_notes)
    returning id into v_id;
  else
    update public.rental_impoundments i set place = btrim(p_place), impounded_on = p_impounded_on, fees = coalesce(p_fees, 0),
      fee_payer = coalesce(p_fee_payer, 'owner'), release_papers_path = coalesce(p_release_papers_path, i.release_papers_path),
      released_on = p_released_on, rent_effect = coalesce(p_rent_effect, 'continues'), reduced_rent = p_reduced_rent, notes = p_notes
     where i.id = v_id and i.organisation_id = p_org;
    if not found then raise exception 'impoundment_not_found' using errcode = '22023'; end if;
  end if;
  -- on the road again once released (back to rented if a live agreement holds it, else available)
  select status into v_status from public.rental_vehicle_profiles where vehicle_id = p_vehicle;
  if p_released_on is null then
    perform public.rental_i_set_vehicle_status(p_vehicle, 'impounded', 'Impounded at ' || btrim(p_place));
  elsif v_status = 'impounded' then
    perform public.rental_i_set_vehicle_status(p_vehicle,
      case when exists (select 1 from public.rental_agreements a where a.vehicle_id = p_vehicle and a.status = 'active')
                and (select h.kind from public.rental_handovers h where h.vehicle_id = p_vehicle order by h.occurred_at desc limit 1) = 'handover'
           then 'rented' else 'available' end, 'Released from impound');
  end if;
  perform public.write_audit_log(p_org, 'rental.impound_saved', 'vehicle', p_vehicle, jsonb_build_object('fees', p_fees));
  return v_id;
end;
$$;

create or replace function public.rental_save_deactivation(
  p_org uuid, p_id uuid, p_driver uuid, p_platform text, p_deactivated_on date, p_reason text,
  p_rent_effect text, p_reduced_rent numeric, p_reinstated_on date
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := p_id;
begin
  perform public.rental_i_require(p_org);
  perform public.rental_i_driver_in_org(p_org, p_driver);
  if char_length(btrim(coalesce(p_reason, ''))) = 0 or char_length(btrim(coalesce(p_platform, ''))) = 0 then
    raise exception 'platform_and_reason_required' using errcode = '22023';
  end if;
  if v_id is null then
    insert into public.rental_deactivations (organisation_id, driver_id, platform, deactivated_on, reason, rent_effect, reduced_rent, reinstated_on)
    values (p_org, p_driver, btrim(p_platform), p_deactivated_on, btrim(p_reason), coalesce(p_rent_effect, 'continues'), p_reduced_rent, p_reinstated_on)
    returning id into v_id;
  else
    update public.rental_deactivations x set platform = btrim(p_platform), deactivated_on = p_deactivated_on, reason = btrim(p_reason),
      rent_effect = coalesce(p_rent_effect, 'continues'), reduced_rent = p_reduced_rent, reinstated_on = p_reinstated_on
     where x.id = v_id and x.organisation_id = p_org and x.driver_id = p_driver;
    if not found then raise exception 'deactivation_not_found' using errcode = '22023'; end if;
  end if;
  insert into public.rental_driver_profiles (driver_id, organisation_id, status, status_note)
  values (p_driver, p_org, case when p_reinstated_on is null then 'deactivated' else 'approved' end, btrim(p_reason))
  on conflict (driver_id) do update set status = excluded.status, status_note = excluded.status_note, updated_at = timezone('utc', now());
  perform public.write_audit_log(p_org, 'rental.deactivation_saved', 'driver', p_driver, jsonb_build_object('platform', p_platform));
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 13. Ending a rental, deposit settlement, closed-rental debt
-- ---------------------------------------------------------------------------

create or replace function public.rental_i_end_agreement(
  p_agreement uuid, p_end_type text, p_end_date date, p_reason text, p_actor uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.rental_agreements;
  r record;
  v_adj uuid;
  v_rem numeric;
begin
  select * into a from public.rental_agreements where id = p_agreement;
  if a.id is null then raise exception 'agreement_not_found' using errcode = '22023'; end if;
  if a.status = 'ended' then raise exception 'agreement_already_ended' using errcode = '23514'; end if;
  if p_end_type not in ('normal', 'termination', 'absconding', 'theft') then raise exception 'invalid_end_type' using errcode = '22023'; end if;
  if p_end_date is null or p_end_date < a.start_date then raise exception 'invalid_end_date' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) = 0 then raise exception 'reason_required' using errcode = '22023'; end if;

  update public.rental_agreements set status = 'ended', end_type = p_end_type, end_date = p_end_date, end_reason = btrim(p_reason),
    updated_at = timezone('utc', now()) where id = a.id;
  update public.rental_driver_profiles set status = 'ended', status_note = btrim(p_reason), updated_at = timezone('utc', now())
   where driver_id = a.driver_id;
  if p_end_type in ('absconding', 'theft') then
    perform public.rental_i_set_vehicle_status(a.vehicle_id, 'missing', 'Awaiting recovery: ' || p_end_type);
  end if;

  -- Rent already charged for weeks after the confirmed end date is credited back (unpaid part only).
  for r in select l.id, l.amount, l.driver_id from public.rental_ledger l
            where l.agreement_id = a.id and l.entry_type = 'rent' and l.week_start > p_end_date loop
    select c.remaining into v_rem from public.rental_i_open_charges(r.driver_id) c where c.ledger_id = r.id;
    if coalesce(v_rem, 0) > 0 then
      insert into public.rental_ledger (organisation_id, driver_id, agreement_id, vehicle_id, bucket, entry_type, amount, reason, created_by, note)
      values (a.organisation_id, r.driver_id, a.id, a.vehicle_id, 'account', 'adjustment', -v_rem, 'Rent after confirmed end date', p_actor, 'Auto credit')
      returning id into v_adj;
      insert into public.rental_allocations (organisation_id, driver_id, source_ledger_id, charge_ledger_id, kind, amount, reason, created_by)
      values (a.organisation_id, r.driver_id, v_adj, r.id, 'reallocation', v_rem, 'Rent after confirmed end date', p_actor);
    end if;
  end loop;
  perform public.rental_i_charge_agreement(a.id, p_end_date, p_actor);
  perform public.write_audit_log(a.organisation_id, 'rental.agreement_ended', 'agreement', a.id, jsonb_build_object('type', p_end_type, 'end_date', p_end_date));
end;
$$;


create or replace function public.rental_end_agreement(
  p_org uuid, p_agreement uuid, p_end_type text, p_end_date date, p_reason text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.rental_i_require(p_org);
  perform public.rental_i_agreement_in_org(p_org, p_agreement);
  perform public.rental_i_end_agreement(p_agreement, p_end_type, p_end_date, p_reason, auth.uid());
end;
$$;

-- Final statement: deposit is applied first, the rest refunded, any leftover debt moves to closed-rental debt.
create or replace function public.rental_i_settle_deposit(p_agreement uuid, p_actor uuid, p_refund_reference text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.rental_agreements;
  v_held numeric;
  v_owed numeric;
  v_apply numeric;
  v_refund numeric;
  v_left numeric;
  v_applied_id uuid;
  v_debt uuid;
  v_out uuid;
  c record;
  v_topup record;
  v_adj uuid;
begin
  select * into a from public.rental_agreements where id = p_agreement;
  if a.id is null then raise exception 'agreement_not_found' using errcode = '22023'; end if;
  if a.status <> 'ended' then raise exception 'agreement_not_ended' using errcode = '23514'; end if;
  if a.settled_at is not null then raise exception 'already_settled' using errcode = '23514'; end if;
  if a.end_type in ('normal', 'termination')
     and not exists (select 1 from public.rental_handovers h where h.agreement_id = a.id and h.kind = 'return' and h.is_final) then
    raise exception 'return_record_required: record the return (the office can complete it) before settling the deposit' using errcode = '23514';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(a.driver_id::text, 127));

  -- unpaid deposit top-ups are not a debt once the rental has ended
  for v_topup in select t.ledger_id, t.remaining from public.rental_i_open_charges(a.driver_id) t where t.entry_type = 'deposit_topup' loop
    insert into public.rental_ledger (organisation_id, driver_id, agreement_id, vehicle_id, bucket, entry_type, amount, reason, created_by, note)
    values (a.organisation_id, a.driver_id, a.id, a.vehicle_id, 'account', 'adjustment', -v_topup.remaining, 'Unpaid deposit top-up cancelled at settlement', p_actor, 'Auto credit')
    returning id into v_adj;
    insert into public.rental_allocations (organisation_id, driver_id, source_ledger_id, charge_ledger_id, kind, amount, reason, created_by)
    values (a.organisation_id, a.driver_id, v_adj, v_topup.ledger_id, 'reallocation', v_topup.remaining, 'Unpaid deposit top-up cancelled at settlement', p_actor);
  end loop;

  select coalesce(sum(l.amount), 0) into v_held from public.rental_ledger l where l.driver_id = a.driver_id and l.bucket = 'deposit';
  select coalesce(sum(c2.remaining), 0) into v_owed from public.rental_i_open_charges(a.driver_id) c2;
  v_apply := least(v_held, v_owed);
  if v_apply > 0 then
    insert into public.rental_ledger (organisation_id, driver_id, agreement_id, vehicle_id, bucket, entry_type, amount, created_by, note)
    values (a.organisation_id, a.driver_id, a.id, a.vehicle_id, 'deposit', 'deposit_deducted', -v_apply, p_actor, 'Deposit applied to the debt');
    insert into public.rental_ledger (organisation_id, driver_id, agreement_id, vehicle_id, bucket, entry_type, amount, created_by, note)
    values (a.organisation_id, a.driver_id, a.id, a.vehicle_id, 'account', 'deposit_applied', -v_apply, p_actor, 'Deposit applied to the debt')
    returning id into v_applied_id;
    perform public.rental_i_allocate(a.driver_id, date '2999-01-01', p_actor);
  end if;
  v_refund := v_held - v_apply;
  if v_refund > 0 then
    insert into public.rental_ledger (organisation_id, driver_id, agreement_id, vehicle_id, bucket, entry_type, amount, created_by, note)
    values (a.organisation_id, a.driver_id, a.id, a.vehicle_id, 'deposit', 'deposit_refund', -v_refund, p_actor, coalesce('Refunded: ' || p_refund_reference, 'Refunded'));
  end if;

  select coalesce(sum(c3.remaining), 0) into v_left from public.rental_i_open_charges(a.driver_id) c3;
  if v_left > 0 then
    insert into public.rental_closed_debts (organisation_id, driver_id, agreement_id, amount, closed_reason)
    values (a.organisation_id, a.driver_id, a.id, v_left, 'Left owing after the deposit was applied') returning id into v_debt;
    insert into public.rental_ledger (organisation_id, driver_id, agreement_id, vehicle_id, bucket, entry_type, amount, ref_id, created_by, note)
    values (a.organisation_id, a.driver_id, a.id, a.vehicle_id, 'account', 'closed_debt_out', -v_left, v_debt, p_actor, 'Moved to closed-rental debt')
    returning id into v_out;
    for c in select o.ledger_id, o.remaining from public.rental_i_open_charges(a.driver_id) o loop
      insert into public.rental_allocations (organisation_id, driver_id, source_ledger_id, charge_ledger_id, kind, amount, reason, created_by)
      values (a.organisation_id, a.driver_id, v_out, c.ledger_id, 'closed_debt', c.remaining, 'Moved to closed-rental debt', p_actor);
    end loop;
    insert into public.rental_ledger (organisation_id, driver_id, agreement_id, vehicle_id, bucket, entry_type, amount, ref_id, created_by, note)
    values (a.organisation_id, a.driver_id, a.id, a.vehicle_id, 'closed_debt', 'closed_debt_in', v_left, v_debt, p_actor, 'Closed-rental debt');
  end if;

  update public.rental_agreements set settled_at = now(), updated_at = timezone('utc', now()) where id = a.id;
  perform public.write_audit_log(a.organisation_id, 'rental.deposit_settled', 'agreement', a.id,
    jsonb_build_object('held', v_held, 'applied', v_apply, 'refund', v_refund, 'closed_debt', v_left));
  return jsonb_build_object('held', v_held, 'applied', v_apply, 'refund', v_refund, 'closed_debt', v_left);
end;
$$;


create or replace function public.rental_settle_deposit(p_org uuid, p_agreement uuid, p_refund_reference text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.rental_i_require(p_org);
  perform public.rental_i_agreement_in_org(p_org, p_agreement);
  return public.rental_i_settle_deposit(p_agreement, auth.uid(), p_refund_reference);
end;
$$;

create or replace function public.rental_collect_closed_debt(
  p_org uuid, p_debt uuid, p_amount numeric, p_received_by text, p_note text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.rental_closed_debts;
  v_out numeric;
begin
  perform public.rental_i_require(p_org);
  select * into d from public.rental_closed_debts where id = p_debt and organisation_id = p_org;
  if d.id is null then raise exception 'debt_not_found' using errcode = '22023'; end if;
  select coalesce(sum(l.amount), 0) into v_out from public.rental_ledger l where l.bucket = 'closed_debt' and l.ref_id = d.id;
  if p_amount is null or p_amount <= 0 or p_amount > v_out then raise exception 'invalid_amount' using errcode = '22023'; end if;
  insert into public.rental_ledger (organisation_id, driver_id, agreement_id, bucket, entry_type, amount, ref_id, received_by, note, created_by)
  values (p_org, d.driver_id, d.agreement_id, 'closed_debt', 'closed_debt_collect', -p_amount, d.id, nullif(btrim(p_received_by), ''), p_note, auth.uid());
  if v_out - p_amount = 0 then
    update public.rental_closed_debts set status = 'collected' where id = d.id;
  end if;
  perform public.write_audit_log(p_org, 'rental.closed_debt_collected', 'driver', d.driver_id, jsonb_build_object('amount', p_amount));
end;
$$;

create or replace function public.rental_writeoff_closed_debt(p_org uuid, p_debt uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  d public.rental_closed_debts;
  v_out numeric;
begin
  perform public.rental_i_require(p_org);
  if char_length(btrim(coalesce(p_reason, ''))) = 0 then raise exception 'reason_required' using errcode = '22023'; end if;
  select * into d from public.rental_closed_debts where id = p_debt and organisation_id = p_org and status = 'open';
  if d.id is null then raise exception 'debt_not_open' using errcode = '22023'; end if;
  select coalesce(sum(l.amount), 0) into v_out from public.rental_ledger l where l.bucket = 'closed_debt' and l.ref_id = d.id;
  if v_out > 0 then
    insert into public.rental_ledger (organisation_id, driver_id, agreement_id, bucket, entry_type, amount, ref_id, reason, created_by)
    values (p_org, d.driver_id, d.agreement_id, 'closed_debt', 'closed_debt_writeoff', -v_out, d.id, btrim(p_reason), auth.uid());
  end if;
  update public.rental_closed_debts set status = 'written_off' where id = d.id;
  perform public.write_audit_log(p_org, 'rental.closed_debt_written_off', 'driver', d.driver_id, jsonb_build_object('amount', v_out));
end;
$$;

-- ---------------------------------------------------------------------------
-- 14. Check-in tokens (admin side) and check-in review
-- ---------------------------------------------------------------------------

-- The caller generates 32 random bytes and passes only the sha256 hex. Issuing a new link for the
-- same agreement / driver / week revokes the previous unused one.
create or replace function public.rental_create_checkin_token(
  p_org uuid, p_agreement uuid, p_driver uuid, p_week date, p_token_hash text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.rental_agreements;
  s public.rental_settings;
  v_week date := public.rental_week_start(p_week);
  v_id uuid;
begin
  perform public.rental_i_require(p_org);
  a := public.rental_i_agreement_in_org(p_org, p_agreement);
  perform public.rental_i_driver_in_org(p_org, p_driver);
  if a.status <> 'active' then raise exception 'agreement_not_active' using errcode = '23514'; end if;
  if not exists (select 1 from public.rental_agreement_drivers x where x.agreement_id = a.id and x.driver_id = p_driver) then
    raise exception 'not_a_named_driver' using errcode = '23514';
  end if;
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then raise exception 'invalid_token_hash' using errcode = '22023'; end if;
  s := public.rental_i_settings(p_org);
  update public.rental_checkin_tokens set revoked_at = now()
   where agreement_id = a.id and driver_id = p_driver and week_start = v_week and revoked_at is null and locked_at is null;
  if exists (select 1 from public.rental_checkin_tokens t where t.agreement_id = a.id and t.driver_id = p_driver and t.week_start = v_week and t.revoked_at is null) then
    raise exception 'checkin_already_submitted_for_week' using errcode = '23514';
  end if;
  insert into public.rental_checkin_tokens (organisation_id, agreement_id, vehicle_id, driver_id, week_start, token_hash, expires_at, created_by)
  values (p_org, a.id, a.vehicle_id, p_driver, v_week, p_token_hash,
          ((v_week + 7 + s.checkin_grace_days)::timestamp at time zone 'Africa/Johannesburg'), auth.uid())
  returning id into v_id;
  perform public.write_audit_log(p_org, 'rental.checkin_link_issued', 'driver', p_driver, jsonb_build_object('week', v_week));
  return v_id;
end;
$$;

create or replace function public.rental_revoke_checkin_token(p_org uuid, p_token uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.rental_i_require(p_org);
  update public.rental_checkin_tokens set revoked_at = coalesce(revoked_at, now()) where id = p_token and organisation_id = p_org;
  if not found then raise exception 'token_not_found' using errcode = '22023'; end if;
  perform public.write_audit_log(p_org, 'rental.checkin_link_revoked', 'organisation', p_token, '{}'::jsonb);
end;
$$;

-- Office review of a flagged odometer: accept, correct it, or reject the reading.
-- A flagged reading never replaces valid mileage until this is done.
create or replace function public.rental_review_checkin(
  p_org uuid, p_checkin uuid, p_decision text, p_corrected_odometer integer, p_note text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  c public.rental_checkins;
begin
  perform public.rental_i_require(p_org);
  if p_decision not in ('accept', 'correct', 'reject') then raise exception 'invalid_decision' using errcode = '22023'; end if;
  if char_length(btrim(coalesce(p_note, ''))) = 0 then raise exception 'reason_required' using errcode = '22023'; end if;
  if p_decision = 'correct' and (p_corrected_odometer is null or p_corrected_odometer < 0) then
    raise exception 'corrected_odometer_required' using errcode = '22023';
  end if;
  select * into c from public.rental_checkins where id = p_checkin and organisation_id = p_org;
  if c.id is null then raise exception 'checkin_not_found' using errcode = '22023'; end if;
  update public.rental_checkins set
    odometer_status = case p_decision when 'accept' then 'accepted' when 'correct' then 'corrected' else 'rejected' end,
    corrected_odometer = case when p_decision = 'correct' then p_corrected_odometer end,
    review_note = btrim(p_note), reviewed_by = auth.uid(), reviewed_at = now()
   where id = p_checkin;
  perform public.write_audit_log(p_org, 'rental.checkin_reviewed', 'vehicle', c.vehicle_id, jsonb_build_object('decision', p_decision));
end;
$$;

create or replace function public.rental_acknowledge_checkin(p_org uuid, p_checkin uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.rental_i_require(p_org);
  update public.rental_checkins set acknowledged_by = auth.uid(), acknowledged_at = now()
   where id = p_checkin and organisation_id = p_org and acknowledged_at is null;
  perform public.write_audit_log(p_org, 'rental.checkin_acknowledged', 'organisation', p_checkin, '{}'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- 15. Reads: positions and profitability
-- ---------------------------------------------------------------------------

create or replace function public.rental_positions(p_org uuid, p_as_of date default null)
returns table (
  driver_id uuid, driver_name text, agreement_id uuid, vehicle_id uuid, agreement_status text,
  balance numeric, rent_owed numeric, other_owed numeric, topup_owed numeric,
  overdue_rent numeric, overdue_other numeric, overdue_total numeric,
  current_due numeric, late_1_20 numeric, late_21_plus numeric, credit numeric,
  deposit_required numeric, deposit_held numeric, weekly_rent numeric, cap numeric, over_cap boolean, closed_debt numeric
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.rental_i_require(p_org);
  return query
  select d.id, d.full_name::text, a.id, a.vehicle_id, a.status::text,
         p.balance, p.rent_owed, p.other_owed, p.topup_owed, p.overdue_rent, p.overdue_other, p.overdue_total,
         p.current_due, p.late_1_20, p.late_21_plus, p.credit, p.deposit_required, p.deposit_held, p.weekly_rent,
         p.cap, p.over_cap, p.closed_debt
    from public.drivers d
    left join lateral (
      select x.* from public.rental_agreements x where x.driver_id = d.id
       order by (x.status in ('draft', 'active')) desc, x.created_at desc limit 1
    ) a on true
    cross join lateral public.rental_i_position(d.id, p_as_of) p
   where d.organisation_id = p_org and d.fleet_label = 'rental_fleet' and d.deleted_at is null
   order by d.full_name;
end;
$$;

-- Per rental car: cash collected (confirmed payments / deposit applied to rent), maintenance, downtime.
-- Owner fuel is R0 by design: the rental driver pays their own petrol.
create or replace function public.rental_profitability_rows(p_org uuid, p_from date, p_to date)
returns table (
  vehicle_id uuid, vehicle_name text, vehicle_registration text,
  rent_charged numeric, rent_collected numeric, overdue_arrears numeric,
  maintenance_cost numeric, maintenance_records integer,
  impound_days integer, workshop_days integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_t0 timestamptz;
  v_t1 timestamptz;
begin
  if not (public.profitability_access(p_org) and public.rental_access(p_org)) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'invalid_range' using errcode = '22023';
  end if;
  v_t0 := p_from::timestamp at time zone 'Africa/Johannesburg';
  v_t1 := (p_to + 1)::timestamp at time zone 'Africa/Johannesburg';

  return query
  select v.id, v.name::text, v.registration_number::text,
    coalesce((select sum(l.amount) from public.rental_ledger l
               where l.vehicle_id = v.id and l.entry_type = 'rent' and l.week_start between p_from and p_to), 0)::numeric,
    coalesce((select sum(al.amount) from public.rental_allocations al
                join public.rental_ledger ch on ch.id = al.charge_ledger_id and ch.entry_type = 'rent'
                join public.rental_ledger src on src.id = al.source_ledger_id and src.entry_type in ('payment', 'deposit_applied')
               where ch.vehicle_id = v.id and al.created_at >= v_t0 and al.created_at < v_t1), 0)::numeric,
    coalesce((select sum(c.remaining) from public.rental_agreements ag
                join lateral public.rental_i_open_charges(ag.driver_id) c on c.agreement_id = ag.id and c.entry_type <> 'deposit_topup' and c.due_date < public.rental_today()
               where ag.vehicle_id = v.id), 0)::numeric,
    coalesce((select sum(wb.subtotal_excl) from public.workshop_bills wb
               where wb.vehicle_id = v.id and wb.organisation_id = p_org and wb.deleted_at is null and wb.status = 'approved'
                 and wb.bill_date between p_from and p_to), 0)::numeric,
    coalesce((select count(*) from public.workshop_bills wb
               where wb.vehicle_id = v.id and wb.organisation_id = p_org and wb.deleted_at is null and wb.status = 'approved'
                 and wb.bill_date between p_from and p_to), 0)::int,
    coalesce((select sum(greatest(0, least(coalesce(i.released_on, p_to), p_to) - greatest(i.impounded_on, p_from) + 1))
                from public.rental_impoundments i where i.vehicle_id = v.id), 0)::int,
    coalesce((select sum(greatest(0, extract(epoch from (least(s.until_at, v_t1) - greatest(s.from_at, v_t0))) / 86400))
                from (select g.from_at, coalesce(lead(g.from_at) over (partition by g.vehicle_id order by g.from_at), now()) as until_at, g.status
                        from public.rental_vehicle_status_log g where g.vehicle_id = v.id) s
               where s.status = 'workshop'), 0)::int
  from public.vehicles v
  where v.organisation_id = p_org and v.fleet_label = 'rental_fleet' and v.deleted_at is null and v.status = 'active'
  order by v.name;
end;
$$;

-- ---------------------------------------------------------------------------
-- 16. Odometer, public check-in RPCs (service role only), the driver's own summary
-- ---------------------------------------------------------------------------

-- Last accepted odometer for a vehicle (handover / return readings and accepted or corrected check-ins).
create or replace function public.rental_i_last_odometer(p_vehicle uuid)
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select x.odo from (
    select h.occurred_at as at, h.odometer as odo from public.rental_handovers h where h.vehicle_id = p_vehicle
    union all
    select c.submitted_at, coalesce(c.corrected_odometer, c.odometer)
      from public.rental_checkins c where c.vehicle_id = p_vehicle and c.odometer_status in ('accepted', 'corrected')
  ) x order by x.at desc limit 1;
$$;

create or replace function public.rental_i_checkin_due_at(p_org uuid, p_week date)
returns timestamptz
language sql
stable
security definer
set search_path = public
as $$
  select ((p_week + ((s.checkin_dow + 6) % 7))::timestamp + s.checkin_time) at time zone 'Africa/Johannesburg'
    from (select (public.rental_i_settings(p_org)).*) s;
$$;

-- Own money only: balance, rent vs other, arrears and deposit. Nothing about cap, profit or costs.
create or replace function public.rental_i_driver_view(p_driver uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  p record;
begin
  select * into p from public.rental_i_position(p_driver);
  return jsonb_build_object(
    'balance', p.balance, 'rent_owed', p.rent_owed, 'other_owed', p.other_owed,
    'overdue_total', p.overdue_total, 'late_1_20', p.late_1_20, 'late_21_plus', p.late_21_plus,
    'credit', p.credit, 'deposit_held', p.deposit_held, 'deposit_required', p.deposit_required,
    'weekly_rent', p.weekly_rent
  );
end;
$$;

-- Token lookup for /check-in/<token>. Returns a neutral {"status":"invalid"} for anything unusable.
-- Bad lookups are counted per caller hash; over the limit every lookup is invalid for a while.
create or replace function public.rental_public_checkin_lookup(p_token_hash text, p_ip_hash text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.rental_checkin_tokens;
  v_fail integer;
  v_ip text := coalesce(nullif(p_ip_hash, ''), 'unknown');
  d public.drivers;
  v public.vehicles;
begin
  delete from public.rental_token_failures where at < now() - interval '1 day';
  select count(*) into v_fail from public.rental_token_failures where ip_hash = v_ip and at > now() - interval '15 minutes';
  if v_fail >= 10 then
    return jsonb_build_object('status', 'invalid');
  end if;
  select * into t from public.rental_checkin_tokens where token_hash = p_token_hash;
  if t.id is null or t.revoked_at is not null or t.expires_at < now() then
    insert into public.rental_token_failures (ip_hash) values (v_ip);
    return jsonb_build_object('status', 'invalid');
  end if;
  select * into d from public.drivers where id = t.driver_id;
  select * into v from public.vehicles where id = t.vehicle_id;
  return jsonb_build_object(
    'status', case when t.locked_at is not null then 'locked' else 'ok' end,
    'token_id', t.id, 'organisation_id', t.organisation_id, 'agreement_id', t.agreement_id,
    'driver_id', t.driver_id, 'vehicle_id', t.vehicle_id, 'week_start', t.week_start,
    'expires_at', t.expires_at,
    'due_at', public.rental_i_checkin_due_at(t.organisation_id, t.week_start),
    'first_name', split_part(d.full_name, ' ', 1),
    'vehicle_name', v.name, 'vehicle_registration', v.registration_number,
    'view', public.rental_i_driver_view(t.driver_id)
  );
end;
$$;

-- Submit: validates the token again, applies the odometer rules, stores the check-in and locks the link.
-- p_payload: {"checkin_id": uuid, "odometer": int, "issues": [..], "notes": text,
--             "photos": [{"kind","path","taken_at"}], "payment": {"amount": n, "reference": text}}
create or replace function public.rental_public_checkin_submit(p_token_hash text, p_ip_hash text, p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  t public.rental_checkin_tokens;
  s public.rental_settings;
  a public.rental_agreements;
  v_ip text := coalesce(nullif(p_ip_hash, ''), 'unknown');
  v_id uuid;
  v_odo integer;
  v_last integer;
  v_flags text[] := '{}';
  v_issues text[];
  v_kinds text[];
  v_status text;
  ph jsonb;
  v_prefix text;
  v_pay numeric;
begin
  select * into t from public.rental_checkin_tokens where token_hash = p_token_hash for update;
  if t.id is null or t.revoked_at is not null or t.expires_at < now() then
    insert into public.rental_token_failures (ip_hash) values (v_ip);
    return jsonb_build_object('status', 'invalid');
  end if;
  if t.locked_at is not null then
    return jsonb_build_object('status', 'locked');
  end if;
  select * into a from public.rental_agreements where id = t.agreement_id;
  if a.status <> 'active' then
    return jsonb_build_object('status', 'invalid');
  end if;
  s := public.rental_i_settings(t.organisation_id);

  v_id := (p_payload->>'checkin_id')::uuid;
  v_odo := (p_payload->>'odometer')::integer;
  if v_id is null or v_odo is null or v_odo < 0 or v_odo > 2000000 then
    return jsonb_build_object('status', 'bad_request', 'error', 'odometer_required');
  end if;
  select coalesce(array_agg(distinct i), '{}') into v_issues
    from jsonb_array_elements_text(coalesce(p_payload->'issues', '[]'::jsonb)) i;
  if not (v_issues <@ array['tyres', 'brakes', 'windscreen', 'lights', 'warning_lights', 'cleanliness', 'missing_spare_tools', 'new_damage']::text[]) then
    return jsonb_build_object('status', 'bad_request', 'error', 'invalid_issue');
  end if;

  v_prefix := t.organisation_id::text || '/checkins/' || v_id::text || '/';
  select coalesce(array_agg(distinct e->>'kind'), '{}') into v_kinds from jsonb_array_elements(coalesce(p_payload->'photos', '[]'::jsonb)) e;
  if not (v_kinds @> array['dash_odometer', 'selfie']) then
    return jsonb_build_object('status', 'bad_request', 'error', 'photos_required');
  end if;
  if 'new_damage' = any (v_issues) and not (v_kinds && array['exterior', 'damage']) then
    return jsonb_build_object('status', 'bad_request', 'error', 'damage_photo_required');
  end if;
  for ph in select * from jsonb_array_elements(coalesce(p_payload->'photos', '[]'::jsonb)) loop
    if (ph->>'path') is null or left(ph->>'path', length(v_prefix)) <> v_prefix
       or (ph->>'kind') not in ('dash_odometer', 'selfie', 'exterior', 'damage', 'payment_proof') then
      return jsonb_build_object('status', 'bad_request', 'error', 'invalid_photo');
    end if;
  end loop;

  -- Odometer rules: flagged readings are kept for review and never replace valid mileage.
  v_last := public.rental_i_last_odometer(t.vehicle_id);
  if v_last is not null then
    if v_odo < v_last then v_flags := v_flags || 'lower_than_last'::text; end if;
    if v_odo = v_last then v_flags := v_flags || 'unchanged'::text; end if;
    if v_odo - v_last > s.weekly_km_limit then v_flags := v_flags || 'jump_over_limit'::text; end if;
  end if;
  v_status := case when cardinality(v_flags) = 0 then 'accepted' else 'flagged' end;

  insert into public.rental_checkins (
    id, organisation_id, agreement_id, vehicle_id, driver_id, token_id, week_start, odometer, odometer_flags, odometer_status,
    all_ok, issues, notes, needs_attention
  ) values (
    v_id, t.organisation_id, t.agreement_id, t.vehicle_id, t.driver_id, t.id, t.week_start, v_odo, v_flags, v_status,
    cardinality(v_issues) = 0, v_issues, left(nullif(btrim(coalesce(p_payload->>'notes', '')), ''), 1000),
    v_issues && array['brakes', 'warning_lights']
  );
  for ph in select * from jsonb_array_elements(p_payload->'photos') loop
    insert into public.rental_checkin_photos (organisation_id, checkin_id, kind, storage_path)
    values (t.organisation_id, v_id, ph->>'kind', ph->>'path');
  end loop;

  -- Optional proof of payment: pending until the office confirms it.
  v_pay := nullif(p_payload#>>'{payment,amount}', '')::numeric;
  if v_pay is not null and v_pay > 0 and 'payment_proof' = any (v_kinds) then
    insert into public.rental_payments (organisation_id, driver_id, agreement_id, amount, method, source, reference, proof_path, received_on)
    select t.organisation_id, t.driver_id, t.agreement_id, v_pay, 'eft', 'driver_proof',
           left(coalesce(p_payload#>>'{payment,reference}', ''), 80),
           (select e->>'path' from jsonb_array_elements(p_payload->'photos') e where e->>'kind' = 'payment_proof' limit 1),
           public.rental_today();
  end if;

  update public.rental_checkin_tokens set locked_at = now() where id = t.id;
  return jsonb_build_object('status', 'ok', 'checkin_id', v_id, 'flagged', v_status = 'flagged');
end;
$$;

-- The signed-in rental driver's own summary: balance, arrears, reminders and statement. Null for anyone else.
create or replace function public.rental_my_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  d public.drivers;
  a public.rental_agreements;
  v public.vehicles;
  s public.rental_settings;
  v_week date := public.rental_week_start(public.rental_today());
  v_due timestamptz;
  v_last record;
  v_next_rent date;
  v_stmt jsonb;
begin
  if auth.uid() is null then return null; end if;
  select * into d from public.drivers x
   where x.profile_id = auth.uid() and x.fleet_label = 'rental_fleet' and x.deleted_at is null
   order by x.created_at limit 1;
  if d.id is null then return null; end if;
  select * into a from public.rental_agreements x where x.driver_id = d.id
   order by (x.status in ('draft', 'active')) desc, x.created_at desc limit 1;
  if a.id is not null then select * into v from public.vehicles where id = a.vehicle_id; end if;
  s := public.rental_i_settings(d.organisation_id);
  v_due := public.rental_i_checkin_due_at(d.organisation_id, v_week);
  select c.submitted_at, c.week_start into v_last from public.rental_checkins c where c.driver_id = d.id order by c.submitted_at desc limit 1;
  select min(c.due_date) into v_next_rent from public.rental_i_open_charges(d.id) c where c.entry_type = 'rent';

  select coalesce(jsonb_agg(r order by r.at desc), '[]'::jsonb) into v_stmt from (
    select l.created_at as at,
           case l.entry_type when 'rent' then 'Weekly rent' when 'fine' then 'Fine' when 'excess' then 'Excess'
             when 'repair' then 'Repair contribution' when 'adjustment' then 'Adjustment' when 'deposit_topup' then 'Deposit top-up'
             when 'payment' then 'Payment received' when 'deposit_applied' then 'Deposit applied' else initcap(replace(l.entry_type, '_', ' ')) end as label,
           l.amount, l.due_date, l.reason,
           sum(l.amount) over (order by l.created_at, l.id) as running_balance
      from public.rental_ledger l where l.driver_id = d.id and l.bucket = 'account'
     order by l.created_at desc, l.id desc limit 40
  ) r;

  return jsonb_build_object(
    'driver_name', d.full_name, 'status', (select p.status from public.rental_driver_profiles p where p.driver_id = d.id),
    'vehicle_name', v.name, 'vehicle_registration', v.registration_number,
    'view', public.rental_i_driver_view(d.id),
    'next_rent_due', v_next_rent,
    'checkin_due_at', v_due,
    'checkin_done_this_week', exists (select 1 from public.rental_checkins c where c.driver_id = d.id and c.week_start = v_week),
    'last_checkin_at', v_last.submitted_at,
    'statement', v_stmt
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 17. Staff & Travel profitability leaves rental cars out (00126 functions re-created with ONE
--     extra filter each: vehicles.fleet_label = 'staff_travel'). Every other line is unchanged,
--     so existing Staff & Travel numbers do not move.
-- ---------------------------------------------------------------------------

create or replace function public.profitability_vehicle_rows(
  p_organisation_id uuid,
  p_from date,
  p_to date,
  p_include_drafts boolean default false
)
returns table (
  vehicle_id uuid,
  vehicle_name text,
  vehicle_registration text,
  trips integer,
  revenue numeric,
  fuel_cost numeric,
  fuel_records integer,
  fuel_unpriced integer,
  maintenance_cost numeric,
  maintenance_records integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_t0 timestamptz;
  v_t1 timestamptz;
begin
  if not public.profitability_access(p_organisation_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'invalid_range' using errcode = '22023';
  end if;
  v_t0 := p_from::timestamp at time zone 'Africa/Johannesburg';
  v_t1 := (p_to + 1)::timestamp at time zone 'Africa/Johannesburg';

  return query
  with rev as (
    select a.vehicle_id, count(*)::int as trips, sum(il.amount) as revenue
      from public.invoice_lines il
      join public.invoices i on i.id = il.invoice_id and i.deleted_at is null
      join public.trips t on t.id = il.trip_id and t.deleted_at is null
      join lateral (
        select ta.vehicle_id
          from public.trip_assignments ta
         where ta.trip_id = t.id and ta.released_at is null and ta.deleted_at is null
         order by ta.assigned_at desc
         limit 1
      ) a on true
     where il.organisation_id = p_organisation_id
       and il.line_type = 'trip'
       and (i.status in ('issued', 'paid') or (p_include_drafts and i.status = 'draft'))
       and t.planned_start >= v_t0 and t.planned_start < v_t1
       and a.vehicle_id is not null
     group by a.vehicle_id
  ),
  fuel as (
    select f.vehicle_id,
           count(*)::int as recs,
           count(*) filter (where f.total_amount is null)::int as unpriced,
           sum(f.total_amount) as cost
      from public.fuel_fillups f
     where f.organisation_id = p_organisation_id
       and f.deleted_at is null
       and f.filled_at >= v_t0 and f.filled_at < v_t1
     group by f.vehicle_id
  ),
  maint as (
    select wb.vehicle_id, count(*)::int as recs, sum(wb.subtotal_excl) as cost
      from public.workshop_bills wb
     where wb.organisation_id = p_organisation_id
       and wb.deleted_at is null
       and wb.status = 'approved'
       and wb.vehicle_id is not null
       and wb.bill_date between p_from and p_to
     group by wb.vehicle_id
  )
  select v.id,
         v.name::text,
         v.registration_number::text,
         coalesce(r.trips, 0)::int,
         coalesce(r.revenue, 0)::numeric,
         f.cost::numeric,
         coalesce(f.recs, 0)::int,
         coalesce(f.unpriced, 0)::int,
         coalesce(m.cost, 0)::numeric,
         coalesce(m.recs, 0)::int
    from public.vehicles v
    left join rev r on r.vehicle_id = v.id
    left join fuel f on f.vehicle_id = v.id
    left join maint m on m.vehicle_id = v.id
   where v.organisation_id = p_organisation_id
     and v.deleted_at is null
     and v.status = 'active'
     and v.fleet_label = 'staff_travel'
   order by v.name;
end;
$$;

create or replace function public.profitability_rows(
  p_organisation_id uuid,
  p_from date,
  p_to date,
  p_include_drafts boolean default false
)
returns table (
  driver_id uuid,
  driver_name text,
  vehicle_id uuid,
  vehicle_name text,
  vehicle_registration text,
  trips integer,
  revenue numeric,
  fuel_cost numeric,
  fuel_records integer,
  fuel_unpriced integer,
  maintenance_cost numeric,
  maintenance_records integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_t0 timestamptz;
  v_t1 timestamptz;
begin
  if not public.profitability_access(p_organisation_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'invalid_range' using errcode = '22023';
  end if;

  v_t0 := p_from::timestamp at time zone 'Africa/Johannesburg';
  v_t1 := (p_to + 1)::timestamp at time zone 'Africa/Johannesburg';

  return query
  with rev as (
    select a.driver_id, a.vehicle_id,
           count(*)::int as trips,
           sum(il.amount) as revenue
      from public.invoice_lines il
      join public.invoices i on i.id = il.invoice_id and i.deleted_at is null
      join public.trips t on t.id = il.trip_id and t.deleted_at is null
      join lateral (
        select ta.driver_id, ta.vehicle_id
          from public.trip_assignments ta
         where ta.trip_id = t.id and ta.released_at is null and ta.deleted_at is null
         order by ta.assigned_at desc
         limit 1
      ) a on true
     where il.organisation_id = p_organisation_id
       and il.line_type = 'trip'
       and (i.status in ('issued', 'paid') or (p_include_drafts and i.status = 'draft'))
       and t.planned_start >= v_t0 and t.planned_start < v_t1
       and a.vehicle_id is not null
       and a.driver_id is not null
     group by a.driver_id, a.vehicle_id
  ),
  fuel as (
    select f.driver_id, f.vehicle_id,
           count(*)::int as recs,
           count(*) filter (where f.total_amount is null)::int as unpriced,
           sum(f.total_amount) as cost
      from public.fuel_fillups f
     where f.organisation_id = p_organisation_id
       and f.deleted_at is null
       and f.driver_id is not null
       and f.filled_at >= v_t0 and f.filled_at < v_t1
     group by f.driver_id, f.vehicle_id
  ),
  driverless as (
    select f.vehicle_id,
           count(*)::int as recs,
           count(*) filter (where f.total_amount is null)::int as unpriced,
           sum(f.total_amount) as cost
      from public.fuel_fillups f
     where f.organisation_id = p_organisation_id
       and f.deleted_at is null
       and f.driver_id is null
       and f.filled_at >= v_t0 and f.filled_at < v_t1
     group by f.vehicle_id
  ),
  combos as (
    select r.driver_id, r.vehicle_id from rev r
    union
    select f.driver_id, f.vehicle_id from fuel f
  ),
  maint as (
    select wb.vehicle_id,
           count(*)::int as recs,
           sum(wb.subtotal_excl) as cost
      from public.workshop_bills wb
     where wb.organisation_id = p_organisation_id
       and wb.deleted_at is null
       and wb.status = 'approved'
       and wb.vehicle_id is not null
       and wb.bill_date between p_from and p_to
     group by wb.vehicle_id
  ),
  shares as (
    select c.driver_id, c.vehicle_id,
           case
             when sum(coalesce(r.trips, 0)) over (partition by c.vehicle_id) > 0
               then coalesce(r.trips, 0)::numeric
                    / sum(coalesce(r.trips, 0)) over (partition by c.vehicle_id)
             else 1.0 / count(*) over (partition by c.vehicle_id)
           end as share
      from combos c
      left join rev r on r.driver_id = c.driver_id and r.vehicle_id = c.vehicle_id
  )
  select c.driver_id,
         d.full_name::text,
         c.vehicle_id,
         v.name::text,
         v.registration_number::text,
         coalesce(r.trips, 0)::int,
         coalesce(r.revenue, 0)::numeric,
         case when f.cost is null and dl.cost is null then null
              else coalesce(f.cost, 0) + coalesce(round(dl.cost * s.share, 2), 0) end::numeric,
         (coalesce(f.recs, 0) + case when coalesce(dl.recs, 0) > 0 and s.share > 0 then 1 else 0 end)::int,
         (coalesce(f.unpriced, 0) + case when coalesce(dl.unpriced, 0) > 0 and s.share > 0 then 1 else 0 end)::int,
         coalesce(round(m.cost * s.share, 2), 0)::numeric,
         coalesce(m.recs, 0)::int
    from combos c
    join public.drivers d on d.id = c.driver_id
    join public.vehicles v on v.id = c.vehicle_id
    join shares s on s.driver_id = c.driver_id and s.vehicle_id = c.vehicle_id
    left join rev r on r.driver_id = c.driver_id and r.vehicle_id = c.vehicle_id
    left join fuel f on f.driver_id = c.driver_id and f.vehicle_id = c.vehicle_id
    left join driverless dl on dl.vehicle_id = c.vehicle_id
    left join maint m on m.vehicle_id = c.vehicle_id
   where v.fleet_label = 'staff_travel'
   order by coalesce(r.revenue, 0) desc, d.full_name;
end;
$$;

-- ---------------------------------------------------------------------------
-- 18. Function privileges. Internal helpers: nobody. Public check-in RPCs: service_role only, never
--     anon or authenticated. Admin RPCs: authenticated (each one checks rental_access itself).
-- ---------------------------------------------------------------------------

do $$
declare
  f record;
  v_admin text[] := array[
    'rental_save_settings', 'rental_set_fleet_label', 'rental_save_vehicle_profile', 'rental_set_vehicle_status',
    'rental_save_driver_profile', 'rental_set_driver_status', 'rental_save_compliance_item', 'rental_save_insurance',
    'rental_save_agreement', 'rental_sign_agreement', 'rental_add_reduction', 'rental_gate_check', 'rental_record_handover',
    'rental_handover_compare', 'rental_who_had_vehicle', 'rental_generate_charges', 'rental_add_charge',
    'rental_record_payment', 'rental_confirm_payment', 'rental_reject_payment', 'rental_reallocate', 'rental_review_cap',
    'rental_save_fine', 'rental_set_fine_status', 'rental_charge_fine', 'rental_save_impound', 'rental_save_deactivation',
    'rental_end_agreement', 'rental_settle_deposit', 'rental_collect_closed_debt', 'rental_writeoff_closed_debt',
    'rental_create_checkin_token', 'rental_revoke_checkin_token', 'rental_review_checkin', 'rental_acknowledge_checkin',
    'rental_positions', 'rental_profitability_rows', 'rental_my_summary', 'rental_access', 'rental_file_path_allowed'
  ];
  v_service text[] := array['rental_public_checkin_lookup', 'rental_public_checkin_submit'];
begin
  for f in
    select p.oid::regprocedure as sig, p.proname
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname like 'rental\_%'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname = any (v_admin) then
      execute format('grant execute on function %s to authenticated', f.sig);
    elsif f.proname = any (v_service) then
      execute format('grant execute on function %s to service_role', f.sig);
    end if;
  end loop;
end $$;

-- pure date helpers are harmless for everyone signed in
grant execute on function public.rental_today() to authenticated;
grant execute on function public.rental_week_start(date) to authenticated;

revoke all on function public.profitability_vehicle_rows(uuid, date, date, boolean) from public, anon;
revoke all on function public.profitability_rows(uuid, date, date, boolean) from public, anon;
grant execute on function public.profitability_vehicle_rows(uuid, date, date, boolean) to authenticated;
grant execute on function public.profitability_rows(uuid, date, date, boolean) to authenticated;

commit;
