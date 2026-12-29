-- =============================================================================
-- 00126: per-vehicle costs and profit (finance, insurance, accidents, custom)
--
-- PREVIEW / DEMO ONLY. Not applied to any remote database. Needs 00123.
-- Does NOT use or change 00124 / 00125.
--
--  * vehicle_cost_items   finance (instalment with start + end), insurance (monthly),
--                         custom (named, monthly or once-off). Org scoped.
--  * incident_fault       admin-set "driver at fault": yes / no / unknown.
--  * profitability_save_cost_item / _delete_cost_item / _set_incident_fault
--                         validated admin writes (profitability_access + tenant audit).
--  * profitability_vehicle_rows   every active vehicle (also with no trips): revenue,
--                         ALL fuel incl. driverless fuel, approved workshop bills.
--  * profitability_incidents      accident rows (excess paid) + fault + linked-bill flag.
--  * profitability_rows   REPLACED: driverless fuel is allocated to a vehicle's
--                         combinations by trip share; no workshop bill = R0 maintenance.
--
-- Access everywhere = profitability_access(org): Scale + organisation_admin
-- (platform owner allowed). RLS on every new table; drivers and other roles read nothing.
-- Rollback: supabase/rollback-00126.sql
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Vehicle cost items
-- ---------------------------------------------------------------------------

create table if not exists public.vehicle_cost_items (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  vehicle_id uuid not null references public.vehicles (id) on delete cascade,
  kind text not null,
  name text not null,
  frequency text not null default 'monthly',
  amount numeric(12, 2) not null,
  start_date date, -- monthly: first day it applies; once_off: the cost date
  end_date date,   -- monthly: last day it applies (null = ongoing); finance stops here
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint vehicle_cost_items_kind_check check (kind in ('finance', 'insurance', 'custom')),
  constraint vehicle_cost_items_frequency_check check (frequency in ('monthly', 'once_off')),
  constraint vehicle_cost_items_name_check check (char_length(btrim(name)) between 1 and 80),
  constraint vehicle_cost_items_amount_check check (amount >= 0 and amount <= 100000000),
  constraint vehicle_cost_items_dates_check check (end_date is null or start_date is null or end_date >= start_date),
  constraint vehicle_cost_items_shape_check check (
    case
      when frequency = 'once_off' then kind = 'custom' and start_date is not null and end_date is null
      when kind = 'finance' then start_date is not null
      else true
    end
  )
);

create index if not exists vehicle_cost_items_org_vehicle_idx
  on public.vehicle_cost_items (organisation_id, vehicle_id);
-- one insurance amount per vehicle
create unique index if not exists vehicle_cost_items_insurance_uidx
  on public.vehicle_cost_items (vehicle_id) where kind = 'insurance';

drop trigger if exists vehicle_cost_items_set_updated_at on public.vehicle_cost_items;
create trigger vehicle_cost_items_set_updated_at
before update on public.vehicle_cost_items
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 2. Incident fault (admin-set, optional; absent row = unknown)
-- ---------------------------------------------------------------------------

create table if not exists public.incident_fault (
  incident_id uuid primary key references public.incidents (id) on delete cascade,
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  driver_at_fault text not null default 'unknown',
  set_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint incident_fault_value_check check (driver_at_fault in ('yes', 'no', 'unknown'))
);

drop trigger if exists incident_fault_set_updated_at on public.incident_fault;
create trigger incident_fault_set_updated_at
before update on public.incident_fault
for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 3. RLS: org scoped, profitability_access only (Scale + admin / platform owner).
--    Writes go through the RPCs below; no table write grant for clients.
-- ---------------------------------------------------------------------------

alter table public.vehicle_cost_items enable row level security;
alter table public.incident_fault enable row level security;

drop policy if exists vehicle_cost_items_select on public.vehicle_cost_items;
create policy vehicle_cost_items_select on public.vehicle_cost_items
  for select using (public.profitability_access(organisation_id));
drop policy if exists vehicle_cost_items_insert on public.vehicle_cost_items;
create policy vehicle_cost_items_insert on public.vehicle_cost_items
  for insert with check (public.profitability_access(organisation_id));
drop policy if exists vehicle_cost_items_update on public.vehicle_cost_items;
create policy vehicle_cost_items_update on public.vehicle_cost_items
  for update using (public.profitability_access(organisation_id))
  with check (public.profitability_access(organisation_id));
drop policy if exists vehicle_cost_items_delete on public.vehicle_cost_items;
create policy vehicle_cost_items_delete on public.vehicle_cost_items
  for delete using (public.profitability_access(organisation_id));

drop policy if exists incident_fault_select on public.incident_fault;
create policy incident_fault_select on public.incident_fault
  for select using (public.profitability_access(organisation_id));
drop policy if exists incident_fault_insert on public.incident_fault;
create policy incident_fault_insert on public.incident_fault
  for insert with check (public.profitability_access(organisation_id));
drop policy if exists incident_fault_update on public.incident_fault;
create policy incident_fault_update on public.incident_fault
  for update using (public.profitability_access(organisation_id))
  with check (public.profitability_access(organisation_id));
drop policy if exists incident_fault_delete on public.incident_fault;
create policy incident_fault_delete on public.incident_fault
  for delete using (public.profitability_access(organisation_id));

revoke all on public.vehicle_cost_items from anon, authenticated;
revoke all on public.incident_fault from anon, authenticated;
grant select on public.vehicle_cost_items to authenticated;
grant select on public.incident_fault to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Validated admin writes
-- ---------------------------------------------------------------------------

create or replace function public.profitability_save_cost_item(
  p_organisation_id uuid,
  p_id uuid,
  p_vehicle_id uuid,
  p_kind text,
  p_name text,
  p_frequency text,
  p_amount numeric,
  p_start_date date,
  p_end_date date
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_name text := btrim(coalesce(p_name, ''));
begin
  if not public.profitability_access(p_organisation_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.vehicles v
     where v.id = p_vehicle_id and v.organisation_id = p_organisation_id and v.deleted_at is null
  ) then
    raise exception 'vehicle_not_in_organisation' using errcode = '22023';
  end if;
  if p_kind not in ('finance', 'insurance', 'custom') or p_frequency not in ('monthly', 'once_off') then
    raise exception 'invalid_cost_item' using errcode = '22023';
  end if;
  if p_kind = 'finance' then v_name := 'Vehicle finance'; end if;
  if p_kind = 'insurance' then v_name := 'Insurance'; end if;

  if p_id is null and p_kind = 'insurance' then
    select c.id into p_id from public.vehicle_cost_items c
     where c.vehicle_id = p_vehicle_id and c.kind = 'insurance';
  end if;

  if p_id is null then
    insert into public.vehicle_cost_items (
      organisation_id, vehicle_id, kind, name, frequency, amount, start_date, end_date, created_by, updated_by
    ) values (
      p_organisation_id, p_vehicle_id, p_kind, v_name,
      case when p_kind <> 'custom' then 'monthly' else p_frequency end,
      p_amount, p_start_date,
      case when p_kind = 'custom' and p_frequency = 'once_off' then null else p_end_date end,
      auth.uid(), auth.uid()
    ) returning id into v_id;
  else
    update public.vehicle_cost_items c set
      vehicle_id = p_vehicle_id, kind = p_kind, name = v_name,
      frequency = case when p_kind <> 'custom' then 'monthly' else p_frequency end,
      amount = p_amount, start_date = p_start_date,
      end_date = case when p_kind = 'custom' and p_frequency = 'once_off' then null else p_end_date end,
      updated_by = auth.uid()
     where c.id = p_id and c.organisation_id = p_organisation_id
    returning c.id into v_id;
    if v_id is null then
      raise exception 'cost_item_not_found' using errcode = '22023';
    end if;
  end if;

  perform public.write_audit_log(p_organisation_id, 'vehicle_cost.saved', 'vehicle', p_vehicle_id,
    jsonb_build_object('kind', p_kind));
  return v_id;
end;
$$;

create or replace function public.profitability_delete_cost_item(p_organisation_id uuid, p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_vehicle uuid;
begin
  if not public.profitability_access(p_organisation_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  delete from public.vehicle_cost_items
   where id = p_id and organisation_id = p_organisation_id
  returning vehicle_id into v_vehicle;
  if v_vehicle is null then
    raise exception 'cost_item_not_found' using errcode = '22023';
  end if;
  perform public.write_audit_log(p_organisation_id, 'vehicle_cost.removed', 'vehicle', v_vehicle, '{}'::jsonb);
end;
$$;

create or replace function public.profitability_set_incident_fault(
  p_organisation_id uuid,
  p_incident_id uuid,
  p_value text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.profitability_access(p_organisation_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_value is null or p_value not in ('yes', 'no', 'unknown') then
    raise exception 'invalid_fault' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.incidents i
     where i.id = p_incident_id and i.organisation_id = p_organisation_id and i.deleted_at is null
  ) then
    raise exception 'incident_not_in_organisation' using errcode = '22023';
  end if;
  insert into public.incident_fault (incident_id, organisation_id, driver_at_fault, set_by)
  values (p_incident_id, p_organisation_id, p_value, auth.uid())
  on conflict (incident_id) do update set driver_at_fault = excluded.driver_at_fault, set_by = auth.uid();
  perform public.write_audit_log(p_organisation_id, 'incident_fault.set', 'incident', p_incident_id,
    jsonb_build_object('driver_at_fault', p_value));
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Reads
-- ---------------------------------------------------------------------------

-- Per active vehicle, trips or not. Fuel counts ALL fill-ups for the vehicle (driverless too).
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
   order by v.name;
end;
$$;

-- Accident rows. cost_date = excess_paid_at, else the day it happened (SAST).
-- linked_bill_counted = the linked workshop bill is approved, on this vehicle and inside the
-- period, i.e. already counted as maintenance (so the excess must not be added again).
create or replace function public.profitability_incidents(
  p_organisation_id uuid,
  p_from date,
  p_to date
)
returns table (
  incident_id uuid,
  reference_code text,
  vehicle_id uuid,
  driver_id uuid,
  driver_name text,
  occurred_on date,
  excess_amount numeric,
  excess_paid boolean,
  cost_date date,
  driver_at_fault text,
  linked_bill_counted boolean
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.profitability_access(p_organisation_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'invalid_range' using errcode = '22023';
  end if;

  return query
  select i.id,
         i.reference_code::text,
         i.vehicle_id,
         i.driver_id,
         d.full_name::text,
         (i.occurred_at at time zone 'Africa/Johannesburg')::date,
         coalesce(f.excess_amount, 0)::numeric,
         coalesce(f.excess_paid, false),
         coalesce(f.excess_paid_at, (i.occurred_at at time zone 'Africa/Johannesburg')::date),
         coalesce(x.driver_at_fault, 'unknown')::text,
         exists (
           select 1 from public.workshop_bills wb
            where wb.id = f.workshop_bill_id
              and wb.organisation_id = p_organisation_id
              and wb.deleted_at is null
              and wb.status = 'approved'
              and wb.vehicle_id = i.vehicle_id
              and wb.bill_date between p_from and p_to
         )
    from public.incidents i
    left join public.incident_financials f on f.incident_id = i.id
    left join public.incident_fault x on x.incident_id = i.id
    left join public.drivers d on d.id = i.driver_id
   where i.organisation_id = p_organisation_id
     and i.deleted_at is null
     and (
       (i.occurred_at at time zone 'Africa/Johannesburg')::date between p_from and p_to
       or coalesce(f.excess_paid_at, (i.occurred_at at time zone 'Africa/Johannesburg')::date) between p_from and p_to
     )
   order by i.occurred_at desc;
end;
$$;

-- Driver-Vehicle aggregates (replaces the 00123 version).
--  * driverless fuel for a vehicle is allocated to its combinations by trip share
--  * no approved workshop bill in the period = R0 maintenance (known), never "missing"
drop function if exists public.profitability_rows(uuid, date, date, boolean);
create function public.profitability_rows(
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
   order by coalesce(r.revenue, 0) desc, d.full_name;
end;
$$;

revoke all on function public.profitability_save_cost_item(uuid, uuid, uuid, text, text, text, numeric, date, date) from public, anon;
revoke all on function public.profitability_delete_cost_item(uuid, uuid) from public, anon;
revoke all on function public.profitability_set_incident_fault(uuid, uuid, text) from public, anon;
revoke all on function public.profitability_vehicle_rows(uuid, date, date, boolean) from public, anon;
revoke all on function public.profitability_incidents(uuid, date, date) from public, anon;
revoke all on function public.profitability_rows(uuid, date, date, boolean) from public, anon;
grant execute on function public.profitability_save_cost_item(uuid, uuid, uuid, text, text, text, numeric, date, date) to authenticated;
grant execute on function public.profitability_delete_cost_item(uuid, uuid) to authenticated;
grant execute on function public.profitability_set_incident_fault(uuid, uuid, text) to authenticated;
grant execute on function public.profitability_vehicle_rows(uuid, date, date, boolean) to authenticated;
grant execute on function public.profitability_incidents(uuid, date, date) to authenticated;
grant execute on function public.profitability_rows(uuid, date, date, boolean) to authenticated;

commit;
