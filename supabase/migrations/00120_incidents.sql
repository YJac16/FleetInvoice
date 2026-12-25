-- =============================================================================
-- 00120: GoOps Accident / Incident Reporting Module (MVP)
-- =============================================================================
-- PROPOSED ONLY. Not applied to any remote database. Needs Yaseen's OK before
-- apply, and targets the demo DB (afeeqbcwwpquqjeowksa) first — never live
-- (fyxyajsugvhjgukzhlkc / tggxnvombexvxblsntsm) without a separate go.
--
-- Approved decisions (Yaseen, 25 Dec 2026 10:59 SAST):
--   * Basic accident log on all tiers (Starter, Growth, Scale) via 'core'.
--   * Admin follow-up (claim workflow, excess, quotes, workshop link, downtime)
--     on Growth and Scale ONLY, gated via existing 'maintenance' entitlement
--     (public.maintenance_org_entitled, 00116).
--   * Legal police reporting deadline (NRTA s61(1)(f): 24h if injury/fatality
--     and not reported at scene; else end of first SA working day in SAST)
--     plus an always-on 24-hour nudge.
--   * POPIA s26: injury details live in public.incident_injuries (minimal notes)
--     and are SELECT-visible to platform_owner and organisation_admin ONLY
--     (hidden from manager, dispatcher, supervisor and driver). Drivers may
--     INSERT injury rows only while creating/editing their own unlocked report.
--   * Money fields (insurer claim, excess, settlement, repair quotes) live in
--     separate tables (public.incident_financials, public.incident_quotes) and
--     a separate private bucket ('incident-quotes'), accessible ONLY to
--     organisation_admin, manager and platform_owner on Growth/Scale. Drivers,
--     dispatchers and supervisors get 0 rows and no storage access.
--
-- Additive only: new tables, helper functions, triggers and private storage
-- buckets. No existing table or constraint is altered.
--
-- Rollback: supabase/rollback-00120.sql
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. South African Public Holidays & NRTA s61(1)(f) Police Deadline Helpers
-- ---------------------------------------------------------------------------

-- Computes Gregorian Easter Sunday for a given year (Anonymous Gregorian algorithm).
create or replace function public.sa_easter_sunday(p_year integer)
returns date
language plpgsql
immutable
set search_path = pg_catalog
as $$
declare
  a integer := p_year % 19;
  b integer := p_year / 100;
  c integer := p_year % 100;
  d integer := b / 4;
  e integer := b % 4;
  f integer := (b + 8) / 25;
  g integer := (b - f + 1) / 3;
  h integer := (19 * a + b - d - g + 15) % 30;
  i integer := c / 4;
  k integer := c % 4;
  l integer := (32 + 2 * e + 2 * i - h - k) % 7;
  m integer := (a + 11 * h + 22 * l) / 451;
  v_month integer := (h + l - 7 * m + 114) / 31;
  v_day integer := ((h + l - 7 * m + 114) % 31) + 1;
begin
  return make_date(p_year, v_month, v_day);
end;
$$;

-- True when p_date is a South African statutory public holiday
-- (Public Holidays Act 36 of 1994, including s2(1) Monday observation when a
-- fixed holiday falls on a Sunday, plus Good Friday and Family Day).
create or replace function public.is_sa_public_holiday(p_date date)
returns boolean
language plpgsql
immutable
set search_path = pg_catalog, public
as $$
declare
  v_year integer := extract(year from p_date)::integer;
  v_easter date := public.sa_easter_sunday(v_year);
  v_fixed date[] := array[
    make_date(v_year, 1, 1),   -- New Year's Day
    make_date(v_year, 3, 21),  -- Human Rights Day
    make_date(v_year, 4, 27),  -- Freedom Day
    make_date(v_year, 5, 1),   -- Workers' Day
    make_date(v_year, 6, 16),  -- Youth Day
    make_date(v_year, 8, 9),   -- National Women's Day
    make_date(v_year, 9, 24),  -- Heritage Day
    make_date(v_year, 12, 16), -- Day of Reconciliation
    make_date(v_year, 12, 25), -- Christmas Day
    make_date(v_year, 12, 26)  -- Day of Goodwill
  ];
  v_h date;
begin
  if p_date is null then
    return false;
  end if;
  -- Movable Easter holidays
  if p_date = (v_easter - 2) or p_date = (v_easter + 1) then
    return true;
  end if;
  -- Fixed holidays + s2(1) Monday observation when falling on a Sunday
  foreach v_h in array v_fixed loop
    if p_date = v_h then
      return true;
    end if;
    if extract(dow from v_h) = 0 and p_date = (v_h + 1) then
      return true;
    end if;
  end loop;
  -- Special case: 1 Jan of next year can't shift back, but 26 Dec falling on Sunday
  -- shifts to 27 Dec (handled above). If 1 Jan fell on Sunday in same year, 2 Jan
  -- is already handled above.
  return false;
end;
$$;

-- Returns the NRTA s61(1)(f) legal police reporting deadline in UTC:
--   * Reported at scene -> p_occurred_at (satisfied at scene)
--   * Injury or fatality -> p_occurred_at + 24 hours
--   * Damage only -> end of the first SA working day after p_occurred_at in SAST
--     (23:59:59 Africa/Johannesburg, skipping weekends and SA public holidays).
create or replace function public.incident_legal_police_deadline(
  p_occurred_at timestamptz,
  p_any_injury_or_fatality boolean,
  p_reported_at_scene boolean default false
)
returns timestamptz
language plpgsql
immutable
set search_path = pg_catalog, public
as $$
declare
  v_day date;
begin
  if p_reported_at_scene then
    return p_occurred_at;
  end if;
  if coalesce(p_any_injury_or_fatality, false) then
    return p_occurred_at + interval '24 hours';
  end if;
  v_day := ((p_occurred_at at time zone 'Africa/Johannesburg')::date) + 1;
  while extract(dow from v_day) in (0, 6) or public.is_sa_public_holiday(v_day) loop
    v_day := v_day + 1;
  end loop;
  return ((v_day::timestamp + time '23:59:59') at time zone 'Africa/Johannesburg');
end;
$$;

revoke all on function public.sa_easter_sunday(integer) from public;
revoke all on function public.is_sa_public_holiday(date) from public;
revoke all on function public.incident_legal_police_deadline(timestamptz, boolean, boolean) from public;
grant execute on function public.sa_easter_sunday(integer) to authenticated, service_role;
grant execute on function public.is_sa_public_holiday(date) to authenticated, service_role;
grant execute on function public.incident_legal_police_deadline(timestamptz, boolean, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Validation & Entitlement Helpers
-- ---------------------------------------------------------------------------

-- Validates the fixed 9-area post-incident damage checklist JSONB object.
create or replace function public.incident_damage_checklist_valid(p_val jsonb)
returns boolean
language plpgsql
immutable
set search_path = pg_catalog
as $$
declare
  v_key text;
  v_status text;
  v_allowed_keys constant text[] := array[
    'front', 'rear', 'left', 'right', 'roof', 'glass', 'lights', 'wheels', 'interior'
  ];
begin
  if p_val is null or jsonb_typeof(p_val) <> 'object' then
    return false;
  end if;
  for v_key, v_status in select key, value from jsonb_each_text(p_val) loop
    if not (v_key = any (v_allowed_keys)) then
      return false;
    end if;
    if v_status not in ('ok', 'damaged', 'severe') then
      return false;
    end if;
  end loop;
  return true;
end;
$$;

revoke all on function public.incident_damage_checklist_valid(jsonb) from public;
grant execute on function public.incident_damage_checklist_valid(jsonb) to authenticated, service_role;

-- Growth & Scale follow-up gate: delegates to existing maintenance entitlement
-- (00116) plus platform_owner bypass (matching 00113).
create or replace function public.incidents_followup_allowed(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_platform_owner() or public.maintenance_org_entitled(p_org);
$$;

revoke all on function public.incidents_followup_allowed(uuid) from public, anon;
grant execute on function public.incidents_followup_allowed(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Core Tables
-- ---------------------------------------------------------------------------

-- 3a. public.incidents (operational fields only — NO money, NO injury notes)
create table if not exists public.incidents (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  reference_code text not null,
  driver_id uuid references public.drivers (id) on delete set null,
  vehicle_id uuid not null references public.vehicles (id) on delete restrict,
  trip_id uuid references public.trips (id) on delete set null,
  reported_by uuid not null references auth.users (id) on delete restrict,

  -- Scene details
  occurred_at timestamptz not null default timezone('utc', now()),
  latitude double precision check (latitude is null or (latitude between -90 and 90)),
  longitude double precision check (longitude is null or (longitude between -180 and 180)),
  location_accuracy_m double precision check (location_accuracy_m is null or location_accuracy_m >= 0),
  location_address text,
  description text not null check (char_length(btrim(description)) > 0),
  weather_conditions text,
  road_surface text,

  -- Vehicle state & damage checklist
  vehicle_driveable boolean not null default true,
  damage_checklist jsonb not null default '{
    "front":"ok","rear":"ok","left":"ok","right":"ok",
    "roof":"ok","glass":"ok","lights":"ok","wheels":"ok","interior":"ok"
  }'::jsonb check (public.incident_damage_checklist_valid(damage_checklist)),
  tow_company text,
  tow_truck_reg text,
  tow_driver_name text,

  -- High-level flags only (drives NRTA s61(1)(f) deadline; details live in incident_injuries)
  passenger_count integer not null default 0 check (passenger_count >= 0),
  any_injury boolean not null default false,
  any_fatality boolean not null default false,

  -- Police / SAPS section
  police_reported boolean not null default false,
  police_reported_at_scene boolean not null default false,
  police_attended_scene boolean not null default false,
  police_report_channel text check (
    police_report_channel is null
    or police_report_channel in ('police_station', 'traffic_office', 'at_scene', 'online_natis')
  ),
  police_station_name text,
  police_station_lat double precision check (police_station_lat is null or (police_station_lat between -90 and 90)),
  police_station_lon double precision check (police_station_lon is null or (police_station_lon between -180 and 180)),
  police_ref_type text check (police_ref_type is null or police_ref_type in ('AR', 'CAS', 'CRN')),
  police_ref_number text,
  police_officer_name text,
  police_reported_at timestamptz,
  police_legal_deadline_at timestamptz not null,
  police_nudge_deadline_at timestamptz not null,

  -- Workflow & operational downtime (follow-up statuses & off-road writes gated to Growth/Scale)
  status text not null default 'reported' check (
    status in (
      'draft',
      'reported',
      'police_reported',
      'claim_lodged',
      'assessed',
      'repair_approved',
      'in_repair',
      'closed',
      'no_claim'
    )
  ),
  locked_by_admin boolean not null default false,
  off_road_from date,
  off_road_to date,
  downtime_days integer generated always as (
    case
      when off_road_from is not null and off_road_to is not null
        then (off_road_to - off_road_from) + 1
      else null
    end
  ) stored,

  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  deleted_at timestamptz,

  constraint incidents_off_road_order check (
    off_road_to is null or (off_road_from is not null and off_road_to >= off_road_from)
  ),
  constraint incidents_coords_pair check ((latitude is null) = (longitude is null)),
  constraint incidents_station_coords_pair check ((police_station_lat is null) = (police_station_lon is null))
);

create unique index if not exists incidents_org_ref_uidx
  on public.incidents (organisation_id, reference_code)
  where deleted_at is null;
create index if not exists incidents_org_occurred_idx
  on public.incidents (organisation_id, occurred_at desc)
  where deleted_at is null;
create index if not exists incidents_org_status_idx
  on public.incidents (organisation_id, status)
  where deleted_at is null;
create index if not exists incidents_org_vehicle_idx
  on public.incidents (organisation_id, vehicle_id)
  where deleted_at is null;
create index if not exists incidents_org_driver_idx
  on public.incidents (organisation_id, driver_id)
  where deleted_at is null;
create index if not exists incidents_open_police_deadline_idx
  on public.incidents (organisation_id, police_legal_deadline_at)
  where deleted_at is null and not police_reported;

comment on table public.incidents is
  'Operational accident/incident log (all tiers). Contains NO money fields and NO POPIA s26 injury details.';

-- 3b. public.incident_parties (other drivers/owners, passengers, witnesses — NO injury notes)
create table if not exists public.incident_parties (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  incident_id uuid not null references public.incidents (id) on delete cascade,
  party_kind text not null check (
    party_kind in ('other_driver', 'other_owner', 'passenger', 'witness', 'pedestrian')
  ),
  full_name text not null check (char_length(btrim(full_name)) > 0),
  id_number text,
  phone text,
  email text,
  address text,
  is_passenger boolean not null default false,
  owner_name text,
  owner_contact text,
  vehicle_reg text,
  vehicle_make text,
  vehicle_model text,
  vehicle_colour text,
  insurer_name text,
  policy_number text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists incident_parties_incident_idx
  on public.incident_parties (incident_id);
create index if not exists incident_parties_org_idx
  on public.incident_parties (organisation_id);

-- 3c. public.incident_injuries (POPIA s26 special personal information — ADMIN & OWNER SELECT ONLY)
create table if not exists public.incident_injuries (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  incident_id uuid not null references public.incidents (id) on delete cascade,
  party_id uuid references public.incident_parties (id) on delete set null,
  person_role text not null check (
    person_role in ('driver', 'own_passenger', 'other_driver', 'other_passenger', 'pedestrian', 'other')
  ),
  person_label text not null check (char_length(btrim(person_label)) > 0),
  injured boolean not null default true,
  fatal boolean not null default false,
  taken_to_hospital boolean not null default false,
  hospital_name text,
  short_note text check (short_note is null or char_length(short_note) <= 300),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists incident_injuries_incident_idx
  on public.incident_injuries (incident_id);
create index if not exists incident_injuries_org_idx
  on public.incident_injuries (organisation_id);

comment on table public.incident_injuries is
  'POPIA s26 special personal information (minimal injury notes). SELECT restricted to platform_owner and organisation_admin only.';

-- 3d. public.incident_photos (tagged photos in private bucket 'incident-photos')
create table if not exists public.incident_photos (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  incident_id uuid not null references public.incidents (id) on delete cascade,
  tag text not null check (
    tag in (
      'scene_wide',
      'scene_close',
      'own_damage',
      'other_vehicle',
      'other_plate_disc',
      'other_driver_licence',
      'own_reg_disc',
      'skid_marks',
      'road_signs_defects',
      'police_report_copy',
      'sketch_photo',
      'tow_pre_pickup',
      'damage_area',
      'other'
    )
  ),
  damage_area text check (
    damage_area is null
    or damage_area in ('front', 'rear', 'left', 'right', 'roof', 'glass', 'lights', 'wheels', 'interior')
  ),
  storage_path text not null check (char_length(btrim(storage_path)) > 0),
  mime_type text not null check (
    mime_type in ('image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf')
  ),
  file_size integer not null check (file_size > 0 and file_size <= 10485760),
  caption text,
  uploaded_by uuid not null references auth.users (id) on delete restrict,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists incident_photos_incident_idx
  on public.incident_photos (incident_id);
create index if not exists incident_photos_org_idx
  on public.incident_photos (organisation_id);

-- 3e. public.incident_financials (SEPARATE MONEY & CLAIM TABLE — Growth/Scale + Admin/Owner/Manager ONLY)
create table if not exists public.incident_financials (
  incident_id uuid primary key references public.incidents (id) on delete cascade,
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  insurer_name text,
  policy_number text,
  claim_number text,
  claim_lodged_at date,
  claim_outcome text check (
    claim_outcome is null
    or claim_outcome in ('pending', 'approved', 'rejected', 'settled', 'no_claim')
  ),
  excess_amount numeric(14, 2) check (excess_amount is null or excess_amount >= 0),
  excess_paid boolean not null default false,
  excess_paid_at date,
  claim_amount numeric(14, 2) check (claim_amount is null or claim_amount >= 0),
  settlement_amount numeric(14, 2) check (settlement_amount is null or settlement_amount >= 0),
  third_party_recovery_amount numeric(14, 2) check (third_party_recovery_amount is null or third_party_recovery_amount >= 0),
  assessor_name text,
  assessment_date date,
  repair_approved_at date,
  chosen_supplier_id uuid references public.suppliers (id) on delete set null,
  workshop_bill_id uuid references public.workshop_bills (id) on delete set null,
  currency text not null default 'ZAR' check (currency = 'ZAR'),
  notes text,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists incident_financials_org_idx
  on public.incident_financials (organisation_id);
create index if not exists incident_financials_workshop_bill_idx
  on public.incident_financials (workshop_bill_id)
  where workshop_bill_id is not null;

comment on table public.incident_financials is
  'Insurance claim, excess, settlement and workshop link (money fields). Growth/Scale only; admin, manager and platform_owner only.';

-- 3f. public.incident_quotes (SEPARATE REPAIR QUOTES TABLE — Growth/Scale + Admin/Owner/Manager ONLY)
create table if not exists public.incident_quotes (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  incident_id uuid not null references public.incidents (id) on delete cascade,
  supplier_id uuid references public.suppliers (id) on delete set null,
  workshop_name text not null check (char_length(btrim(workshop_name)) > 0),
  quote_reference text,
  amount_incl numeric(14, 2) not null check (amount_incl >= 0),
  currency text not null default 'ZAR' check (currency = 'ZAR'),
  quote_date date,
  is_chosen boolean not null default false,
  attachment_path text,
  notes text,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists incident_quotes_incident_idx
  on public.incident_quotes (incident_id);
create index if not exists incident_quotes_org_idx
  on public.incident_quotes (organisation_id);

-- 3g. public.incident_events (status & audit timeline — no money or injury notes)
create table if not exists public.incident_events (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  incident_id uuid not null references public.incidents (id) on delete cascade,
  event_type text not null check (
    event_type in (
      'created', 'submitted', 'police_updated', 'status_changed',
      'off_road_updated', 'claim_updated', 'locked', 'unlocked', 'note_added'
    )
  ),
  actor_id uuid references auth.users (id) on delete set null,
  from_status text,
  to_status text,
  note text,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists incident_events_incident_idx
  on public.incident_events (incident_id, created_at);
create index if not exists incident_events_org_idx
  on public.incident_events (organisation_id);

-- ---------------------------------------------------------------------------
-- 4. Triggers: Deadlines, Reference Code, Tier & Field Guards, updated_at
-- ---------------------------------------------------------------------------

create or replace function public.incidents_before_write()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_followup_statuses constant text[] := array[
    'claim_lodged', 'assessed', 'repair_approved', 'in_repair', 'closed'
  ];
  v_is_admin_or_mgr boolean;
  v_followup_ok boolean;
  v_year integer;
  v_seq integer;
begin
  -- Auto-generate reference code on insert when omitted/blank.
  if tg_op = 'INSERT' and (new.reference_code is null or char_length(btrim(new.reference_code)) = 0) then
    v_year := extract(year from (new.occurred_at at time zone 'Africa/Johannesburg'))::integer;
    perform pg_advisory_xact_lock(hashtext('incidents_ref:' || new.organisation_id::text || ':' || v_year::text));
    select coalesce(count(*), 0) + 1 into v_seq
    from public.incidents
    where organisation_id = new.organisation_id
      and extract(year from (occurred_at at time zone 'Africa/Johannesburg'))::integer = v_year;
    new.reference_code := format('INC-%s-%s', v_year, lpad(v_seq::text, 4, '0'));
  end if;

  -- Always compute legal and 24h nudge deadlines from authoritative fields.
  new.police_legal_deadline_at := public.incident_legal_police_deadline(
    new.occurred_at,
    coalesce(new.any_injury, false) or coalesce(new.any_fatality, false),
    coalesce(new.police_reported_at_scene, false)
  );
  new.police_nudge_deadline_at := new.occurred_at + interval '24 hours';

  -- Enforce Growth/Scale tier gate and role gate for follow-up statuses and off-road dates.
  -- Bypass only when running as service_role / postgres without an authenticated JWT.
  if auth.uid() is not null then
    v_is_admin_or_mgr := public.is_platform_owner()
      or public.has_org_role_names(new.organisation_id, array['organisation_admin', 'manager']);
    v_followup_ok := public.incidents_followup_allowed(new.organisation_id);

    if new.status = any (v_followup_statuses) then
      if not v_is_admin_or_mgr then
        raise exception 'Only an admin or manager can set follow-up status %', new.status;
      end if;
      if not v_followup_ok then
        raise exception 'Incident follow-up requires Growth or Scale plan';
      end if;
    end if;

    if (tg_op = 'INSERT' and (new.off_road_from is not null or new.off_road_to is not null))
       or (tg_op = 'UPDATE' and (new.off_road_from is distinct from old.off_road_from or new.off_road_to is distinct from old.off_road_to)) then
      if not v_is_admin_or_mgr then
        raise exception 'Only an admin or manager can update vehicle off-road dates';
      end if;
      if not v_followup_ok then
        raise exception 'Vehicle downtime tracking requires Growth or Scale plan';
      end if;
    end if;

    if tg_op = 'UPDATE' and new.locked_by_admin is distinct from old.locked_by_admin then
      if not v_is_admin_or_mgr then
        raise exception 'Only an admin or manager can lock or unlock an incident';
      end if;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists incidents_before_write_trg on public.incidents;
create trigger incidents_before_write_trg
  before insert or update on public.incidents
  for each row execute function public.incidents_before_write();

-- Ensure child rows cannot reference an incident in a different organisation.
create or replace function public.incident_child_org_match()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_parent_org uuid;
begin
  select organisation_id into v_parent_org
  from public.incidents
  where id = new.incident_id;
  if v_parent_org is null or v_parent_org <> new.organisation_id then
    raise exception 'Incident does not belong to organisation';
  end if;
  return new;
end;
$$;

drop trigger if exists incident_parties_org_match_trg on public.incident_parties;
create trigger incident_parties_org_match_trg
  before insert or update on public.incident_parties
  for each row execute function public.incident_child_org_match();

drop trigger if exists incident_injuries_org_match_trg on public.incident_injuries;
create trigger incident_injuries_org_match_trg
  before insert or update on public.incident_injuries
  for each row execute function public.incident_child_org_match();

drop trigger if exists incident_photos_org_match_trg on public.incident_photos;
create trigger incident_photos_org_match_trg
  before insert or update on public.incident_photos
  for each row execute function public.incident_child_org_match();

drop trigger if exists incident_financials_org_match_trg on public.incident_financials;
create trigger incident_financials_org_match_trg
  before insert or update on public.incident_financials
  for each row execute function public.incident_child_org_match();

drop trigger if exists incident_quotes_org_match_trg on public.incident_quotes;
create trigger incident_quotes_org_match_trg
  before insert or update on public.incident_quotes
  for each row execute function public.incident_child_org_match();

drop trigger if exists incident_events_org_match_trg on public.incident_events;
create trigger incident_events_org_match_trg
  before insert or update on public.incident_events
  for each row execute function public.incident_child_org_match();

-- Standard updated_at triggers (reusing public.set_updated_at from 00001)
drop trigger if exists incidents_set_updated_at on public.incidents;
create trigger incidents_set_updated_at
  before update on public.incidents
  for each row execute function public.set_updated_at();

drop trigger if exists incident_parties_set_updated_at on public.incident_parties;
create trigger incident_parties_set_updated_at
  before update on public.incident_parties
  for each row execute function public.set_updated_at();

drop trigger if exists incident_injuries_set_updated_at on public.incident_injuries;
create trigger incident_injuries_set_updated_at
  before update on public.incident_injuries
  for each row execute function public.set_updated_at();

drop trigger if exists incident_financials_set_updated_at on public.incident_financials;
create trigger incident_financials_set_updated_at
  before update on public.incident_financials
  for each row execute function public.set_updated_at();

drop trigger if exists incident_quotes_set_updated_at on public.incident_quotes;
create trigger incident_quotes_set_updated_at
  before update on public.incident_quotes
  for each row execute function public.set_updated_at();

-- Helper: true when the caller owns/reported this incident (as reporter or linked driver).
create or replace function public.is_own_incident(p_incident_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.incidents i
    where i.id = p_incident_id
      and i.deleted_at is null
      and (
        i.reported_by = auth.uid()
        or (i.driver_id is not null and i.driver_id = public.current_driver_id(i.organisation_id))
      )
  );
$$;

-- Helper: true when the caller owns this incident AND it is still editable by the driver.
create or replace function public.is_own_editable_incident(p_incident_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.incidents i
    where i.id = p_incident_id
      and i.deleted_at is null
      and not i.locked_by_admin
      and i.status in ('draft', 'reported', 'police_reported')
      and (
        i.reported_by = auth.uid()
        or (i.driver_id is not null and i.driver_id = public.current_driver_id(i.organisation_id))
      )
  );
$$;

revoke all on function public.is_own_incident(uuid) from public, anon;
revoke all on function public.is_own_editable_incident(uuid) from public, anon;
grant execute on function public.is_own_incident(uuid) to authenticated, service_role;
grant execute on function public.is_own_editable_incident(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Row-Level Security (RLS)
-- ---------------------------------------------------------------------------

alter table public.incidents enable row level security;
alter table public.incident_parties enable row level security;
alter table public.incident_injuries enable row level security;
alter table public.incident_photos enable row level security;
alter table public.incident_financials enable row level security;
alter table public.incident_quotes enable row level security;
alter table public.incident_events enable row level security;

-- 5a. public.incidents
drop policy if exists incidents_select on public.incidents;
create policy incidents_select on public.incidents
  for select to authenticated
  using (
    deleted_at is null
    and (
      public.is_platform_owner()
      or public.has_org_role_names(
        organisation_id,
        array['organisation_admin', 'manager', 'dispatcher', 'supervisor']
      )
      or (
        public.has_org_role_names(organisation_id, array['driver'])
        and (
          reported_by = (select auth.uid())
          or (driver_id is not null and driver_id = public.current_driver_id(organisation_id))
        )
      )
    )
  );

drop policy if exists incidents_insert on public.incidents;
create policy incidents_insert on public.incidents
  for insert to authenticated
  with check (
    public.is_platform_owner()
    or public.has_org_role_names(
      organisation_id,
      array['organisation_admin', 'manager', 'dispatcher']
    )
    or (
      public.has_org_role_names(organisation_id, array['driver'])
      and reported_by = (select auth.uid())
      and not locked_by_admin
      and status in ('draft', 'reported', 'police_reported')
      and (driver_id is null or driver_id = public.current_driver_id(organisation_id))
    )
  );

drop policy if exists incidents_update on public.incidents;
create policy incidents_update on public.incidents
  for update to authenticated
  using (
    deleted_at is null
    and (
      public.is_platform_owner()
      or public.has_org_role_names(
        organisation_id,
        array['organisation_admin', 'manager', 'dispatcher']
      )
      or (
        public.has_org_role_names(organisation_id, array['driver'])
        and not locked_by_admin
        and status in ('draft', 'reported', 'police_reported')
        and (
          reported_by = (select auth.uid())
          or (driver_id is not null and driver_id = public.current_driver_id(organisation_id))
        )
      )
    )
  )
  with check (
    public.is_platform_owner()
    or public.has_org_role_names(
      organisation_id,
      array['organisation_admin', 'manager', 'dispatcher']
    )
    or (
      public.has_org_role_names(organisation_id, array['driver'])
      and not locked_by_admin
      and status in ('draft', 'reported', 'police_reported')
      and (
        reported_by = (select auth.uid())
        or (driver_id is not null and driver_id = public.current_driver_id(organisation_id))
      )
    )
  );

drop policy if exists incidents_delete on public.incidents;
create policy incidents_delete on public.incidents
  for delete to authenticated
  using (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin'])
  );

-- 5b. public.incident_parties
drop policy if exists incident_parties_select on public.incident_parties;
create policy incident_parties_select on public.incident_parties
  for select to authenticated
  using (
    public.is_platform_owner()
    or public.has_org_role_names(
      organisation_id,
      array['organisation_admin', 'manager', 'dispatcher', 'supervisor']
    )
    or (
      public.has_org_role_names(organisation_id, array['driver'])
      and public.is_own_incident(incident_id)
    )
  );

drop policy if exists incident_parties_insert on public.incident_parties;
create policy incident_parties_insert on public.incident_parties
  for insert to authenticated
  with check (
    public.is_platform_owner()
    or public.has_org_role_names(
      organisation_id,
      array['organisation_admin', 'manager', 'dispatcher']
    )
    or (
      public.has_org_role_names(organisation_id, array['driver'])
      and public.is_own_editable_incident(incident_id)
    )
  );

drop policy if exists incident_parties_update on public.incident_parties;
create policy incident_parties_update on public.incident_parties
  for update to authenticated
  using (
    public.is_platform_owner()
    or public.has_org_role_names(
      organisation_id,
      array['organisation_admin', 'manager', 'dispatcher']
    )
    or (
      public.has_org_role_names(organisation_id, array['driver'])
      and public.is_own_editable_incident(incident_id)
    )
  )
  with check (
    public.is_platform_owner()
    or public.has_org_role_names(
      organisation_id,
      array['organisation_admin', 'manager', 'dispatcher']
    )
    or (
      public.has_org_role_names(organisation_id, array['driver'])
      and public.is_own_editable_incident(incident_id)
    )
  );

drop policy if exists incident_parties_delete on public.incident_parties;
create policy incident_parties_delete on public.incident_parties
  for delete to authenticated
  using (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin', 'manager'])
    or (
      public.has_org_role_names(organisation_id, array['driver'])
      and public.is_own_editable_incident(incident_id)
    )
  );

-- 5c. public.incident_injuries (POPIA s26: ADMIN & PLATFORM OWNER SELECT ONLY!)
drop policy if exists incident_injuries_select on public.incident_injuries;
create policy incident_injuries_select on public.incident_injuries
  for select to authenticated
  using (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin'])
  );

-- Drivers may INSERT minimal injury records only while logging their own unlocked
-- incident; they cannot SELECT injury details back. Managers, dispatchers and
-- supervisors have NO SELECT, INSERT, UPDATE or DELETE access.
drop policy if exists incident_injuries_insert on public.incident_injuries;
create policy incident_injuries_insert on public.incident_injuries
  for insert to authenticated
  with check (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin'])
    or (
      public.has_org_role_names(organisation_id, array['driver'])
      and public.is_own_editable_incident(incident_id)
    )
  );

drop policy if exists incident_injuries_update on public.incident_injuries;
create policy incident_injuries_update on public.incident_injuries
  for update to authenticated
  using (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin'])
  )
  with check (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin'])
  );

drop policy if exists incident_injuries_delete on public.incident_injuries;
create policy incident_injuries_delete on public.incident_injuries
  for delete to authenticated
  using (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin'])
  );

-- 5d. public.incident_photos
drop policy if exists incident_photos_select on public.incident_photos;
create policy incident_photos_select on public.incident_photos
  for select to authenticated
  using (
    public.is_platform_owner()
    or public.has_org_role_names(
      organisation_id,
      array['organisation_admin', 'manager', 'dispatcher', 'supervisor']
    )
    or (
      public.has_org_role_names(organisation_id, array['driver'])
      and public.is_own_incident(incident_id)
    )
  );

drop policy if exists incident_photos_insert on public.incident_photos;
create policy incident_photos_insert on public.incident_photos
  for insert to authenticated
  with check (
    uploaded_by = (select auth.uid())
    and (
      public.is_platform_owner()
      or public.has_org_role_names(
        organisation_id,
        array['organisation_admin', 'manager', 'dispatcher']
      )
      or (
        public.has_org_role_names(organisation_id, array['driver'])
        and public.is_own_editable_incident(incident_id)
      )
    )
  );

drop policy if exists incident_photos_delete on public.incident_photos;
create policy incident_photos_delete on public.incident_photos
  for delete to authenticated
  using (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin', 'manager'])
  );

-- 5e. public.incident_financials (Growth/Scale + Admin/Owner/Manager ONLY)
drop policy if exists incident_financials_select on public.incident_financials;
create policy incident_financials_select on public.incident_financials
  for select to authenticated
  using (
    public.incidents_followup_allowed(organisation_id)
    and (
      public.is_platform_owner()
      or public.has_org_role_names(organisation_id, array['organisation_admin', 'manager'])
    )
  );

drop policy if exists incident_financials_write on public.incident_financials;
create policy incident_financials_write on public.incident_financials
  for all to authenticated
  using (
    public.incidents_followup_allowed(organisation_id)
    and (
      public.is_platform_owner()
      or public.has_org_role_names(organisation_id, array['organisation_admin', 'manager'])
    )
  )
  with check (
    public.incidents_followup_allowed(organisation_id)
    and (
      public.is_platform_owner()
      or public.has_org_role_names(organisation_id, array['organisation_admin', 'manager'])
    )
  );

-- 5f. public.incident_quotes (Growth/Scale + Admin/Owner/Manager ONLY)
drop policy if exists incident_quotes_select on public.incident_quotes;
create policy incident_quotes_select on public.incident_quotes
  for select to authenticated
  using (
    public.incidents_followup_allowed(organisation_id)
    and (
      public.is_platform_owner()
      or public.has_org_role_names(organisation_id, array['organisation_admin', 'manager'])
    )
  );

drop policy if exists incident_quotes_write on public.incident_quotes;
create policy incident_quotes_write on public.incident_quotes
  for all to authenticated
  using (
    public.incidents_followup_allowed(organisation_id)
    and (
      public.is_platform_owner()
      or public.has_org_role_names(organisation_id, array['organisation_admin', 'manager'])
    )
  )
  with check (
    public.incidents_followup_allowed(organisation_id)
    and (
      public.is_platform_owner()
      or public.has_org_role_names(organisation_id, array['organisation_admin', 'manager'])
    )
  );

-- 5g. public.incident_events
drop policy if exists incident_events_select on public.incident_events;
create policy incident_events_select on public.incident_events
  for select to authenticated
  using (
    public.is_platform_owner()
    or public.has_org_role_names(
      organisation_id,
      array['organisation_admin', 'manager', 'dispatcher', 'supervisor']
    )
    or (
      public.has_org_role_names(organisation_id, array['driver'])
      and public.is_own_incident(incident_id)
    )
  );

drop policy if exists incident_events_insert on public.incident_events;
create policy incident_events_insert on public.incident_events
  for insert to authenticated
  with check (
    actor_id = (select auth.uid())
    and (
      public.is_platform_owner()
      or public.has_org_role_names(
        organisation_id,
        array['organisation_admin', 'manager', 'dispatcher']
      )
      or (
        public.has_org_role_names(organisation_id, array['driver'])
        and public.is_own_incident(incident_id)
      )
    )
  );

-- Table grants
revoke all on public.incidents, public.incident_parties, public.incident_injuries,
  public.incident_photos, public.incident_financials, public.incident_quotes,
  public.incident_events from anon;

grant select, insert, update, delete on public.incidents, public.incident_parties,
  public.incident_injuries, public.incident_financials, public.incident_quotes
  to authenticated;
grant select, insert, delete on public.incident_photos to authenticated;
grant select, insert on public.incident_events to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Private Storage Buckets & Policies (reusing 00107 fuel-slips pattern)
-- ---------------------------------------------------------------------------

-- 6a. Scene & damage photos bucket (driver + ops + admin)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'incident-photos',
  'incident-photos',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Path: <organisation_id>/<uploader_uid>/<file>. Never raises on bad input.
create or replace function public.incident_photo_path_allowed(p_name text, p_write boolean)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_parts text[];
  v_org uuid;
begin
  if auth.uid() is null or p_name is null then
    return false;
  end if;
  v_parts := string_to_array(p_name, '/');
  if array_length(v_parts, 1) <> 3
     or v_parts[3] !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$'
     or v_parts[1] !~ '^[0-9a-fA-F-]{36}$' then
    return false;
  end if;
  v_org := v_parts[1]::uuid;

  -- Uploader writes/reads under their own uid inside their active org.
  if v_parts[2] = auth.uid()::text and public.is_org_member(v_org) then
    return true;
  end if;
  -- Office roles (admin, manager, dispatcher, supervisor) read all org scene photos.
  if not p_write and (
    public.is_platform_owner()
    or public.has_org_role_names(
      v_org,
      array['organisation_admin', 'manager', 'dispatcher', 'supervisor']
    )
  ) then
    return true;
  end if;
  return false;
end;
$$;

revoke all on function public.incident_photo_path_allowed(text, boolean) from public, anon;
grant execute on function public.incident_photo_path_allowed(text, boolean) to authenticated;

drop policy if exists incident_photos_storage_select on storage.objects;
create policy incident_photos_storage_select on storage.objects
  for select to authenticated
  using (bucket_id = 'incident-photos' and public.incident_photo_path_allowed(name, false));

drop policy if exists incident_photos_storage_insert on storage.objects;
create policy incident_photos_storage_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'incident-photos' and public.incident_photo_path_allowed(name, true));

drop policy if exists incident_photos_storage_update on storage.objects;
create policy incident_photos_storage_update on storage.objects
  for update to authenticated
  using (bucket_id = 'incident-photos' and false);

drop policy if exists incident_photos_storage_delete on storage.objects;
create policy incident_photos_storage_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'incident-photos' and false);

-- 6b. Repair quote attachments bucket (Growth/Scale + Admin/Owner/Manager ONLY)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'incident-quotes',
  'incident-quotes',
  false,
  10485760,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.incident_quote_path_allowed(p_name text, p_write boolean)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_parts text[];
  v_org uuid;
begin
  if auth.uid() is null or p_name is null then
    return false;
  end if;
  v_parts := string_to_array(p_name, '/');
  if array_length(v_parts, 1) <> 3
     or v_parts[3] !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$'
     or v_parts[1] !~ '^[0-9a-fA-F-]{36}$' then
    return false;
  end if;
  v_org := v_parts[1]::uuid;

  if not public.incidents_followup_allowed(v_org) then
    return false;
  end if;
  if not (
    public.is_platform_owner()
    or public.has_org_role_names(v_org, array['organisation_admin', 'manager'])
  ) then
    return false;
  end if;
  if p_write and v_parts[2] <> auth.uid()::text then
    return false;
  end if;
  return true;
end;
$$;

revoke all on function public.incident_quote_path_allowed(text, boolean) from public, anon;
grant execute on function public.incident_quote_path_allowed(text, boolean) to authenticated;

drop policy if exists incident_quotes_storage_select on storage.objects;
create policy incident_quotes_storage_select on storage.objects
  for select to authenticated
  using (bucket_id = 'incident-quotes' and public.incident_quote_path_allowed(name, false));

drop policy if exists incident_quotes_storage_insert on storage.objects;
create policy incident_quotes_storage_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'incident-quotes' and public.incident_quote_path_allowed(name, true));

drop policy if exists incident_quotes_storage_update on storage.objects;
create policy incident_quotes_storage_update on storage.objects
  for update to authenticated
  using (bucket_id = 'incident-quotes' and false);

drop policy if exists incident_quotes_storage_delete on storage.objects;
create policy incident_quotes_storage_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'incident-quotes' and false);

commit;
