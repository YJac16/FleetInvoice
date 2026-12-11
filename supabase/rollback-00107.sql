-- =============================================================================
-- ROLLBACK: 00107_fuel_slips.sql
-- =============================================================================
-- Not applied to any remote database. Manual script, not part of the chain.
-- Restores the PRE-release live state:
--   * list_fuel_fillup_amounts and log_fuel_fillup = the exact 00103 bodies
--     (10-param log_fuel_fillup; the 12-param one is dropped, no overload);
--   * generate_weekly_fuel_invoice = the exact 00087 body, and EXECUTE for
--     authenticated again (the 00007 grant that 00107 revoked);
--   * drops the checklist / review / count / slip-path functions, the guard
--     and audit triggers, the fuel-slips storage policies, the
--     fuel_fillup_price_events table and the columns 00107 added.
-- Run rollback-00108 first (reverse order of apply).
-- Intended differences vs. the pre-release catalog:
--   * fuel_fillup_price_events rows are DROPPED with the table (export first
--     if the trail must be kept);
--   * money entered from slips stays in unit_price / total_amount (it is the
--     billing record; only the slip_* / review columns are dropped);
--   * the 'fuel-slips' bucket row is removed only when it holds no objects
--     (objects cannot be deleted directly; purge them via the Storage API).
-- =============================================================================

begin;

drop function if exists public.admin_review_fuel_fillup(uuid, uuid, numeric, text, date, numeric, numeric, text);
drop function if exists public.list_unpriced_fuel_fillups(uuid, uuid, date);

drop trigger if exists fuel_fillups_guard_slip_columns on public.fuel_fillups;
drop function if exists public.fuel_fillups_guard_slip_columns();
drop trigger if exists fuel_fillups_audit_price_events on public.fuel_fillups;
drop function if exists public.fuel_fillups_audit_price_events();

drop policy if exists fuel_slips_select on storage.objects;
drop policy if exists fuel_slips_insert on storage.objects;
drop policy if exists fuel_slips_update on storage.objects;
drop policy if exists fuel_slips_delete on storage.objects;
drop function if exists public.fuel_slip_path_allowed(text, boolean);
delete from storage.buckets b
where b.id = 'fuel-slips'
  and not exists (select 1 from storage.objects o where o.bucket_id = 'fuel-slips');

drop function if exists public.log_fuel_fillup(
  uuid, uuid, numeric, numeric, uuid, uuid, timestamptz, numeric, text, text, text, text
);
drop function if exists public.list_fuel_fillup_amounts(uuid);

-- 00103 bodies (verbatim)
create function public.list_fuel_fillup_amounts(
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

-- 00087 generate_weekly_fuel_invoice (verbatim)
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
    order by f.filled_at
  loop
    line_amount := coalesce(
      fill.total_amount,
      case when fill.unit_price is not null then round(fill.litres * fill.unit_price, 2) else 0 end
    );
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
      coalesce(fill.unit_price, 0),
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

grant execute on function public.generate_weekly_fuel_invoice(uuid, uuid, date) to authenticated;

drop function if exists public.count_unpriced_fuel_fillups(uuid, uuid, date, date);
drop function if exists public.raise_if_fuel_unpriced(uuid, uuid, timestamptz, timestamptz, text);
drop function if exists public.fuel_unpriced_items(uuid, uuid, timestamptz, timestamptz);

drop table if exists public.fuel_fillup_price_events;
drop function if exists public.fuel_fillup_price_events_append_only();

drop index if exists public.fuel_fillups_org_unpriced_idx;
drop index if exists public.fuel_fillups_reviewed_by_idx;
alter table public.fuel_fillups drop constraint if exists fuel_fillups_slip_amounts_positive;
alter table public.fuel_fillups drop constraint if exists fuel_fillups_slip_read_source_check;
alter table public.fuel_fillups drop constraint if exists fuel_fillups_price_source_check;
alter table public.fuel_fillups drop constraint if exists fuel_fillups_fuel_type_format;
alter table public.fuel_fillups
  drop column if exists price_status,
  drop column if exists reviewed_by,
  drop column if exists reviewed_at,
  drop column if exists slip_read_at,
  drop column if exists slip_read_source,
  drop column if exists slip_total,
  drop column if exists slip_price_per_litre,
  drop column if exists slip_litres,
  drop column if exists slip_photo_path,
  drop column if exists priced_at,
  drop column if exists price_source,
  drop column if exists fuel_type;

commit;
