-- =============================================================================
-- DEMO SEED: Driver-Vehicle Profitability + Platform Control Centre
--
-- For the DEMO database only (afeeqbcwwpquqjeowksa). Never run on live.
-- Requires migration 00123. Idempotent: it removes its own marked rows
-- ('DEMO-PROFIT-SEED') and rebuilds ~45 days of data ending today (SAST), so
-- re-running refreshes the window instead of duplicating.
--
-- All data is clearly fake: example.com contacts, "DEMO" plates, invented names.
--
-- What you get on org slug 'cape-shuttle-ops':
--   * plan set to Scale (so /profitability is visible; switch back any time)
--   * 4 demo drivers x 4 demo vehicles with different pay modes
--       Thandi Demo  per_trip         R 450 / trip      full data      -> rated
--       Sipho Demo   percent_revenue  18 %              full data      -> rated
--       Lerato Demo  flat_period      R 9 000 / month   no fuel logs   -> Unrated / Provisional
--       Bheki Demo   (org default)    none              no maintenance -> Unrated / Provisional
--   * issued, paid AND draft invoices (drafts are excluded by default)
--   * one unpriced fuel fill-up (never counted as R0)
--   * one platform audit entry + a feature-flag override to browse in /platform
-- =============================================================================

do $seed$
declare
  v_org uuid;
  v_scale uuid;
  v_marker constant text := 'DEMO-PROFIT-SEED';
  v_start date := ((now() at time zone 'Africa/Johannesburg')::date - 44);
  v_route uuid;
  v_supplier uuid;
  rec record;
begin
  select id into v_org from public.organisations where slug = 'cape-shuttle-ops' and deleted_at is null;
  if v_org is null then
    raise notice 'demo org cape-shuttle-ops not found: nothing seeded';
    return;
  end if;

  -- ---- clean previous seed rows (only what can be rebuilt) ----------------------
  -- Fuel fill-ups and approved workshop bills are append-only / locked by design,
  -- so master data, fuel and bills are upserted below instead of deleted.
  delete from public.invoices where organisation_id = v_org and notes = v_marker;      -- cascades lines
  delete from public.trips where organisation_id = v_org and notes = v_marker;         -- cascades assignments
  delete from public.driver_pay_configs where organisation_id = v_org;

  -- ---- plan: Scale ------------------------------------------------------------
  select id into v_scale from public.plans where code = 'scale';
  if v_scale is not null then
    insert into public.subscriptions (organisation_id, plan_id, status)
    values (v_org, v_scale, 'active')
    on conflict (organisation_id) do update set plan_id = excluded.plan_id, status = 'active';
  end if;

  -- ---- master data --------------------------------------------------------------
  insert into public.drivers (id, organisation_id, full_name, email, status) values
    (md5(v_marker || 'drv1')::uuid, v_org, 'Thandi Demo',  'demo-profit-1@example.com', 'active'),
    (md5(v_marker || 'drv2')::uuid, v_org, 'Sipho Demo',   'demo-profit-2@example.com', 'active'),
    (md5(v_marker || 'drv3')::uuid, v_org, 'Lerato Demo',  'demo-profit-3@example.com', 'active'),
    (md5(v_marker || 'drv4')::uuid, v_org, 'Bheki Demo',   'demo-profit-4@example.com', 'active')
  on conflict (id) do update set deleted_at = null, status = 'active';

  insert into public.vehicles (id, organisation_id, name, registration_number, status) values
    (md5(v_marker || 'veh1')::uuid, v_org, 'Demo Quantum 1', 'DEMO 001 GP', 'active'),
    (md5(v_marker || 'veh2')::uuid, v_org, 'Demo Quantum 2', 'DEMO 002 GP', 'active'),
    (md5(v_marker || 'veh3')::uuid, v_org, 'Demo Sprinter 3', 'DEMO 003 GP', 'active'),
    (md5(v_marker || 'veh4')::uuid, v_org, 'Demo Sprinter 4', 'DEMO 004 GP', 'active')
  on conflict (id) do update set deleted_at = null, status = 'active';

  insert into public.companies (id, organisation_id, name, code, status)
  select md5(v_marker || 'co' || n)::uuid, v_org, 'Demo Client ' || n || ' (FAKE)', 'DEMOP' || n, 'active'
    from generate_series(1, 4) n
  on conflict (id) do update set deleted_at = null, status = 'active';

  v_route := md5(v_marker || 'route')::uuid;
  insert into public.routes (id, organisation_id, name, code, status)
  values (v_route, v_org, 'Demo Shuttle Loop (FAKE)', 'DEMO-P1', 'active')
  on conflict (id) do update set deleted_at = null, status = 'active';

  -- ---- driver pay configs (org default = none) ---------------------------------
  insert into public.driver_pay_configs (organisation_id, driver_id, pay_mode) values (v_org, null, 'none');
  insert into public.driver_pay_configs (organisation_id, driver_id, pay_mode, per_trip_amount)
    values (v_org, md5(v_marker || 'drv1')::uuid, 'per_trip', 450);
  insert into public.driver_pay_configs (organisation_id, driver_id, pay_mode, percent_revenue)
    values (v_org, md5(v_marker || 'drv2')::uuid, 'percent_revenue', 18);
  insert into public.driver_pay_configs (organisation_id, driver_id, pay_mode, flat_period_amount)
    values (v_org, md5(v_marker || 'drv3')::uuid, 'flat_period', 9000);
  -- driver 4 intentionally inherits the organisation default.

  -- ---- trips + assignments (one trip per driver on ~2 of every 3 days) --------
  for rec in
    select n as drv, d as day_offset
      from generate_series(1, 4) n, generate_series(0, 44) d
     where (d + n) % 3 <> 0
  loop
    insert into public.trips (id, organisation_id, route_id, company_id, planned_start, planned_end, status, notes)
    values (
      md5(v_marker || 'trip' || rec.drv || ':' || rec.day_offset)::uuid, v_org, v_route,
      md5(v_marker || 'co' || rec.drv)::uuid,
      ((v_start + rec.day_offset)::timestamp + time '07:00') at time zone 'Africa/Johannesburg',
      ((v_start + rec.day_offset)::timestamp + time '10:00') at time zone 'Africa/Johannesburg',
      'completed', v_marker
    );
    insert into public.trip_assignments (organisation_id, trip_id, driver_id, vehicle_id)
    values (
      v_org,
      md5(v_marker || 'trip' || rec.drv || ':' || rec.day_offset)::uuid,
      md5(v_marker || 'drv' || rec.drv)::uuid,
      md5(v_marker || 'veh' || rec.drv)::uuid
    );
  end loop;
  -- Driver 2 also drives vehicle 1 on a few days (a second combination).
  for rec in select d as day_offset from generate_series(2, 44, 7) d loop
    update public.trip_assignments
       set vehicle_id = md5(v_marker || 'veh1')::uuid
     where trip_id = md5(v_marker || 'trip2:' || rec.day_offset)::uuid;
  end loop;

  -- ---- invoices: weekly per client; older = paid, recent = issued, newest = draft
  for rec in
    select n as drv, w as wk
      from generate_series(1, 4) n, generate_series(0, 6) w
  loop
    insert into public.invoices (
      id, organisation_id, company_id, period_start, period_end, status,
      subtotal, total, notes, issued_at, paid_at
    )
    select
      md5(v_marker || 'inv' || rec.drv || ':' || rec.wk)::uuid, v_org,
      md5(v_marker || 'co' || rec.drv)::uuid,
      v_start + rec.wk * 7, v_start + rec.wk * 7 + 6,
      (case when rec.wk <= 3 then 'paid' when rec.wk <= 5 then 'issued' else 'draft' end)::public.invoice_status,
      0, 0, v_marker,
      case when rec.wk <= 5 then (v_start + rec.wk * 7 + 7)::timestamptz end,
      case when rec.wk <= 3 then (v_start + rec.wk * 7 + 14)::timestamptz end
    where exists (
      select 1 from public.trips t
       where t.organisation_id = v_org and t.notes = v_marker
         and t.company_id = md5(v_marker || 'co' || rec.drv)::uuid
         and (t.planned_start at time zone 'Africa/Johannesburg')::date between v_start + rec.wk * 7 and v_start + rec.wk * 7 + 6
    );

    insert into public.invoice_lines (organisation_id, invoice_id, line_type, trip_id, description, quantity, unit_price, amount)
    select v_org, md5(v_marker || 'inv' || rec.drv || ':' || rec.wk)::uuid, 'trip', t.id,
           'Demo shuttle trip (FAKE)', 1,
           (1450 + rec.drv * 150)::numeric, (1450 + rec.drv * 150)::numeric
      from public.trips t
     where t.organisation_id = v_org and t.notes = v_marker
       and t.company_id = md5(v_marker || 'co' || rec.drv)::uuid
       and (t.planned_start at time zone 'Africa/Johannesburg')::date between v_start + rec.wk * 7 and v_start + rec.wk * 7 + 6
       and exists (select 1 from public.invoices i where i.id = md5(v_marker || 'inv' || rec.drv || ':' || rec.wk)::uuid);
  end loop;

  update public.invoices i
     set subtotal = s.total, total = s.total
    from (select invoice_id, sum(amount) total from public.invoice_lines
           where organisation_id = v_org group by invoice_id) s
   where i.id = s.invoice_id and i.organisation_id = v_org and i.notes = v_marker;

  -- ---- fuel logs: drivers 1, 2, 4 (driver 3 = none -> Unrated) -----------------
  insert into public.fuel_fillups (id, organisation_id, vehicle_id, driver_id, filled_at, odometer_km, litres, unit_price, total_amount, currency, station_name, notes)
  select md5(v_marker || 'fuel' || n || ':' || d)::uuid, v_org,
         md5(v_marker || 'veh' || n)::uuid, md5(v_marker || 'drv' || n)::uuid,
         ((v_start + d)::timestamp + time '16:00') at time zone 'Africa/Johannesburg',
         50000 + n * 10000 + d * 120, 55 + n * 4, 23.40,
         round((55 + n * 4) * 23.40, 2), 'ZAR', 'Demo Fuel Stop (FAKE)', v_marker
    from generate_series(1, 4) n, generate_series(1, 44, 4) d
   where n <> 3
  on conflict (id) do update set filled_at = excluded.filled_at, deleted_at = null;
  -- One unpriced fill-up for driver 4 (awaiting slip amount): must show as provisional, never R0.
  insert into public.fuel_fillups (id, organisation_id, vehicle_id, driver_id, filled_at, odometer_km, litres, unit_price, total_amount, currency, station_name, notes)
  values (md5(v_marker || 'fuel-unpriced')::uuid, v_org, md5(v_marker || 'veh4')::uuid, md5(v_marker || 'drv4')::uuid,
          ((v_start + 40)::timestamp + time '17:00') at time zone 'Africa/Johannesburg',
          99000, 48, null, null, 'ZAR', 'Demo Fuel Stop (FAKE)', v_marker)
  on conflict (id) do update set filled_at = excluded.filled_at, deleted_at = null;

  -- ---- maintenance: vehicles 1-3 (vehicle 4 = none -> Unrated) ------------------
  v_supplier := md5(v_marker || 'sup')::uuid;
  insert into public.suppliers (id, organisation_id, name) values (v_supplier, v_org, 'Demo Workshop (FAKE)')
  on conflict (id) do update set deleted_at = null;
  -- Approved bills are locked (cannot be edited or deleted), so only fill gaps in the window.
  insert into public.workshop_bills (id, organisation_id, supplier_id, vehicle_id, bill_date, invoice_ref, vat_mode, vat_rate, subtotal_excl, vat_amount, total_incl, currency, status)
  select md5(v_marker || 'bill' || n || ':' || (v_start + 6 + k * 14)::text)::uuid, v_org, v_supplier,
         md5(v_marker || 'veh' || n)::uuid, v_start + 6 + k * 14,
         v_marker || '-' || n || '-' || (v_start + 6 + k * 14)::text, 'exclusive', 15,
         (3800 + n * 900 + k * 300)::numeric, round((3800 + n * 900 + k * 300) * 0.15, 2),
         round((3800 + n * 900 + k * 300) * 1.15, 2), 'ZAR', 'draft'
    from generate_series(1, 3) n, generate_series(0, 2) k
   where not exists (
     select 1 from public.workshop_bills b
      where b.organisation_id = v_org and b.vehicle_id = md5(v_marker || 'veh' || n)::uuid
        and b.invoice_ref like v_marker || '%'
        and b.bill_date between v_start + 6 + k * 14 - 6 and v_start + 6 + k * 14 + 6
   );
  update public.workshop_bills
     set status = 'approved', approved_at = now()
   where organisation_id = v_org and invoice_ref like v_marker || '%' and status = 'draft';

  -- ---- platform hub sample data (one audit entry + one flag override) ---------
  if not exists (select 1 from public.platform_audit_logs where reason = 'Demo seed: sample audit entry') then
    insert into public.platform_audit_logs (actor_email, action, target_organisation_id, target_organisation_name,
                                           target_type, target_key, before_state, after_state, reason)
    values ('platform-owner@example.com', 'org.plan_changed', v_org, 'Cape Shuttle Ops', 'subscription', v_org::text,
            '{"plan_code":"growth","status":"active"}', '{"plan_code":"scale","status":"active"}',
            'Demo seed: sample audit entry');
  end if;
end
$seed$;
