-- Rollback for 00126 (vehicle costs). Preview/demo only. Test on a local throwaway Postgres.
-- Drops the new tables and functions and restores the 00123 profitability_rows().
begin;

drop function if exists public.profitability_save_cost_item(uuid, uuid, uuid, text, text, text, numeric, date, date);
drop function if exists public.profitability_delete_cost_item(uuid, uuid);
drop function if exists public.profitability_set_incident_fault(uuid, uuid, text);
drop function if exists public.profitability_vehicle_rows(uuid, date, date, boolean);
drop function if exists public.profitability_incidents(uuid, date, date);
drop table if exists public.vehicle_cost_items;
drop table if exists public.incident_fault;

drop function if exists public.profitability_rows(uuid, date, date, boolean);

-- 00123 definition restored verbatim:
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
           coalesce(r.trips, 0) as trips,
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
         f.cost::numeric,
         coalesce(f.recs, 0)::int,
         coalesce(f.unpriced, 0)::int,
         case when m.recs is null then null else round(m.cost * s.share, 2) end::numeric,
         coalesce(m.recs, 0)::int
    from combos c
    join public.drivers d on d.id = c.driver_id
    join public.vehicles v on v.id = c.vehicle_id
    join shares s on s.driver_id = c.driver_id and s.vehicle_id = c.vehicle_id
    left join rev r on r.driver_id = c.driver_id and r.vehicle_id = c.vehicle_id
    left join fuel f on f.driver_id = c.driver_id and f.vehicle_id = c.vehicle_id
    left join maint m on m.vehicle_id = c.vehicle_id
   order by coalesce(r.revenue, 0) desc, d.full_name;
end;
$$;

revoke all on function public.profitability_rows(uuid, date, date, boolean) from public, anon;
grant execute on function public.profitability_rows(uuid, date, date, boolean) to authenticated;

commit;
