-- Rollback for 00127 (Uber / Taxi Rental Fleet, Phase 1). Preview / demo only. Undoes ONLY 00127;
-- 00123 / 00126 objects stay exactly as 00126 left them. Test on a local throwaway Postgres.
--
-- Everything rental is deleted, including the ledger (append-only protects against client edits, not
-- against dropping the tables). Take a dump first if the demo data matters.
-- Storage: if bucket 'rental-files' holds files on a hosted project, empty it through the Storage API
-- first; the bucket row is only removed here when it holds no objects.
begin;

-- 1. 00126 profitability functions restored verbatim (without the rental filter).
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
   order by coalesce(r.revenue, 0) desc, d.full_name;
end;
$$;

revoke all on function public.profitability_vehicle_rows(uuid, date, date, boolean) from public, anon;
revoke all on function public.profitability_rows(uuid, date, date, boolean) from public, anon;
grant execute on function public.profitability_vehicle_rows(uuid, date, date, boolean) to authenticated;
grant execute on function public.profitability_rows(uuid, date, date, boolean) to authenticated;

-- 2. Trip guard, storage policy and bucket.
drop trigger if exists rental_block_trip_assignment on public.trip_assignments;
drop policy if exists rental_files_storage_select on storage.objects;
delete from storage.buckets b
 where b.id = 'rental-files' and not exists (select 1 from storage.objects o where o.bucket_id = 'rental-files');

-- 3. Every rental_* function (signatures vary, so find them in the catalog).
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname like 'rental\_%'
  loop
    execute format('drop function if exists %s cascade', f.sig);
  end loop;
end $$;

-- 4. Tables (children first; the append-only triggers go with them).
drop table if exists
  public.rental_checkin_photos, public.rental_checkins, public.rental_token_failures, public.rental_checkin_tokens,
  public.rental_deactivations, public.rental_impoundments, public.rental_fines, public.rental_closed_debts,
  public.rental_allocations, public.rental_payments, public.rental_ledger, public.rental_handover_photos,
  public.rental_handovers, public.rental_rent_reductions, public.rental_agreement_drivers, public.rental_agreements,
  public.rental_insurance_drivers, public.rental_insurance_cover, public.rental_compliance_items,
  public.rental_driver_profiles, public.rental_vehicle_status_log, public.rental_vehicle_profiles, public.rental_settings
  cascade;

-- 5. Fleet label columns.
drop index if exists public.vehicles_org_fleet_label_idx;
drop index if exists public.drivers_org_fleet_label_idx;
alter table public.vehicles drop constraint if exists vehicles_fleet_label_check;
alter table public.drivers drop constraint if exists drivers_fleet_label_check;
alter table public.vehicles drop column if exists fleet_label;
alter table public.drivers drop column if exists fleet_label;

-- 6. Feature flag.
delete from public.platform_feature_flag_overrides where flag_key = 'rental_fleet_module';
delete from public.platform_feature_flags where key = 'rental_fleet_module';

commit;
