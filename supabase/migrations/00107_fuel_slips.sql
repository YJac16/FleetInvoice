-- =============================================================================
-- 00107: fuel slips (the slip amount is the record) + checklist + audit trail
-- =============================================================================
-- Not applied to any remote database (Engineering applies after review).
-- GoOps v2 release, GO.md section 10 items 2, 6, 8 and 9 (Product, 8 Dec).
-- Replaces demo 00093 (fuel rate table), 00094 (price lock from the rate
-- table) and 00095 (backfill / "Price unpriced fill-ups"), which are deferred
-- (supabase/deferred/fuel-rates). No rate table, no backfill, no DMRE cron.
--
-- Model
--   * A slip photo is OPTIONAL at the database (Product, 9 Dec): a fill-up with
--     no photo saves, is price_status 'needs_price' and shows on the checklist
--     with reason 'no_slip_photo'. The photo becomes REQUIRED in the driver
--     form only, once slip upload ships. When a path IS given it must be an
--     uploaded object in the private bucket 'fuel-slips' (path
--     <organisation_id>/<uploader uid>/<file>). Readable by the uploader and
--     by admins (platform owner, organisation_admin, manager) only. Nobody
--     updates or deletes slips through the API.
--   * The admin reads the slip and enters the amount in
--     admin_review_fuel_fillup: price per litre OR slip total (OR both). With
--     only the total, price per litre = round(total / litres, 4). That amount
--     IS the record: price_source = 'slip'.
--   * Fill-ups that already carried money before this release (finance typed
--     a price under 00086/00103) are price_source = 'legacy' and stay priced
--     unchanged, so existing invoices and weekly totals do not move.
--   * "Unpriced" = no amount at all (unit_price and total_amount null).
--     Unpriced fill-ups are SKIPPED by the weekly fuel invoice (here) and the
--     period invoice (00108): no R0 line, nothing else changes in who or what
--     those invoices bill. The weekly fuel invoice creates nothing when no
--     fill-up in the week has an amount. count_unpriced_fuel_fillups gives the
--     screen the "N fill-ups ... won't be on this invoice" warning count.
--   * generate_weekly_fuel_invoice: EXECUTE revoked from authenticated
--     (service_role only, GO.md 10.9.2).
--   * Admin checklist: list_unpriced_fuel_fillups returns rows awaiting a
--     slip amount, and unbilled priced rows not yet reviewed.
--   * slip_* columns hold what was read from the slip (slip_read_source
--     'manual' now; 'ai' is reserved for a later reader, no AI here).
--
-- Keeps from live 00103 / 00104
--   * list_fuel_fillup_amounts: finance only (0 rows for driver, dispatcher,
--     supervisor, everyone else); money masked in log_fuel_fillup's returned
--     row for non-finance; drivers never see prices (RPC, REST, storage).
--   * log_fuel_fillup: a NON-finance caller passing p_unit_price gets
--     "Only an admin or manager can record a fuel price". A FINANCE caller's
--     p_unit_price is accepted for compatibility but IGNORED (the slip amount
--     entered at review is the record); the ignored value is written to the
--     audit trail (event 'price_arg_ignored').
--   * Odometer rules unchanged (00103 body).
--
-- log_fuel_fillup changes signature (10 -> 12 params: + p_fuel_type,
-- + p_slip_photo_path). The 00103 signature is DROPPED first: no overload
-- (PostgREST ambiguity). Migration and app deploy are ONE window.
--
-- Rollback: supabase/rollback-00107.sql (restores the 00103 log/list bodies,
-- the 00087 generate_weekly_fuel_invoice body and drops what this adds).
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------

alter table public.fuel_fillups
  add column if not exists fuel_type text,
  add column if not exists price_source text,
  add column if not exists priced_at timestamptz,
  add column if not exists slip_photo_path text,
  add column if not exists slip_litres numeric(12, 2),
  add column if not exists slip_price_per_litre numeric(12, 4),
  add column if not exists slip_total numeric(14, 2),
  add column if not exists slip_read_source text,
  add column if not exists slip_read_at timestamptz,
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by uuid references auth.users (id) on delete set null;

-- Generated, so it can never drift from the money columns.
alter table public.fuel_fillups
  add column if not exists price_status text
    generated always as (
      case
        when unit_price is null and total_amount is null then 'needs_price'
        else 'priced'
      end
    ) stored;

alter table public.fuel_fillups drop constraint if exists fuel_fillups_fuel_type_format;
alter table public.fuel_fillups add constraint fuel_fillups_fuel_type_format
  check (fuel_type is null or fuel_type ~ '^[a-z0-9_]{2,40}$');
alter table public.fuel_fillups drop constraint if exists fuel_fillups_price_source_check;
alter table public.fuel_fillups add constraint fuel_fillups_price_source_check
  check (price_source is null or price_source in ('slip', 'legacy'));
alter table public.fuel_fillups drop constraint if exists fuel_fillups_slip_read_source_check;
alter table public.fuel_fillups add constraint fuel_fillups_slip_read_source_check
  check (slip_read_source is null or slip_read_source in ('manual', 'ai'));
alter table public.fuel_fillups drop constraint if exists fuel_fillups_slip_amounts_positive;
alter table public.fuel_fillups add constraint fuel_fillups_slip_amounts_positive
  check (
    (slip_litres is null or slip_litres > 0)
    and (slip_price_per_litre is null or slip_price_per_litre > 0)
    and (slip_total is null or slip_total > 0)
  );

create index if not exists fuel_fillups_reviewed_by_idx on public.fuel_fillups (reviewed_by);
create index if not exists fuel_fillups_org_unpriced_idx
  on public.fuel_fillups (organisation_id, company_id, filled_at)
  where deleted_at is null and unit_price is null and total_amount is null;

-- Pre-release money is 'legacy' (idempotent: only rows without a source).
update public.fuel_fillups
set price_source = 'legacy'
where price_source is null
  and (unit_price is not null or total_amount is not null);

-- Column grants: 00086 dropped table-level SELECT for authenticated, so new
-- columns are invisible unless granted. Only the non-money fuel_type is.
-- price_status, price_source, slip_*, reviewed_* come from finance-only RPCs.
grant select (fuel_type) on table public.fuel_fillups to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Audit trail (append-only)
-- ---------------------------------------------------------------------------

create table if not exists public.fuel_fillup_price_events (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  fuel_fillup_id uuid not null references public.fuel_fillups (id) on delete cascade,
  event text not null,
  fuel_type text,
  price_source text,
  unit_price numeric(12, 4),
  total_amount numeric(14, 2),
  details jsonb not null default '{}'::jsonb,
  actor uuid default auth.uid(),
  created_at timestamptz not null default timezone('utc', now()),
  constraint fuel_fillup_price_events_event_check check (
    event in ('logged', 'price_arg_ignored', 'priced', 'reviewed', 'corrected')
  )
);

create index if not exists fuel_fillup_price_events_fillup_idx
  on public.fuel_fillup_price_events (fuel_fillup_id, created_at);
create index if not exists fuel_fillup_price_events_org_idx
  on public.fuel_fillup_price_events (organisation_id, created_at);
create index if not exists fuel_fillup_price_events_actor_idx
  on public.fuel_fillup_price_events (actor);

alter table public.fuel_fillup_price_events enable row level security;
revoke all on table public.fuel_fillup_price_events from public, anon, authenticated;
grant select on table public.fuel_fillup_price_events to authenticated;
grant select, insert on table public.fuel_fillup_price_events to service_role;

drop policy if exists fuel_fillup_price_events_select on public.fuel_fillup_price_events;
create policy fuel_fillup_price_events_select on public.fuel_fillup_price_events
  for select
  to authenticated
  using (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin', 'manager'])
  );
-- No insert/update/delete policies: written only by the triggers and
-- SECURITY DEFINER functions below.

create or replace function public.fuel_fillup_price_events_append_only()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  raise exception 'fuel_fillup_price_events is append-only';
end;
$$;
revoke all on function public.fuel_fillup_price_events_append_only() from public, anon, authenticated;

drop trigger if exists fuel_fillup_price_events_append_only on public.fuel_fillup_price_events;
create trigger fuel_fillup_price_events_append_only
  before update or delete on public.fuel_fillup_price_events
  for each row
  execute function public.fuel_fillup_price_events_append_only();

-- One audit row per logged fill-up and per changing UPDATE (once per event).
create or replace function public.fuel_fillups_audit_price_events()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_event text;
  v_details jsonb := '{}'::jsonb;
begin
  if tg_op = 'INSERT' then
    insert into public.fuel_fillup_price_events (
      organisation_id, fuel_fillup_id, event, fuel_type, price_source,
      unit_price, total_amount, details
    )
    values (
      new.organisation_id, new.id, 'logged', new.fuel_type, new.price_source,
      new.unit_price, new.total_amount,
      jsonb_build_object(
        'litres', new.litres,
        'has_slip_photo', new.slip_photo_path is not null
      )
    );
    return new;
  end if;

  if new.unit_price is distinct from old.unit_price
     or new.total_amount is distinct from old.total_amount
     or new.price_source is distinct from old.price_source then
    v_event := 'priced';
  elsif new.litres is distinct from old.litres
     or new.fuel_type is distinct from old.fuel_type
     or new.filled_at is distinct from old.filled_at then
    v_event := 'corrected';
  elsif new.reviewed_at is distinct from old.reviewed_at then
    v_event := 'reviewed';
  else
    return new;
  end if;

  if new.litres is distinct from old.litres then
    v_details := v_details || jsonb_build_object('litres', jsonb_build_object('from', old.litres, 'to', new.litres));
  end if;
  if new.fuel_type is distinct from old.fuel_type then
    v_details := v_details || jsonb_build_object('fuel_type', jsonb_build_object('from', old.fuel_type, 'to', new.fuel_type));
  end if;
  if new.filled_at is distinct from old.filled_at then
    v_details := v_details || jsonb_build_object('filled_at', jsonb_build_object('from', old.filled_at, 'to', new.filled_at));
  end if;
  if new.unit_price is distinct from old.unit_price or new.total_amount is distinct from old.total_amount then
    v_details := v_details || jsonb_build_object(
      'previous', jsonb_build_object('unit_price', old.unit_price, 'total_amount', old.total_amount, 'price_source', old.price_source),
      'slip_price_per_litre', new.slip_price_per_litre,
      'slip_total', new.slip_total
    );
  end if;
  if new.reviewed_at is distinct from old.reviewed_at then
    v_details := v_details || jsonb_build_object('reviewed', true);
  end if;
  if nullif(current_setting('app.fuel_review_note', true), '') is not null then
    v_details := v_details || jsonb_build_object('note', current_setting('app.fuel_review_note', true));
  end if;

  insert into public.fuel_fillup_price_events (
    organisation_id, fuel_fillup_id, event, fuel_type, price_source,
    unit_price, total_amount, details
  )
  values (
    new.organisation_id, new.id, v_event, new.fuel_type, new.price_source,
    new.unit_price, new.total_amount, v_details
  );
  return new;
end;
$$;
revoke all on function public.fuel_fillups_audit_price_events() from public, anon, authenticated;

drop trigger if exists fuel_fillups_audit_price_events on public.fuel_fillups;
create trigger fuel_fillups_audit_price_events
  after insert or update on public.fuel_fillups
  for each row
  execute function public.fuel_fillups_audit_price_events();

-- ---------------------------------------------------------------------------
-- 3. Guard: slip/price/review columns only via SECURITY DEFINER code; amounts
--    and the billed facts of an invoiced fill-up are locked
-- ---------------------------------------------------------------------------
-- Direct client writes (fuel_fillups_insert/_update policies, 00007) may not
-- set unit_price, total_amount, price_source, priced_at, slip_* or
-- reviewed_* for ANY role (stricter than 00104, which let admin/manager type
-- an amount): the slip amount enters only through admin_review_fuel_fillup.
-- For every caller, a fill-up on a non-void invoice keeps its money, litres,
-- date, company and fuel type (void the invoice first).

create or replace function public.fuel_fillups_guard_slip_columns()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if current_user in ('authenticated', 'anon', 'authenticator') then
    if tg_op = 'INSERT' then
      if new.unit_price is not null or new.total_amount is not null
         or new.price_source is not null or new.priced_at is not null
         or new.slip_photo_path is not null or new.slip_litres is not null
         or new.slip_price_per_litre is not null or new.slip_total is not null
         or new.slip_read_source is not null or new.slip_read_at is not null
         or new.reviewed_at is not null or new.reviewed_by is not null then
        raise exception 'Fuel slip, price and review fields are set only by log_fuel_fillup / admin_review_fuel_fillup';
      end if;
    elsif new.unit_price is distinct from old.unit_price
       or new.total_amount is distinct from old.total_amount
       or new.price_source is distinct from old.price_source
       or new.priced_at is distinct from old.priced_at
       or new.slip_photo_path is distinct from old.slip_photo_path
       or new.slip_litres is distinct from old.slip_litres
       or new.slip_price_per_litre is distinct from old.slip_price_per_litre
       or new.slip_total is distinct from old.slip_total
       or new.slip_read_source is distinct from old.slip_read_source
       or new.slip_read_at is distinct from old.slip_read_at
       or new.reviewed_at is distinct from old.reviewed_at
       or new.reviewed_by is distinct from old.reviewed_by then
      raise exception 'Fuel slip, price and review fields are set only by admin_review_fuel_fillup';
    end if;
  end if;

  if tg_op = 'UPDATE'
     and (
       new.unit_price is distinct from old.unit_price
       or new.total_amount is distinct from old.total_amount
       or new.litres is distinct from old.litres
       or new.filled_at is distinct from old.filled_at
       or new.company_id is distinct from old.company_id
       or new.fuel_type is distinct from old.fuel_type
     )
     and exists (
       select 1
       from public.invoice_lines il
       join public.invoices i on i.id = il.invoice_id
       where il.fuel_fillup_id = old.id
         and i.status <> 'void'
         and i.deleted_at is null
     ) then
    raise exception 'Fuel fill-up is on an invoice; void the invoice before changing it';
  end if;

  return new;
end;
$$;
revoke all on function public.fuel_fillups_guard_slip_columns() from public, anon, authenticated;

drop trigger if exists fuel_fillups_guard_slip_columns on public.fuel_fillups;
create trigger fuel_fillups_guard_slip_columns
  before insert or update on public.fuel_fillups
  for each row
  execute function public.fuel_fillups_guard_slip_columns();

-- ---------------------------------------------------------------------------
-- 4. Private slip bucket + storage policies
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'fuel-slips',
  'fuel-slips',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Path <organisation_id>/<uploader uid>/<file>. Never raises on bad input.
create or replace function public.fuel_slip_path_allowed(p_name text, p_write boolean)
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

  -- Uploader: an active member writing/reading under their own uid.
  if v_parts[2] = auth.uid()::text and public.is_org_member(v_org) then
    return true;
  end if;
  -- Admins read every slip of their org; they never write into another uid.
  if not p_write and (
    public.is_platform_owner()
    or public.has_org_role_names(v_org, array['organisation_admin', 'manager'])
  ) then
    return true;
  end if;
  return false;
end;
$$;
revoke all on function public.fuel_slip_path_allowed(text, boolean) from public, anon;
grant execute on function public.fuel_slip_path_allowed(text, boolean) to authenticated;

drop policy if exists fuel_slips_select on storage.objects;
create policy fuel_slips_select on storage.objects
  for select
  to authenticated
  using (bucket_id = 'fuel-slips' and public.fuel_slip_path_allowed(name, false));

drop policy if exists fuel_slips_insert on storage.objects;
create policy fuel_slips_insert on storage.objects
  for insert
  to authenticated
  with check (bucket_id = 'fuel-slips' and public.fuel_slip_path_allowed(name, true));

drop policy if exists fuel_slips_update on storage.objects;
create policy fuel_slips_update on storage.objects
  for update
  to authenticated
  using (bucket_id = 'fuel-slips' and false);

drop policy if exists fuel_slips_delete on storage.objects;
create policy fuel_slips_delete on storage.objects
  for delete
  to authenticated
  using (bucket_id = 'fuel-slips' and false);

-- ---------------------------------------------------------------------------
-- 5. Unpriced list (shared by the checklist and both invoice refusals)
-- ---------------------------------------------------------------------------
-- Internal: not granted to any client role. Same fill-up filter the invoice
-- functions use (company, window on filled_at, not deleted); slip date is
-- the Africa/Johannesburg date. Used by count_unpriced_fuel_fillups.

create or replace function public.fuel_unpriced_items(
  p_organisation_id uuid,
  p_company_id uuid,
  p_from timestamptz,
  p_to timestamptz
)
returns table (
  fillup_id uuid,
  slip_date date,
  vehicle_registration text,
  litres numeric,
  fuel_type text,
  reason text
)
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select
    f.id,
    (f.filled_at at time zone 'Africa/Johannesburg')::date,
    coalesce(v.registration_number, v.name),
    f.litres,
    f.fuel_type,
    case when f.slip_photo_path is null then 'no_slip_photo' else 'awaiting_slip_amount' end
  from public.fuel_fillups f
  left join public.vehicles v on v.id = f.vehicle_id
  where f.organisation_id = p_organisation_id
    and (p_company_id is null or f.company_id = p_company_id)
    and f.deleted_at is null
    and f.unit_price is null
    and f.total_amount is null
    and (p_from is null or f.filled_at >= p_from)
    and (p_to is null or f.filled_at < p_to)
  order by f.filled_at, f.id;
$$;
revoke all on function public.fuel_unpriced_items(uuid, uuid, timestamptz, timestamptz)
  from public, anon, authenticated;

-- Warning count for the period invoice screen (GO.md 10.9.1): fill-ups of
-- the company in the invoice window that have no slip amount and will be
-- SKIPPED. Same roles and same window as generate_period_invoice (00101/00108).
-- Returns a count only (no money, no rows).
create or replace function public.count_unpriced_fuel_fillups(
  p_organisation_id uuid,
  p_company_id uuid,
  p_period_start date,
  p_period_end date
)
returns integer
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if not (
    public.is_platform_owner()
    or public.has_org_role_names(p_organisation_id, array['organisation_admin', 'manager'])
  ) then
    raise exception 'Not authorised to generate invoices';
  end if;
  return (
    select count(*)::integer
    from public.fuel_unpriced_items(
      p_organisation_id,
      p_company_id,
      p_period_start::timestamptz,
      p_period_end::timestamptz
    )
  );
end;
$$;
revoke all on function public.count_unpriced_fuel_fillups(uuid, uuid, date, date) from public, anon;
grant execute on function public.count_unpriced_fuel_fillups(uuid, uuid, date, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Admin checklist: awaiting slip amount, or priced but not reviewed
-- ---------------------------------------------------------------------------

create or replace function public.list_unpriced_fuel_fillups(
  p_organisation_id uuid,
  p_company_id uuid default null,
  p_week_start date default null
)
returns table (
  fillup_id uuid,
  slip_date date,
  vehicle_registration text,
  litres numeric,
  fuel_type text,
  reason text,
  has_slip_photo boolean
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if not (
    public.is_platform_owner()
    or public.has_org_role_names(p_organisation_id, array['organisation_admin', 'manager'])
  ) then
    return; -- non-finance: no rows
  end if;

  return query
  select
    f.id,
    (f.filled_at at time zone 'Africa/Johannesburg')::date,
    coalesce(v.registration_number, v.name),
    f.litres,
    f.fuel_type,
    case
      when f.unit_price is null and f.total_amount is null then
        case when f.slip_photo_path is null then 'no_slip_photo' else 'awaiting_slip_amount' end
      else 'awaiting_review'
    end,
    f.slip_photo_path is not null
  from public.fuel_fillups f
  left join public.vehicles v on v.id = f.vehicle_id
  where f.organisation_id = p_organisation_id
    and (p_company_id is null or f.company_id = p_company_id)
    and f.deleted_at is null
    and (
      p_week_start is null
      or (f.filled_at >= p_week_start::timestamptz and f.filled_at < (p_week_start + 7)::timestamptz)
    )
    and (
      (f.unit_price is null and f.total_amount is null)
      or f.reviewed_at is null
    )
    and not exists (
      select 1
      from public.invoice_lines il
      join public.invoices i on i.id = il.invoice_id
      where il.fuel_fillup_id = f.id
        and i.status <> 'void'
        and i.deleted_at is null
    )
  order by f.filled_at, f.id;
end;
$$;
revoke all on function public.list_unpriced_fuel_fillups(uuid, uuid, date) from public, anon;
grant execute on function public.list_unpriced_fuel_fillups(uuid, uuid, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Admin review: confirm/correct litres, fuel type, slip date; enter the
--    slip amount (price per litre or slip total)
-- ---------------------------------------------------------------------------

create or replace function public.admin_review_fuel_fillup(
  p_organisation_id uuid,
  p_fillup_id uuid,
  p_litres numeric default null,
  p_fuel_type text default null,
  p_slip_date date default null,
  p_slip_price_per_litre numeric default null,
  p_slip_total numeric default null,
  p_note text default null
)
returns public.fuel_fillups
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  f public.fuel_fillups%rowtype;
  v_litres numeric;
  v_fuel_type text;
  v_filled_at timestamptz;
  v_unit_price numeric;
  v_total numeric;
  v_has_amount boolean;
  row public.fuel_fillups%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if not (
    public.is_platform_owner()
    or public.has_org_role_names(p_organisation_id, array['organisation_admin', 'manager'])
  ) then
    raise exception 'Only an admin or manager can review fuel fill-ups';
  end if;

  select * into f
  from public.fuel_fillups
  where id = p_fillup_id
    and organisation_id = p_organisation_id
    and deleted_at is null
  for update;
  if not found then
    raise exception 'Fuel fill-up not found';
  end if;

  if exists (
    select 1
    from public.invoice_lines il
    join public.invoices i on i.id = il.invoice_id
    where il.fuel_fillup_id = f.id
      and i.status <> 'void'
      and i.deleted_at is null
  ) then
    raise exception 'Fuel fill-up is on an invoice; void the invoice before changing it';
  end if;

  if p_litres is not null and p_litres <= 0 then
    raise exception 'Litres must be positive';
  end if;
  if p_slip_price_per_litre is not null and p_slip_price_per_litre <= 0 then
    raise exception 'Slip price per litre must be positive';
  end if;
  if p_slip_total is not null and p_slip_total <= 0 then
    raise exception 'Slip total must be positive';
  end if;

  v_fuel_type := coalesce(nullif(lower(trim(p_fuel_type)), ''), f.fuel_type);
  if v_fuel_type is not null and v_fuel_type !~ '^[a-z0-9_]{2,40}$' then
    raise exception 'Invalid fuel type';
  end if;

  v_litres := coalesce(p_litres, f.litres);
  v_has_amount := p_slip_price_per_litre is not null or p_slip_total is not null;

  -- Correcting the litres of a priced fill-up must come with the slip amount
  -- (never silently re-derive money).
  if v_litres is distinct from f.litres
     and not v_has_amount
     and (f.unit_price is not null or f.total_amount is not null) then
    raise exception 'Enter the slip amount again when correcting litres on a priced fill-up';
  end if;

  -- Slip date correction keeps the SAST time of day.
  v_filled_at := f.filled_at;
  if p_slip_date is not null
     and p_slip_date <> (f.filled_at at time zone 'Africa/Johannesburg')::date then
    v_filled_at := (
      p_slip_date + (f.filled_at at time zone 'Africa/Johannesburg')::time
    ) at time zone 'Africa/Johannesburg';
  end if;

  if v_has_amount then
    v_total := coalesce(p_slip_total, round(v_litres * p_slip_price_per_litre, 2));
    v_unit_price := coalesce(p_slip_price_per_litre, round(p_slip_total / v_litres, 4));
  end if;

  perform set_config('app.fuel_review_note', coalesce(nullif(trim(p_note), ''), ''), true);

  update public.fuel_fillups
  set litres = v_litres,
      fuel_type = v_fuel_type,
      filled_at = v_filled_at,
      unit_price = case when v_has_amount then v_unit_price else unit_price end,
      total_amount = case when v_has_amount then v_total else total_amount end,
      price_source = case when v_has_amount then 'slip' else price_source end,
      priced_at = case when v_has_amount then timezone('utc', now()) else priced_at end,
      slip_litres = case when v_has_amount then v_litres else slip_litres end,
      slip_price_per_litre = case when v_has_amount then p_slip_price_per_litre else slip_price_per_litre end,
      slip_total = case when v_has_amount then p_slip_total else slip_total end,
      slip_read_source = case when v_has_amount then 'manual' else slip_read_source end,
      slip_read_at = case when v_has_amount then timezone('utc', now()) else slip_read_at end,
      reviewed_at = timezone('utc', now()),
      reviewed_by = auth.uid(),
      updated_at = timezone('utc', now())
  where id = f.id
  returning * into row;

  perform set_config('app.fuel_review_note', '', true);
  return row;
end;
$$;
revoke all on function public.admin_review_fuel_fillup(
  uuid, uuid, numeric, text, date, numeric, numeric, text
) from public, anon;
grant execute on function public.admin_review_fuel_fillup(
  uuid, uuid, numeric, text, date, numeric, numeric, text
) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. list_fuel_fillup_amounts (00103 rules + slip/review fields)
-- ---------------------------------------------------------------------------

drop function if exists public.list_fuel_fillup_amounts(uuid);
create function public.list_fuel_fillup_amounts(
  p_organisation_id uuid
)
returns table (
  id uuid,
  unit_price numeric,
  total_amount numeric,
  currency text,
  price_status text,
  price_source text,
  priced_at timestamptz,
  slip_litres numeric,
  slip_price_per_litre numeric,
  slip_total numeric,
  reviewed_at timestamptz,
  has_slip_photo boolean
)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if public.is_platform_owner()
     or public.has_org_role_names(
       p_organisation_id,
       array['organisation_admin', 'manager']
     ) then
    return query
    select
      f.id, f.unit_price, f.total_amount, f.currency,
      f.price_status, f.price_source, f.priced_at,
      f.slip_litres, f.slip_price_per_litre, f.slip_total,
      f.reviewed_at, f.slip_photo_path is not null
    from public.fuel_fillups f
    where f.organisation_id = p_organisation_id
      and f.deleted_at is null;
  end if;
  -- drivers, dispatchers, supervisors and everyone else: no rows
end;
$$;

revoke all on function public.list_fuel_fillup_amounts(uuid) from public, anon;
grant execute on function public.list_fuel_fillup_amounts(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. log_fuel_fillup (00103 body + fuel type + optional slip photo)
-- ---------------------------------------------------------------------------

drop function if exists public.log_fuel_fillup(
  uuid, uuid, numeric, numeric, uuid, uuid, timestamptz, numeric, text, text
);

create or replace function public.log_fuel_fillup(
  p_organisation_id uuid,
  p_vehicle_id uuid,
  p_odometer_km numeric,
  p_litres numeric,
  p_company_id uuid default null,
  p_driver_id uuid default null,
  p_filled_at timestamptz default null,
  p_unit_price numeric default null,
  p_station_name text default null,
  p_notes text default null,
  p_fuel_type text default null,
  p_slip_photo_path text default null
)
returns public.fuel_fillups
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v public.vehicles%rowtype;
  last_km numeric;
  driver uuid;
  company uuid;
  is_ops boolean;
  is_finance boolean;
  is_self_driver boolean;
  v_fuel_type text;
  v_slip text;
  row public.fuel_fillups%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  select * into v
  from public.vehicles
  where id = p_vehicle_id
    and organisation_id = p_organisation_id
    and deleted_at is null;
  if not found then
    raise exception 'Vehicle not found';
  end if;

  is_ops := public.is_platform_owner()
    or public.has_org_role_names(
      p_organisation_id,
      array['organisation_admin', 'manager', 'dispatcher', 'supervisor']
    );

  driver := coalesce(p_driver_id, public.current_driver_id(p_organisation_id));
  is_self_driver := driver is not null
    and driver = public.current_driver_id(p_organisation_id);

  if not (is_ops or is_self_driver) then
    raise exception 'Not authorised to log fuel';
  end if;

  is_finance := public.is_platform_owner()
    or public.has_org_role_names(
      p_organisation_id,
      array['organisation_admin', 'manager']
    );

  -- 00103 rule kept: a non-finance caller may not send a price.
  if p_unit_price is not null and not is_finance then
    raise exception 'Only an admin or manager can record a fuel price';
  end if;
  -- A finance caller's price is ignored (the slip amount entered at review
  -- is the record); it is written to the audit trail below.

  if p_litres is null or p_litres <= 0 then
    raise exception 'Litres must be positive';
  end if;
  if p_odometer_km is null or p_odometer_km < 0 then
    raise exception 'Odometer must be non-negative';
  end if;

  v_fuel_type := nullif(lower(trim(p_fuel_type)), '');
  if v_fuel_type is not null and v_fuel_type !~ '^[a-z0-9_]{2,40}$' then
    raise exception 'Invalid fuel type';
  end if;

  -- Slip photo is optional (Product, 9 Dec). No photo: the fill-up saves with
  -- slip_photo_path null (checklist reason no_slip_photo). A path that is
  -- given must already be uploaded by this caller.
  v_slip := nullif(trim(p_slip_photo_path), '');
  if v_slip is not null and (
     split_part(v_slip, '/', 1) <> p_organisation_id::text
     or split_part(v_slip, '/', 2) <> auth.uid()::text
     or not exists (
       select 1 from storage.objects o
       where o.bucket_id = 'fuel-slips' and o.name = v_slip
     )) then
    raise exception 'Fuel slip photo not found; upload it first';
  end if;

  select f.odometer_km into last_km
  from public.fuel_fillups f
  where f.vehicle_id = p_vehicle_id
    and f.deleted_at is null
  order by f.filled_at desc, f.created_at desc
  limit 1;

  if last_km is not null and p_odometer_km < last_km then
    raise exception 'Odometer % km is less than last fill-up % km', p_odometer_km, last_km;
  end if;

  company := coalesce(p_company_id, v.company_id);

  if company is not null and not exists (
    select 1 from public.companies c
    where c.id = company
      and c.organisation_id = p_organisation_id
      and c.deleted_at is null
  ) then
    raise exception 'Company not found';
  end if;

  insert into public.fuel_fillups (
    organisation_id,
    vehicle_id,
    driver_id,
    company_id,
    filled_at,
    odometer_km,
    litres,
    unit_price,
    total_amount,
    station_name,
    notes,
    created_by,
    fuel_type,
    slip_photo_path
  )
  values (
    p_organisation_id,
    p_vehicle_id,
    driver,
    company,
    coalesce(p_filled_at, timezone('utc', now())),
    p_odometer_km,
    p_litres,
    null,
    null,
    nullif(trim(p_station_name), ''),
    nullif(trim(p_notes), ''),
    auth.uid(),
    v_fuel_type,
    v_slip
  )
  returning * into row;

  if p_unit_price is not null then
    insert into public.fuel_fillup_price_events (
      organisation_id, fuel_fillup_id, event, fuel_type, details
    )
    values (
      p_organisation_id, row.id, 'price_arg_ignored', row.fuel_type,
      jsonb_build_object('ignored_unit_price', p_unit_price)
    );
  end if;

  if not is_finance then
    row.unit_price := null;
    row.total_amount := null;
    row.currency := null;
    row.price_source := null;
    row.priced_at := null;
    row.slip_price_per_litre := null;
    row.slip_total := null;
  end if;

  return row;
end;
$$;

revoke all on function public.log_fuel_fillup(
  uuid, uuid, numeric, numeric, uuid, uuid, timestamptz, numeric, text, text, text, text
) from public, anon;
grant execute on function public.log_fuel_fillup(
  uuid, uuid, numeric, numeric, uuid, uuid, timestamptz, numeric, text, text, text, text
) to authenticated;

-- ---------------------------------------------------------------------------
-- 10. generate_weekly_fuel_invoice: 00087 body + refusal; no R0
-- ---------------------------------------------------------------------------
-- Same signature, auth, company, window, existing-invoice return and lines
-- as 00087. Added: before creating an invoice, refuse the WHOLE company-week
-- if any of its fill-ups has no amount (no invoice row is created). Lines:
-- amount = total_amount, else round(litres * unit_price, 2); line unit price
-- = unit_price, else round(total / litres, 4). No coalesce(..., 0).

create or replace function public.generate_weekly_fuel_invoice(
  p_organisation_id uuid,
  p_company_id uuid,
  p_week_start date
)
returns public.invoices
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period_end date;
  existing public.invoices%rowtype;
  inv public.invoices%rowtype;
  can_generate boolean;
  fill record;
  line_amount numeric;
  line_unit_price numeric;
  running_total numeric := 0;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  v_period_end := p_week_start + 7;

  can_generate := public.is_platform_owner()
    or public.has_org_role_names(
      p_organisation_id,
      array['organisation_admin', 'manager']
    )
    or (
      public.has_org_role_names(p_organisation_id, array['company_manager'])
      and public.has_company_scope(p_organisation_id, p_company_id)
    );

  if not can_generate then
    raise exception 'Not authorised to generate invoices';
  end if;

  if not exists (
    select 1 from public.companies c
    where c.id = p_company_id
      and c.organisation_id = p_organisation_id
      and c.deleted_at is null
  ) then
    raise exception 'Company not found';
  end if;

  -- KNOWN ISSUE, not fixed in this release (GO.md 10.9.2): this
  -- existing-invoice check does not exclude driver invoices, so a driver
  -- weekly invoice for the same company and week is returned as if it were the
  -- fuel invoice. The function is service_role only from this release.
  select * into existing
  from public.invoices i
  where i.organisation_id = p_organisation_id
    and i.company_id = p_company_id
    and i.period_start = p_week_start
    and i.period_end = v_period_end
    and i.deleted_at is null
    and i.status <> 'void'
  limit 1;

  if found then
    return existing;
  end if;

  -- Creates nothing when no fill-up in the week has an amount (GO.md 10.9.1).
  if not exists (
    select 1
    from public.fuel_fillups f
    where f.organisation_id = p_organisation_id
      and f.company_id = p_company_id
      and f.deleted_at is null
      and f.filled_at >= p_week_start::timestamptz
      and f.filled_at < v_period_end::timestamptz
      and (f.unit_price is not null or f.total_amount is not null)
  ) then
    return null;
  end if;

  insert into public.invoices (
    organisation_id,
    company_id,
    period_start,
    period_end,
    status,
    generated_by
  )
  values (
    p_organisation_id,
    p_company_id,
    p_week_start,
    v_period_end,
    'draft',
    auth.uid()
  )
  returning * into inv;

  for fill in
    select f.*
    from public.fuel_fillups f
    where f.organisation_id = p_organisation_id
      and f.company_id = p_company_id
      and f.deleted_at is null
      and f.filled_at >= p_week_start::timestamptz
      and f.filled_at < v_period_end::timestamptz
      -- Skip fill-ups with no slip amount: no R0 line (they stay on the checklist).
      and (f.unit_price is not null or f.total_amount is not null)
    order by f.filled_at
  loop
    line_amount := coalesce(fill.total_amount, round(fill.litres * fill.unit_price, 2));
    line_unit_price := coalesce(fill.unit_price, round(fill.total_amount / fill.litres, 4));
    if line_amount is null then
      -- Unreachable (unpriced rows are skipped above); never bill R0.
      raise exception 'Fuel fill-up % has no amount', fill.id;
    end if;
    running_total := running_total + line_amount;

    insert into public.invoice_lines (
      organisation_id,
      invoice_id,
      line_type,
      fuel_fillup_id,
      description,
      quantity,
      unit_price,
      amount
    )
    values (
      p_organisation_id,
      inv.id,
      'fuel',
      fill.id,
      format(
        'Fuel %s L @ %s km (%s)',
        fill.litres::text,
        fill.odometer_km::text,
        to_char(fill.filled_at at time zone 'UTC', 'YYYY-MM-DD')
      ),
      fill.litres,
      line_unit_price,
      line_amount
    );
  end loop;

  update public.invoices
  set subtotal = running_total,
      total = running_total,
      status = 'issued',
      issued_at = timezone('utc', now())
  where id = inv.id
  returning * into inv;

  return inv;
end;
$$;

-- GO.md 10.9.2: no client generates weekly fuel invoices.
revoke all on function public.generate_weekly_fuel_invoice(uuid, uuid, date) from public, anon, authenticated;
grant execute on function public.generate_weekly_fuel_invoice(uuid, uuid, date) to service_role;

commit;
