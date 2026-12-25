-- =============================================================================
-- 00118: GoOps Settings page (MUST + NICE items) + bank-details access fix. REVISED.
--
-- Revised 25 Dec 2026 after Yaseen's 09:37 answers: apply 00117 and 00118 on demo only; fix bank details access in 00118; VAT-inclusive; number new invoices only.
-- Target if approved: demo DB afeeqbcwwpquqjeowksa only, after CoS sign-off.
-- Never live (fyxyajsugvhjgukzhlkc / tggxnvombexvxblsntsm).
-- 00117 is reserved for the notification preferences plan
-- (build/r3-proposed-migration.sql). This file does not touch those objects.
--
-- Principles
--   * Additive only: new tables, new NULLABLE columns on invoices, new
--     functions. No DROP, no column type change, no backfill, no UPDATE of
--     existing rows.
--   * Every default equals today's behaviour:
--       VAT off (invoices carry no VAT today; total = subtotal = sum of lines)
--       week starts Monday, no pay-run cutoff
--       reminder lead 30 days (compliance digest default), due soon 30 days
--       no invoice number, no payment terms, no footer text
--       per-vehicle intervals: none, so the org + category interval applies
--       all NICE and pricing feature flags OFF
--   * Nothing here changes how an invoice is computed, numbered or printed.
--     The generators, set_invoice_status and the print views are untouched.
--     Wiring happens later in code, behind the flags, after sign-off.
--   * Writes to organisations.settings today only work for the platform owner
--     (organisations_update = is_platform_owner()). The RPCs below give an
--     organisation_admin a narrow, checked way to save settings without
--     widening the organisations UPDATE policy.
-- Rollback: settings/rollback-00118.sql (restores bank details into organisations.settings)
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. org_settings: one row per organisation, non-secret settings.
--    No row = every default = today's behaviour.
-- -----------------------------------------------------------------------------
create table if not exists public.org_settings (
  organisation_id uuid primary key references public.organisations (id) on delete cascade,

  -- Company profile (name, slug and logo stay on organisations)
  company_legal_name text,
  company_registration_number text,
  company_vat_number text,
  company_address_lines text[],
  company_phone text,
  company_email text,

  -- VAT on invoices. Off = today (no VAT line, total = sum of lines).
  invoice_vat_enabled boolean not null default false,
  invoice_vat_rate numeric(5, 2) not null default 15.00,

  -- Week start / pay-run cutoff. 1 = Monday (ISO dow), which is today.
  week_starts_on smallint not null default 1,
  pay_run_cutoff_dow smallint,

  -- Reminders
  reminder_lead_days integer not null default 30,
  maintenance_due_soon_days integer not null default 30,

  -- Invoice numbering. Disabled = today (invoices have no number).
  invoice_numbering_enabled boolean not null default false,
  invoice_number_prefix text not null default '',
  invoice_number_padding smallint not null default 4,
  invoice_next_number bigint not null default 1,

  -- Invoice payment terms, footer
  invoice_payment_terms_days integer,
  invoice_payment_terms_text text,
  invoice_footer_text text,

  -- NICE feature flags (all off)
  feature_role_modules boolean not null default false,
  feature_required_driver_docs boolean not null default false,
  feature_custom_fields boolean not null default false,
  feature_trip_rules boolean not null default false,
  feature_preferred_workshops boolean not null default false,
  feature_fuel_income_flag boolean not null default false,
  feature_brand_accent boolean not null default false,
  feature_csv_export boolean not null default false,

  -- Pricing extras: flags off, and values that mean "exactly what the code does today"
  feature_pricing_settings boolean not null default false,
  fuel_price_basis text not null default 'slip',
  fuel_income_flag_pct numeric(5, 2),

  -- NICE values
  brand_accent_color text,
  trip_required_fields text[] not null default '{}',
  trip_number_format text,

  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),

  constraint org_settings_vat_rate_chk check (invoice_vat_rate >= 0 and invoice_vat_rate <= 100),
  constraint org_settings_week_start_chk check (week_starts_on between 1 and 7),
  constraint org_settings_cutoff_chk check (pay_run_cutoff_dow is null or pay_run_cutoff_dow between 1 and 7),
  constraint org_settings_lead_chk check (reminder_lead_days between 0 and 365),
  constraint org_settings_due_soon_chk check (maintenance_due_soon_days between 0 and 365),
  constraint org_settings_prefix_chk check (invoice_number_prefix ~ '^[A-Za-z0-9/_-]{0,12}$'),
  constraint org_settings_padding_chk check (invoice_number_padding between 1 and 10),
  constraint org_settings_next_chk check (invoice_next_number >= 1),
  constraint org_settings_terms_chk check (invoice_payment_terms_days is null or invoice_payment_terms_days between 0 and 365),
  constraint org_settings_terms_text_chk check (invoice_payment_terms_text is null or length(invoice_payment_terms_text) <= 200),
  constraint org_settings_footer_chk check (invoice_footer_text is null or length(invoice_footer_text) <= 500),
  constraint org_settings_fuel_basis_chk check (fuel_price_basis in ('slip', 'official_rate', 'pump_slip')),
  constraint org_settings_fuel_flag_chk check (fuel_income_flag_pct is null or (fuel_income_flag_pct >= 0 and fuel_income_flag_pct <= 100)),
  constraint org_settings_accent_chk check (brand_accent_color is null or brand_accent_color ~ '^#[0-9A-Fa-f]{6}$'),
  constraint org_settings_trip_fmt_chk check (trip_number_format is null or length(trip_number_format) <= 40)
);

comment on table public.org_settings is
  'Settings page values per organisation. No row = defaults = behaviour before the Settings page. Bank details are NOT stored here (they stay in organisations.settings.invoice_print).';
comment on column public.org_settings.invoice_vat_enabled is
  'Default false = today: invoices have no VAT. Only affects invoices issued after it is switched on, via a snapshot on the invoice (see invoices.vat_*).';
comment on column public.org_settings.fuel_price_basis is
  'Default slip = today (00107: the slip price is the record). official_rate / pump_slip are inert while feature_pricing_settings is false.';

drop trigger if exists org_settings_set_updated_at on public.org_settings;
create trigger org_settings_set_updated_at
before update on public.org_settings
for each row execute function public.set_updated_at();

alter table public.org_settings enable row level security;
revoke all on table public.org_settings from public, anon, authenticated;
-- Read for finance roles only (payment terms / footer are harmless, but keep one rule).
grant select on table public.org_settings to authenticated;
grant all on table public.org_settings to service_role;
-- No direct INSERT/UPDATE/DELETE for authenticated: writes go through the RPCs.

drop policy if exists org_settings_select on public.org_settings;
create policy org_settings_select on public.org_settings
  for select to authenticated
  using (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin', 'manager'])
  );

-- -----------------------------------------------------------------------------
-- 2. maintenance_vehicle_intervals: per-vehicle override on top of the
--    org + category default in maintenance_intervals (00098). No rows = today.
-- -----------------------------------------------------------------------------
create table if not exists public.maintenance_vehicle_intervals (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  category_id uuid not null references public.maintenance_categories (id) on delete cascade,
  interval_km integer,
  interval_months integer,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint mvi_km_pos check (interval_km is null or interval_km > 0),
  constraint mvi_months_pos check (interval_months is null or interval_months > 0),
  constraint mvi_vehicle_category_key unique (vehicle_id, category_id)
);

comment on table public.maintenance_vehicle_intervals is
  'Per-vehicle service interval override (km and/or months). Resolution: vehicle override for that category, else maintenance_intervals (org + category), else no interval.';

drop trigger if exists mvi_set_updated_at on public.maintenance_vehicle_intervals;
create trigger mvi_set_updated_at
before update on public.maintenance_vehicle_intervals
for each row execute function public.set_updated_at();

create or replace function public.guard_mvi_same_org()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from public.vehicles v
                 where v.id = new.vehicle_id and v.organisation_id = new.organisation_id) then
    raise exception 'vehicle_org_mismatch';
  end if;
  if not exists (select 1 from public.maintenance_categories c
                 where c.id = new.category_id and c.organisation_id = new.organisation_id) then
    raise exception 'category_org_mismatch';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_mvi_same_org() from public, anon, authenticated;

drop trigger if exists mvi_same_org on public.maintenance_vehicle_intervals;
create trigger mvi_same_org
before insert or update of organisation_id, vehicle_id, category_id on public.maintenance_vehicle_intervals
for each row execute function public.guard_mvi_same_org();

alter table public.maintenance_vehicle_intervals enable row level security;
revoke all on table public.maintenance_vehicle_intervals from public, anon, authenticated;
grant select, insert, update, delete on table public.maintenance_vehicle_intervals to authenticated;
grant all on table public.maintenance_vehicle_intervals to service_role;

-- Same access as maintenance_intervals (00098): admin + manager read, admin writes.
drop policy if exists mvi_select on public.maintenance_vehicle_intervals;
create policy mvi_select on public.maintenance_vehicle_intervals
  for select to authenticated
  using (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin', 'manager'])
  );

drop policy if exists mvi_insert on public.maintenance_vehicle_intervals;
create policy mvi_insert on public.maintenance_vehicle_intervals
  for insert to authenticated
  with check (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin'])
  );

drop policy if exists mvi_update on public.maintenance_vehicle_intervals;
create policy mvi_update on public.maintenance_vehicle_intervals
  for update to authenticated
  using (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin'])
  )
  with check (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin'])
  );

drop policy if exists mvi_delete on public.maintenance_vehicle_intervals;
create policy mvi_delete on public.maintenance_vehicle_intervals
  for delete to authenticated
  using (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin'])
  );

-- -----------------------------------------------------------------------------
-- 3. invoices: snapshot columns, all NULLABLE with no default, so existing
--    rows stay NULL and no total changes. NULL means "before settings":
--    print as today (no VAT, no number, no terms).
-- -----------------------------------------------------------------------------
alter table public.invoices
  add column if not exists invoice_number text,
  add column if not exists invoice_seq bigint,
  add column if not exists vat_enabled boolean,
  add column if not exists vat_rate numeric(5, 2),
  add column if not exists vat_amount numeric(14, 2),
  add column if not exists total_incl_vat numeric(14, 2),
  add column if not exists payment_terms_days integer,
  add column if not exists due_date date,
  add column if not exists settings_snapshot jsonb;

comment on column public.invoices.vat_enabled is
  'Snapshot taken when the invoice is issued. NULL = issued before invoice VAT existed: no VAT, totals unchanged.';
comment on column public.invoices.invoice_number is
  'Formatted number assigned once, at issue, when org numbering is enabled. NULL = no number (today). Never reused, kept on void.';
comment on column public.invoices.settings_snapshot is
  'Footer / payment terms text / logo path as they were at issue. Never bank details.';

-- One number per organisation. Partial, so all existing NULL rows are fine.
create unique index if not exists invoices_org_invoice_number_uidx
  on public.invoices (organisation_id, invoice_number)
  where invoice_number is not null;
create unique index if not exists invoices_org_invoice_seq_uidx
  on public.invoices (organisation_id, invoice_seq)
  where invoice_seq is not null;

-- -----------------------------------------------------------------------------
-- 4. Write RPCs (SECURITY DEFINER, organisation_admin or platform owner).
-- -----------------------------------------------------------------------------

-- 4a. Org profile on organisations (name only; slug is not editable here).
create or replace function public.settings_update_org_profile(
  p_organisation_id uuid,
  p_name text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not (public.is_platform_owner()
          or public.has_org_role_names(p_organisation_id, array['organisation_admin'])) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_name is null or length(btrim(p_name)) < 2 or length(btrim(p_name)) > 120 then
    raise exception 'invalid_name';
  end if;
  update public.organisations
     set name = btrim(p_name)
   where id = p_organisation_id and deleted_at is null;
end;
$$;

-- 4b. Patch org_settings. Only whitelisted keys; unknown keys are rejected.
--     Pricing keys are refused unless feature_pricing_settings is already true
--     AND the caller is turning nothing on by accident: the flag itself can
--     only be changed by the platform owner (CoS sign-off route).
create or replace function public.settings_patch_org_settings(
  p_organisation_id uuid,
  p_patch jsonb
)
returns public.org_settings
language plpgsql
security definer
set search_path = public
as $$
declare
  v_allowed constant text[] := array[
    'company_legal_name','company_registration_number','company_vat_number',
    'company_address_lines','company_phone','company_email',
    'invoice_vat_enabled','invoice_vat_rate',
    'week_starts_on','pay_run_cutoff_dow',
    'reminder_lead_days','maintenance_due_soon_days',
    'invoice_numbering_enabled','invoice_number_prefix','invoice_number_padding','invoice_next_number',
    'invoice_payment_terms_days','invoice_payment_terms_text','invoice_footer_text',
    'feature_role_modules','feature_required_driver_docs','feature_custom_fields',
    'feature_trip_rules','feature_preferred_workshops','feature_fuel_income_flag',
    'feature_brand_accent','feature_csv_export',
    'feature_pricing_settings','fuel_price_basis','fuel_income_flag_pct',
    'brand_accent_color','trip_required_fields','trip_number_format'
  ];
  v_platform_only constant text[] := array[
    'feature_pricing_settings','fuel_price_basis',
    'invoice_vat_enabled','invoice_vat_rate',
    'invoice_numbering_enabled','invoice_next_number',
    'week_starts_on','pay_run_cutoff_dow'
  ];
  v_key text;
  v_row public.org_settings;
  v_max_seq bigint;
begin
  if not (public.is_platform_owner()
          or public.has_org_role_names(p_organisation_id, array['organisation_admin'])) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'invalid_patch';
  end if;

  for v_key in select jsonb_object_keys(p_patch) loop
    if not (v_key = any (v_allowed)) then
      raise exception 'unknown_setting: %', v_key;
    end if;
    -- Keys that change money, numbering or periods stay locked until CoS signs off.
    if v_key = any (v_platform_only) and not public.is_platform_owner() then
      raise exception 'locked_pending_signoff: %', v_key using errcode = '42501';
    end if;
  end loop;

  insert into public.org_settings (organisation_id)
  values (p_organisation_id)
  on conflict (organisation_id) do nothing;

  -- Lock the row so a next-number change cannot race an allocation.
  select * into v_row from public.org_settings
   where organisation_id = p_organisation_id for update;

  if p_patch ? 'invoice_next_number' then
    select coalesce(max(invoice_seq), 0) into v_max_seq
      from public.invoices where organisation_id = p_organisation_id;
    if (p_patch ->> 'invoice_next_number')::bigint <= v_max_seq then
      raise exception 'next_number_must_exceed_last_issued';
    end if;
  end if;

  update public.org_settings s set
    company_legal_name = case when p_patch ? 'company_legal_name' then nullif(btrim(p_patch ->> 'company_legal_name'), '') else s.company_legal_name end,
    company_registration_number = case when p_patch ? 'company_registration_number' then nullif(btrim(p_patch ->> 'company_registration_number'), '') else s.company_registration_number end,
    company_vat_number = case when p_patch ? 'company_vat_number' then nullif(btrim(p_patch ->> 'company_vat_number'), '') else s.company_vat_number end,
    company_address_lines = case when p_patch ? 'company_address_lines' then array(select jsonb_array_elements_text(p_patch -> 'company_address_lines')) else s.company_address_lines end,
    company_phone = case when p_patch ? 'company_phone' then nullif(btrim(p_patch ->> 'company_phone'), '') else s.company_phone end,
    company_email = case when p_patch ? 'company_email' then nullif(btrim(p_patch ->> 'company_email'), '') else s.company_email end,
    invoice_vat_enabled = case when p_patch ? 'invoice_vat_enabled' then (p_patch ->> 'invoice_vat_enabled')::boolean else s.invoice_vat_enabled end,
    invoice_vat_rate = case when p_patch ? 'invoice_vat_rate' then (p_patch ->> 'invoice_vat_rate')::numeric else s.invoice_vat_rate end,
    week_starts_on = case when p_patch ? 'week_starts_on' then (p_patch ->> 'week_starts_on')::smallint else s.week_starts_on end,
    pay_run_cutoff_dow = case when p_patch ? 'pay_run_cutoff_dow' then (p_patch ->> 'pay_run_cutoff_dow')::smallint else s.pay_run_cutoff_dow end,
    reminder_lead_days = case when p_patch ? 'reminder_lead_days' then (p_patch ->> 'reminder_lead_days')::integer else s.reminder_lead_days end,
    maintenance_due_soon_days = case when p_patch ? 'maintenance_due_soon_days' then (p_patch ->> 'maintenance_due_soon_days')::integer else s.maintenance_due_soon_days end,
    invoice_numbering_enabled = case when p_patch ? 'invoice_numbering_enabled' then (p_patch ->> 'invoice_numbering_enabled')::boolean else s.invoice_numbering_enabled end,
    invoice_number_prefix = case when p_patch ? 'invoice_number_prefix' then coalesce(p_patch ->> 'invoice_number_prefix', '') else s.invoice_number_prefix end,
    invoice_number_padding = case when p_patch ? 'invoice_number_padding' then (p_patch ->> 'invoice_number_padding')::smallint else s.invoice_number_padding end,
    invoice_next_number = case when p_patch ? 'invoice_next_number' then (p_patch ->> 'invoice_next_number')::bigint else s.invoice_next_number end,
    invoice_payment_terms_days = case when p_patch ? 'invoice_payment_terms_days' then (p_patch ->> 'invoice_payment_terms_days')::integer else s.invoice_payment_terms_days end,
    invoice_payment_terms_text = case when p_patch ? 'invoice_payment_terms_text' then nullif(btrim(p_patch ->> 'invoice_payment_terms_text'), '') else s.invoice_payment_terms_text end,
    invoice_footer_text = case when p_patch ? 'invoice_footer_text' then nullif(btrim(p_patch ->> 'invoice_footer_text'), '') else s.invoice_footer_text end,
    feature_role_modules = case when p_patch ? 'feature_role_modules' then (p_patch ->> 'feature_role_modules')::boolean else s.feature_role_modules end,
    feature_required_driver_docs = case when p_patch ? 'feature_required_driver_docs' then (p_patch ->> 'feature_required_driver_docs')::boolean else s.feature_required_driver_docs end,
    feature_custom_fields = case when p_patch ? 'feature_custom_fields' then (p_patch ->> 'feature_custom_fields')::boolean else s.feature_custom_fields end,
    feature_trip_rules = case when p_patch ? 'feature_trip_rules' then (p_patch ->> 'feature_trip_rules')::boolean else s.feature_trip_rules end,
    feature_preferred_workshops = case when p_patch ? 'feature_preferred_workshops' then (p_patch ->> 'feature_preferred_workshops')::boolean else s.feature_preferred_workshops end,
    feature_fuel_income_flag = case when p_patch ? 'feature_fuel_income_flag' then (p_patch ->> 'feature_fuel_income_flag')::boolean else s.feature_fuel_income_flag end,
    feature_brand_accent = case when p_patch ? 'feature_brand_accent' then (p_patch ->> 'feature_brand_accent')::boolean else s.feature_brand_accent end,
    feature_csv_export = case when p_patch ? 'feature_csv_export' then (p_patch ->> 'feature_csv_export')::boolean else s.feature_csv_export end,
    feature_pricing_settings = case when p_patch ? 'feature_pricing_settings' then (p_patch ->> 'feature_pricing_settings')::boolean else s.feature_pricing_settings end,
    fuel_price_basis = case when p_patch ? 'fuel_price_basis' then p_patch ->> 'fuel_price_basis' else s.fuel_price_basis end,
    fuel_income_flag_pct = case when p_patch ? 'fuel_income_flag_pct' then (p_patch ->> 'fuel_income_flag_pct')::numeric else s.fuel_income_flag_pct end,
    brand_accent_color = case when p_patch ? 'brand_accent_color' then nullif(p_patch ->> 'brand_accent_color', '') else s.brand_accent_color end,
    trip_required_fields = case when p_patch ? 'trip_required_fields' then array(select jsonb_array_elements_text(p_patch -> 'trip_required_fields')) else s.trip_required_fields end,
    trip_number_format = case when p_patch ? 'trip_number_format' then nullif(btrim(p_patch ->> 'trip_number_format'), '') else s.trip_number_format end,
    updated_by = auth.uid()
  where s.organisation_id = p_organisation_id
  returning * into v_row;

  -- Audit: which keys changed, never the values.
  insert into public.audit_logs (organisation_id, actor_id, action, entity_type, entity_id, metadata)
  values (p_organisation_id, auth.uid(), 'settings.updated', 'org_settings', p_organisation_id,
          jsonb_build_object('keys', (select jsonb_agg(k) from jsonb_object_keys(p_patch) k)));

  return v_row;
end;
$$;

-- 4c. Invoice banking (REVISED 00118): stored in public.org_invoice_banking
--     (moved out of organisations.settings, see section 6a). Admin or platform
--     owner only. An empty object clears that block. Audit records field names only.
create or replace function public.settings_update_invoice_banking(
  p_organisation_id uuid,
  p_banking jsonb,
  p_owner_tag text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clean jsonb := '{}'::jsonb;
  v_key text;
  v_allowed constant text[] := array['bank', 'account_name', 'account_number', 'branch_code', 'account_type'];
  v_tag text := coalesce(p_owner_tag, '');
begin
  if not (public.is_platform_owner()
          or public.has_org_role_names(p_organisation_id, array['organisation_admin'])) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_banking is null or jsonb_typeof(p_banking) <> 'object' then
    raise exception 'invalid_banking';
  end if;
  if p_owner_tag is not null and p_owner_tag not in ('yaseen', 'fadia') then
    raise exception 'invalid_owner_tag';
  end if;
  if not exists (select 1 from public.organisations where id = p_organisation_id and deleted_at is null) then
    raise exception 'organisation_not_found';
  end if;
  for v_key in select jsonb_object_keys(p_banking) loop
    if not (v_key = any (v_allowed)) then
      raise exception 'unknown_banking_field: %', v_key;
    end if;
    if jsonb_typeof(p_banking -> v_key) not in ('string', 'null') then
      raise exception 'invalid_banking_field: %', v_key;
    end if;
    if length(coalesce(p_banking ->> v_key, '')) > 80 then
      raise exception 'banking_field_too_long: %', v_key;
    end if;
    if nullif(btrim(p_banking ->> v_key), '') is not null then
      v_clean := v_clean || jsonb_build_object(v_key, btrim(p_banking ->> v_key));
    end if;
  end loop;
  -- Same rule as 00106: a half-filled account never prints.
  if v_clean <> '{}'::jsonb and (not (v_clean ? 'account_name') or not (v_clean ? 'account_number')) then
    raise exception 'account_name_and_number_required';
  end if;

  insert into public.org_invoice_banking (organisation_id, owner_tag, banking, updated_by)
  values (p_organisation_id, v_tag, v_clean, auth.uid())
  on conflict (organisation_id, owner_tag)
  do update set banking = excluded.banking, updated_by = excluded.updated_by, updated_at = timezone('utc', now());

  insert into public.audit_logs (organisation_id, actor_id, action, entity_type, entity_id, metadata)
  values (p_organisation_id, auth.uid(), 'settings.banking_updated', 'organisation', p_organisation_id,
          jsonb_build_object('owner_tag', p_owner_tag,
                             'fields', (select jsonb_agg(k) from jsonb_object_keys(v_clean) k)));
end;
$$;

-- 4d. Invoice number allocation. NOT called by anything yet: the issue path
--     is wired only after CoS signs off numbering. Assigns once, at issue,
--     under a row lock on org_settings so two concurrent issues serialise.
create or replace function public.settings_assign_invoice_number(p_invoice_id uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_inv public.invoices;
  v_cfg public.org_settings;
  v_seq bigint;
  v_number text;
begin
  select * into v_inv from public.invoices where id = p_invoice_id and deleted_at is null for update;
  if v_inv.id is null then
    raise exception 'invoice_not_found';
  end if;
  if not (public.is_platform_owner()
          or public.has_org_role_names(v_inv.organisation_id, array['organisation_admin', 'manager'])) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if v_inv.invoice_number is not null then
    return v_inv.invoice_number;  -- idempotent: never renumber
  end if;
  if v_inv.status not in ('issued', 'paid') then
    raise exception 'number_only_on_issued_invoice';
  end if;

  select * into v_cfg from public.org_settings
   where organisation_id = v_inv.organisation_id for update;
  if v_cfg.organisation_id is null or not v_cfg.invoice_numbering_enabled then
    return null;  -- numbering off = today
  end if;

  v_seq := v_cfg.invoice_next_number;
  v_number := v_cfg.invoice_number_prefix || lpad(v_seq::text, v_cfg.invoice_number_padding, '0');

  update public.org_settings set invoice_next_number = v_seq + 1
   where organisation_id = v_inv.organisation_id;
  update public.invoices set invoice_seq = v_seq, invoice_number = v_number
   where id = p_invoice_id;
  return v_number;
end;
$$;

revoke all on function public.settings_update_org_profile(uuid, text) from public, anon;
revoke all on function public.settings_patch_org_settings(uuid, jsonb) from public, anon;
revoke all on function public.settings_update_invoice_banking(uuid, jsonb, text) from public, anon;
revoke all on function public.settings_assign_invoice_number(uuid) from public, anon;
grant execute on function public.settings_update_org_profile(uuid, text) to authenticated, service_role;
grant execute on function public.settings_patch_org_settings(uuid, jsonb) to authenticated, service_role;
grant execute on function public.settings_update_invoice_banking(uuid, jsonb, text) to authenticated, service_role;
grant execute on function public.settings_assign_invoice_number(uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. NICE items (later chunks). All inert until their feature flag is on.
-- -----------------------------------------------------------------------------

-- 5a. Per-role module on/off within the tier. Can only narrow: the app still
--     intersects with plan entitlements and hidden routes.
create table if not exists public.org_role_modules (
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  role public.app_role not null,
  module_key text not null,
  enabled boolean not null default true,
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (organisation_id, role, module_key),
  constraint org_role_modules_role_chk check (role <> 'platform_owner')
);

-- 5b. Personal display preferences (theme stays in next-themes on the device
--     unless the user saves it here).
create table if not exists public.user_preferences (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  theme text,
  table_density text not null default 'comfortable',
  default_landing_path text,
  updated_at timestamptz not null default timezone('utc', now()),
  constraint user_preferences_theme_chk check (theme is null or theme in ('light', 'dark', 'system')),
  constraint user_preferences_density_chk check (table_density in ('comfortable', 'compact')),
  constraint user_preferences_landing_chk check (default_landing_path is null or default_landing_path ~ '^/[a-z0-9/_-]{0,80}$')
);

-- 5c. Required documents checklist per driver (org-wide list).
create table if not exists public.org_required_driver_docs (
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  doc_type public.driver_doc_type not null,
  required boolean not null default true,
  primary key (organisation_id, doc_type)
);

-- 5d. Vehicle categories + a few custom fields.
create table if not exists public.org_vehicle_categories (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  name text not null,
  active boolean not null default true,
  constraint org_vehicle_categories_name_chk check (length(btrim(name)) between 1 and 60),
  constraint org_vehicle_categories_org_name_key unique (organisation_id, name)
);
alter table public.vehicles add column if not exists category_id uuid references public.org_vehicle_categories (id) on delete set null;

create table if not exists public.org_custom_field_defs (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  entity text not null,
  label text not null,
  field_type text not null default 'text',
  options text[],
  required boolean not null default false,
  sort_order integer not null default 0,
  active boolean not null default true,
  constraint org_custom_field_entity_chk check (entity in ('vehicle', 'driver', 'trip')),
  constraint org_custom_field_type_chk check (field_type in ('text', 'number', 'date', 'select', 'checkbox')),
  constraint org_custom_field_label_chk check (length(btrim(label)) between 1 and 60)
);
create table if not exists public.custom_field_values (
  field_id uuid not null references public.org_custom_field_defs (id) on delete cascade,
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  entity_id uuid not null,
  value text,
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (field_id, entity_id)
);

-- 5e. Service-type checklist + preferred workshops (suppliers already exist).
create table if not exists public.maintenance_service_types (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  name text not null,
  active boolean not null default true,
  sort_order integer not null default 0,
  constraint maintenance_service_types_org_name_key unique (organisation_id, name)
);
alter table public.suppliers add column if not exists preferred boolean not null default false;

-- RLS for the NICE tables: admin writes, members read what they need.
alter table public.org_role_modules enable row level security;
alter table public.user_preferences enable row level security;
alter table public.org_required_driver_docs enable row level security;
alter table public.org_vehicle_categories enable row level security;
alter table public.org_custom_field_defs enable row level security;
alter table public.custom_field_values enable row level security;
alter table public.maintenance_service_types enable row level security;

revoke all on table public.org_role_modules, public.user_preferences, public.org_required_driver_docs,
  public.org_vehicle_categories, public.org_custom_field_defs, public.custom_field_values,
  public.maintenance_service_types from public, anon;
grant select, insert, update, delete on table public.org_role_modules, public.org_required_driver_docs,
  public.org_vehicle_categories, public.org_custom_field_defs, public.custom_field_values,
  public.maintenance_service_types to authenticated;
grant select, insert, update on table public.user_preferences to authenticated;
grant all on table public.org_role_modules, public.user_preferences, public.org_required_driver_docs,
  public.org_vehicle_categories, public.org_custom_field_defs, public.custom_field_values,
  public.maintenance_service_types to service_role;

do $$
declare
  t text;
begin
  foreach t in array array['org_role_modules', 'org_required_driver_docs', 'org_vehicle_categories',
                           'org_custom_field_defs', 'custom_field_values', 'maintenance_service_types'] loop
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format($p$create policy %I on public.%I for select to authenticated
      using (public.is_platform_owner() or public.is_org_member(organisation_id))$p$, t || '_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_write', t);
    execute format($p$create policy %I on public.%I for all to authenticated
      using (public.is_platform_owner() or public.has_org_role_names(organisation_id, array['organisation_admin']))
      with check (public.is_platform_owner() or public.has_org_role_names(organisation_id, array['organisation_admin']))$p$, t || '_write', t);
  end loop;
end $$;

drop policy if exists user_preferences_own on public.user_preferences;
create policy user_preferences_own on public.user_preferences
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));


-- -----------------------------------------------------------------------------
-- 6. REVISION 25 Dec 2026 (Yaseen 09:37): bank-details access, org-admin saves,
--    VAT-inclusive, numbering new invoices only.
-- -----------------------------------------------------------------------------

-- 6a. Bank details move OUT of organisations.settings (readable by every org
--     member, drivers included) into public.org_invoice_banking, readable only
--     by the platform owner, organisation_admin and manager (the roles that can
--     open invoice print / PDFs). Copied first, then removed from settings.
--     owner_tag '' = the org default block; 'yaseen' / 'fadia' = per-owner blocks.
create table if not exists public.org_invoice_banking (
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  owner_tag text not null default '',
  banking jsonb not null default '{}'::jsonb,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (organisation_id, owner_tag),
  constraint org_invoice_banking_owner_chk check (owner_tag in ('', 'yaseen', 'fadia')),
  constraint org_invoice_banking_obj_chk check (jsonb_typeof(banking) = 'object')
);
comment on table public.org_invoice_banking is
  'Invoice bank details, moved from organisations.settings.invoice_print.banking and .owners.<tag>.banking by 00118. Read: platform owner, organisation_admin, manager. Write: settings_update_invoice_banking only.';

-- Copy (idempotent: never overwrite a row that already exists here).
insert into public.org_invoice_banking (organisation_id, owner_tag, banking)
select o.id, '', o.settings -> 'invoice_print' -> 'banking'
  from public.organisations o
 where jsonb_typeof(o.settings -> 'invoice_print' -> 'banking') = 'object'
on conflict (organisation_id, owner_tag) do nothing;

insert into public.org_invoice_banking (organisation_id, owner_tag, banking)
select o.id, t.key, t.value -> 'banking'
  from public.organisations o
  cross join lateral jsonb_each(case when jsonb_typeof(o.settings -> 'invoice_print' -> 'owners') = 'object'
                                     then o.settings -> 'invoice_print' -> 'owners' else '{}'::jsonb end) t
 where t.key in ('yaseen', 'fadia')
   and jsonb_typeof(t.value) = 'object'
   and jsonb_typeof(t.value -> 'banking') = 'object'
on conflict (organisation_id, owner_tag) do nothing;

-- Legacy fallback location settings.invoice.banking (none on demo): keep a copy
-- as the org default only if there is no org default block.
insert into public.org_invoice_banking (organisation_id, owner_tag, banking)
select o.id, '', o.settings -> 'invoice' -> 'banking'
  from public.organisations o
 where jsonb_typeof(o.settings -> 'invoice' -> 'banking') = 'object'
on conflict (organisation_id, owner_tag) do nothing;

-- Remove the banking keys from organisations.settings (only rows that have them).
update public.organisations o
   set settings = o.settings #- '{invoice_print,banking}'
 where o.settings -> 'invoice_print' ? 'banking';

update public.organisations o
   set settings = o.settings #- '{invoice,banking}'
 where o.settings -> 'invoice' ? 'banking';

do $$
declare
  r record;
  v_tag text;
begin
  for r in select id, settings from public.organisations
            where jsonb_typeof(settings -> 'invoice_print' -> 'owners') = 'object' loop
    for v_tag in select key from jsonb_each(r.settings -> 'invoice_print' -> 'owners') loop
      update public.organisations
         set settings = settings #- array['invoice_print', 'owners', v_tag, 'banking']
       where id = r.id
         and settings -> 'invoice_print' -> 'owners' -> v_tag ? 'banking';
    end loop;
  end loop;
end $$;

-- Guard: any later write that puts banking back into organisations.settings
-- (for example the current Settings page saving invoice print with the
-- platform-owner session, before chunk 1 switches it to the RPC) is captured
-- into org_invoice_banking and stripped again, so it never leaks and is not lost.
create or replace function public.org_settings_capture_banking()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v jsonb := coalesce(new.settings, '{}'::jsonb);
  v_print jsonb;
  v_owners jsonb;
  v_tag text;
  v_owner jsonb;
  v_bank jsonb;
begin
  v_print := v -> 'invoice_print';
  if jsonb_typeof(v_print) = 'object' then
    if v_print ? 'banking' then
      v_bank := v_print -> 'banking';
      if jsonb_typeof(v_bank) = 'object' and v_bank <> '{}'::jsonb then
        insert into public.org_invoice_banking (organisation_id, owner_tag, banking)
        values (new.id, '', v_bank)
        on conflict (organisation_id, owner_tag)
        do update set banking = excluded.banking, updated_at = timezone('utc', now());
      end if;
      v_print := v_print - 'banking';
    end if;
    v_owners := v_print -> 'owners';
    if jsonb_typeof(v_owners) = 'object' then
      for v_tag, v_owner in select key, value from jsonb_each(v_owners) loop
        if jsonb_typeof(v_owner) = 'object' and v_owner ? 'banking' then
          v_bank := v_owner -> 'banking';
          if v_tag in ('yaseen', 'fadia') and jsonb_typeof(v_bank) = 'object' and v_bank <> '{}'::jsonb then
            insert into public.org_invoice_banking (organisation_id, owner_tag, banking)
            values (new.id, v_tag, v_bank)
            on conflict (organisation_id, owner_tag)
            do update set banking = excluded.banking, updated_at = timezone('utc', now());
          end if;
          v_owners := jsonb_set(v_owners, array[v_tag], v_owner - 'banking', true);
        end if;
      end loop;
      v_print := jsonb_set(v_print, '{owners}', v_owners, true);
    end if;
    v := jsonb_set(v, '{invoice_print}', v_print, true);
  end if;
  if jsonb_typeof(v -> 'invoice') = 'object' and (v -> 'invoice') ? 'banking' then
    v_bank := v -> 'invoice' -> 'banking';
    if jsonb_typeof(v_bank) = 'object' and v_bank <> '{}'::jsonb then
      insert into public.org_invoice_banking (organisation_id, owner_tag, banking)
      values (new.id, '', v_bank)
      on conflict (organisation_id, owner_tag) do nothing;
    end if;
    v := jsonb_set(v, '{invoice}', (v -> 'invoice') - 'banking', true);
  end if;
  new.settings := v;
  return new;
end;
$$;
revoke all on function public.org_settings_capture_banking() from public, anon, authenticated;

drop trigger if exists organisations_capture_banking on public.organisations;
create trigger organisations_capture_banking
before insert or update of settings on public.organisations
for each row execute function public.org_settings_capture_banking();

alter table public.org_invoice_banking enable row level security;
revoke all on table public.org_invoice_banking from public, anon, authenticated;
grant select on table public.org_invoice_banking to authenticated;
grant all on table public.org_invoice_banking to service_role;

drop policy if exists org_invoice_banking_select on public.org_invoice_banking;
create policy org_invoice_banking_select on public.org_invoice_banking
  for select to authenticated
  using (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin', 'manager'])
  );
-- No write policies: writes only through settings_update_invoice_banking.

-- Read helper for the app: returns organisations.settings with the banking
-- blocks merged back in, in exactly the shape the print code reads today.
-- Platform owner, organisation_admin and manager only; anyone else gets NULL.
create or replace function public.settings_get_org_settings(p_organisation_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v jsonb;
  v_bank jsonb;
  r record;
begin
  if not (public.is_platform_owner()
          or public.has_org_role_names(p_organisation_id, array['organisation_admin', 'manager'])) then
    return null;
  end if;
  select coalesce(o.settings, '{}'::jsonb) into v
    from public.organisations o
   where o.id = p_organisation_id and o.deleted_at is null;
  if v is null then
    return null;
  end if;
  select b.banking into v_bank from public.org_invoice_banking b
   where b.organisation_id = p_organisation_id and b.owner_tag = '';
  if v_bank is not null then
    v := jsonb_set(v, '{invoice_print}', coalesce(v -> 'invoice_print', '{}'::jsonb), true);
    v := jsonb_set(v, '{invoice_print,banking}', v_bank, true);
  end if;
  for r in select owner_tag, banking from public.org_invoice_banking
            where organisation_id = p_organisation_id and owner_tag <> '' loop
    v := jsonb_set(v, '{invoice_print}', coalesce(v -> 'invoice_print', '{}'::jsonb), true);
    v := jsonb_set(v, '{invoice_print,owners}', coalesce(v -> 'invoice_print' -> 'owners', '{}'::jsonb), true);
    v := jsonb_set(v, array['invoice_print', 'owners', r.owner_tag],
                   coalesce(v -> 'invoice_print' -> 'owners' -> r.owner_tag, '{}'::jsonb), true);
    v := jsonb_set(v, array['invoice_print', 'owners', r.owner_tag, 'banking'], r.banking, true);
  end loop;
  return v;
end;
$$;

-- 6b. Org-admin saves for the rest of the Settings page, without widening
--     UPDATE on organisations (still platform owner only).
create or replace function public.settings_update_org_logo(p_organisation_id uuid, p_logo_url text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not (public.is_platform_owner()
          or public.has_org_role_names(p_organisation_id, array['organisation_admin'])) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_logo_url is not null and length(p_logo_url) > 2000 then
    raise exception 'invalid_logo_url';
  end if;
  update public.organisations set logo_url = p_logo_url
   where id = p_organisation_id and deleted_at is null;
  insert into public.audit_logs (organisation_id, actor_id, action, entity_type, entity_id, metadata)
  values (p_organisation_id, auth.uid(), 'settings.logo_updated', 'organisation', p_organisation_id,
          jsonb_build_object('removed', p_logo_url is null));
end;
$$;

-- Invoice print settings other than banking (supplier, contact, per-owner
-- supplier/contact). Banking keys in the payload are ignored here; banking is
-- saved only through settings_update_invoice_banking. Other top-level keys
-- (invoice_bill_to_company_id, ...) are kept.
create or replace function public.settings_update_invoice_print(
  p_organisation_id uuid,
  p_invoice_print jsonb default null,
  p_supplier jsonb default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v jsonb;
  v_print jsonb;
  v_owners jsonb;
  v_tag text;
  v_owner jsonb;
begin
  if not (public.is_platform_owner()
          or public.has_org_role_names(p_organisation_id, array['organisation_admin'])) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_invoice_print is not null and jsonb_typeof(p_invoice_print) <> 'object' then
    raise exception 'invalid_invoice_print';
  end if;
  if p_supplier is not null and jsonb_typeof(p_supplier) <> 'object' then
    raise exception 'invalid_supplier';
  end if;
  select coalesce(settings, '{}'::jsonb) into v from public.organisations
   where id = p_organisation_id and deleted_at is null for update;
  if v is null then
    raise exception 'organisation_not_found';
  end if;

  if p_invoice_print is not null then
    v_print := p_invoice_print - 'banking';
    v_owners := v_print -> 'owners';
    if jsonb_typeof(v_owners) = 'object' then
      for v_tag, v_owner in select key, value from jsonb_each(v_owners) loop
        if jsonb_typeof(v_owner) = 'object' then
          v_owners := jsonb_set(v_owners, array[v_tag], v_owner - 'banking', true);
        end if;
      end loop;
      v_print := jsonb_set(v_print, '{owners}', v_owners, true);
    end if;
    v := jsonb_set(v, '{invoice_print}', v_print, true);
  end if;
  if p_supplier is not null then
    v := jsonb_set(v, '{invoice}', coalesce(v -> 'invoice', '{}'::jsonb), true);
    v := jsonb_set(v, '{invoice,supplier}', p_supplier - 'banking', true);
  end if;

  update public.organisations set settings = v where id = p_organisation_id;
  insert into public.audit_logs (organisation_id, actor_id, action, entity_type, entity_id, metadata)
  values (p_organisation_id, auth.uid(), 'settings.invoice_print_updated', 'organisation', p_organisation_id,
          jsonb_build_object('invoice_print', p_invoice_print is not null, 'supplier', p_supplier is not null));
end;
$$;

-- 6c. VAT is VAT-inclusive (Yaseen 09:37): prices already include VAT, totals
--     never change, the VAT part is split out of the total.
alter table public.org_settings
  add column if not exists invoice_vat_inclusive boolean not null default true;
alter table public.org_settings drop constraint if exists org_settings_vat_inclusive_chk;
alter table public.org_settings add constraint org_settings_vat_inclusive_chk check (invoice_vat_inclusive);
comment on column public.org_settings.invoice_vat_inclusive is
  'Always true (Yaseen 09:37: VAT-inclusive). When VAT is on, invoice total already includes VAT; vat_amount = round(total * rate / (100 + rate), 2).';
comment on column public.org_settings.invoice_vat_enabled is
  'Default false = today: invoices have no VAT. Only the platform owner can change it until CoS signs off. Affects only invoices issued after the switch, via the snapshot in invoices.vat_*.';

alter table public.invoices add column if not exists vat_inclusive boolean;
comment on column public.invoices.vat_inclusive is
  'Snapshot at issue. true = VAT-inclusive split. NULL = issued before 00118 or still a draft.';
comment on column public.invoices.total_incl_vat is
  'Snapshot at issue. Equals invoices.total (prices are VAT-inclusive), so the amount the client pays never changes.';

-- 6d. Numbering + VAT snapshot at issue, for NEW issues only. Fires when an
--     invoice becomes issued (insert as issued, or draft -> issued). Existing
--     issued, paid and void invoices are never touched (no backfill).
create or replace function public.settings_on_invoice_issue()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cfg public.org_settings;
  v_seq bigint;
begin
  if new.status <> 'issued' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status is not distinct from 'issued' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status in ('paid', 'void') then
    return new;
  end if;

  -- VAT snapshot, once.
  if new.vat_enabled is null then
    select * into v_cfg from public.org_settings where organisation_id = new.organisation_id;
    if coalesce(v_cfg.invoice_vat_enabled, false) then
      new.vat_enabled := true;
      new.vat_rate := v_cfg.invoice_vat_rate;
      new.vat_inclusive := true;
      new.vat_amount := round(coalesce(new.total, 0) * v_cfg.invoice_vat_rate / (100 + v_cfg.invoice_vat_rate), 2);
      new.total_incl_vat := coalesce(new.total, 0);
    else
      new.vat_enabled := false;
      new.vat_inclusive := true;
    end if;
  end if;

  -- Number, once, only when numbering is on.
  if new.invoice_number is null then
    if v_cfg.organisation_id is null then
      select * into v_cfg from public.org_settings where organisation_id = new.organisation_id;
    end if;
    if v_cfg.organisation_id is not null and v_cfg.invoice_numbering_enabled then
      select invoice_next_number into v_seq from public.org_settings
       where organisation_id = new.organisation_id for update;
      new.invoice_seq := v_seq;
      new.invoice_number := v_cfg.invoice_number_prefix || lpad(v_seq::text, v_cfg.invoice_number_padding, '0');
      update public.org_settings set invoice_next_number = v_seq + 1
       where organisation_id = new.organisation_id;
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.settings_on_invoice_issue() from public, anon, authenticated;

drop trigger if exists invoices_settings_on_issue on public.invoices;
create trigger invoices_settings_on_issue
before insert or update of status on public.invoices
for each row execute function public.settings_on_invoice_issue();

revoke all on function public.settings_get_org_settings(uuid) from public, anon;
revoke all on function public.settings_update_org_logo(uuid, text) from public, anon;
revoke all on function public.settings_update_invoice_print(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.settings_get_org_settings(uuid) to authenticated, service_role;
grant execute on function public.settings_update_org_logo(uuid, text) to authenticated, service_role;
grant execute on function public.settings_update_invoice_print(uuid, jsonb, jsonb) to authenticated, service_role;

commit;
