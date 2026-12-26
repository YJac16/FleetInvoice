-- =============================================================================
-- 00103: fuel amounts are admin/manager/owner only (supersedes 00086 RPCs)
-- =============================================================================
-- PR #87 review blocker B1. Numbered 00103 because demo already uses
-- 00088-00102.
--
-- (a) list_fuel_fillup_amounts(p_organisation_id): the 00086 driver branch
--     (own rows via current_driver_id) is removed. Only is_platform_owner()
--     or organisation_admin / manager receive rows. Drivers, dispatchers,
--     supervisors and everyone else get no rows.
-- (b) log_fuel_fillup: a caller who is not platform owner, organisation_admin
--     or manager cannot persist p_unit_price (the call is refused if one is
--     passed) and the returned row always has unit_price, total_amount and
--     currency nulled for them, including the self driver. Admin/manager/
--     owner may still pass and receive amounts.
-- generate_weekly_fuel_invoice is untouched (admin/manager since 00085).
-- Idempotent: create or replace + revoke/grant only.
-- Not applied to any remote database from the PR; Engineering applies it.
-- Rollback: supabase/rollback-00103.sql (restores the 00086 bodies)
-- =============================================================================

begin;

create or replace function public.list_fuel_fillup_amounts(
  p_organisation_id uuid
)
returns table (
  id uuid,
  unit_price numeric,
  total_amount numeric,
  currency text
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
    select f.id, f.unit_price, f.total_amount, f.currency
    from public.fuel_fillups f
    where f.organisation_id = p_organisation_id
      and f.deleted_at is null;
  end if;
  -- drivers, dispatchers, supervisors and everyone else: no rows
end;
$$;

revoke all on function public.list_fuel_fillup_amounts(uuid) from public, anon;
grant execute on function public.list_fuel_fillup_amounts(uuid) to authenticated;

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
  p_notes text default null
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
  v_unit_price numeric;
  total numeric;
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

  -- Fuel cost is finance: only platform owner, organisation_admin and manager
  -- may record a price. The function is SECURITY DEFINER, so the 00104
  -- fuel_fillups trigger (current_user check) does not cover this path.
  is_finance := public.is_platform_owner()
    or public.has_org_role_names(
      p_organisation_id,
      array['organisation_admin', 'manager']
    );

  if p_unit_price is not null and not is_finance then
    raise exception 'Only an admin or manager can record a fuel price';
  end if;
  v_unit_price := case when is_finance then p_unit_price else null end;

  if p_litres is null or p_litres <= 0 then
    raise exception 'Litres must be positive';
  end if;
  if p_odometer_km is null or p_odometer_km < 0 then
    raise exception 'Odometer must be non-negative';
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

  total := case
    when v_unit_price is not null then round(p_litres * v_unit_price, 2)
    else null
  end;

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
    created_by
  )
  values (
    p_organisation_id,
    p_vehicle_id,
    driver,
    company,
    coalesce(p_filled_at, timezone('utc', now())),
    p_odometer_km,
    p_litres,
    v_unit_price,
    total,
    nullif(trim(p_station_name), ''),
    nullif(trim(p_notes), ''),
    auth.uid()
  )
  returning * into row;

  if not is_finance then
    row.unit_price := null;
    row.total_amount := null;
    row.currency := null;
  end if;

  return row;
end;
$$;

revoke all on function public.log_fuel_fillup(
  uuid, uuid, numeric, numeric, uuid, uuid, timestamptz, numeric, text, text
) from public, anon;
grant execute on function public.log_fuel_fillup(
  uuid, uuid, numeric, numeric, uuid, uuid, timestamptz, numeric, text, text
) to authenticated;

commit;
