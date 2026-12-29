-- =============================================================================
-- DEMO SEED: per-vehicle costs and profit (needs migrations 00123 + 00126)
--
-- For the DEMO database only. Never run on live. Fake data only, org slug
-- 'cape-shuttle-ops' only. Own marker 'DEMO-VEHCOST-SEED': every run first removes
-- the rows it created (trips, invoices, cost items, accidents) and rebuilds them,
-- so re-running never duplicates. Fuel fill-ups and approved workshop bills are
-- append-only / locked by design, so those are upserted by fixed id instead.
--
-- Dates are FIXED around today = 29 Dec 2026, with dated rows in BOTH December 2026
-- and January 2027, and monthly costs active across both, so the dashboard card and
-- /profitability show meaningful numbers whichever month is open.
--
-- Vehicles (all "Cost Demo ..."):
--   A  financed             R 8 500/month finance (2025-06 .. 2028-05) + insurance; at-fault accident in Jan
--   B  paid off             finance ended 2026-11-30 (counts nothing now) + insurance + tracker;
--                           Dec accident, excess paid, driver NOT at fault -> vehicle cost only
--   C  workshop + accident  R 14 000 approved bill linked to a paid-excess accident:
--                           the excess is NOT added again (no double count); once-off licence + monthly tolls
--   D  driverless fuel      half its fill-ups have no driver; no workshop bill in December (R0, still rated)
--   E  no trips             finance + insurance only -> a loss, listed despite zero trips
--
-- ROLLBACK (run to remove everything this seed created):
--   delete from public.invoices where notes = 'DEMO-VEHCOST-SEED';
--   delete from public.trips where notes = 'DEMO-VEHCOST-SEED';
--   delete from public.incidents where reference_code like 'DEMO-VEHCOST-%';
--   delete from public.vehicle_cost_items where vehicle_id in
--     (select id from public.vehicles where registration_number like 'VCDEMO %');
--   delete from public.driver_pay_configs where driver_id in
--     (select id from public.drivers where email like 'demo-vehcost-%@example.com');
--   update public.fuel_fillups set deleted_at = now() where notes = 'DEMO-VEHCOST-SEED';
--   -- (approved bills / fuel price events are locked by design and stay; the vehicles
--   --  and drivers can be retired in the UI if the demo should lose them entirely)
-- =============================================================================

do $seed$
declare
  v_org uuid;
  v_scale uuid;
  v_marker constant text := 'DEMO-VEHCOST-SEED';
  v_route uuid;
  v_supplier uuid;
  v_user uuid;
  v_veh uuid;
  v_bill uuid;
  rec record;
begin
  select id into v_org from public.organisations where slug = 'cape-shuttle-ops' and deleted_at is null;
  if v_org is null then
    raise notice 'demo org cape-shuttle-ops not found: nothing seeded';
    return;
  end if;

  -- ---- clean what this seed created (rebuildable rows only) -------------------
  delete from public.invoices where organisation_id = v_org and notes = v_marker;       -- cascades lines
  delete from public.trips where organisation_id = v_org and notes = v_marker;          -- cascades assignments
  delete from public.incidents where organisation_id = v_org and reference_code like 'DEMO-VEHCOST-%'; -- cascades financials + fault
  delete from public.vehicle_cost_items
   where organisation_id = v_org
     and vehicle_id in (select id from public.vehicles where organisation_id = v_org and registration_number like 'VCDEMO %');

  -- ---- plan: Scale ------------------------------------------------------------
  select id into v_scale from public.plans where code = 'scale';
  if v_scale is not null then
    insert into public.subscriptions (organisation_id, plan_id, status)
    values (v_org, v_scale, 'active')
    on conflict (organisation_id) do update set plan_id = excluded.plan_id, status = 'active';
  end if;

  -- ---- master data -------------------------------------------------------------
  insert into public.drivers (id, organisation_id, full_name, email, status) values
    (md5(v_marker || 'drv1')::uuid, v_org, 'Naledi CostDemo', 'demo-vehcost-1@example.com', 'active'),
    (md5(v_marker || 'drv2')::uuid, v_org, 'Pieter CostDemo', 'demo-vehcost-2@example.com', 'active'),
    (md5(v_marker || 'drv3')::uuid, v_org, 'Zanele CostDemo', 'demo-vehcost-3@example.com', 'active')
  on conflict (id) do update set deleted_at = null, status = 'active';

  insert into public.vehicles (id, organisation_id, name, registration_number, status) values
    (md5(v_marker || 'veh1')::uuid, v_org, 'Cost Demo A (financed)',      'VCDEMO 001 GP', 'active'),
    (md5(v_marker || 'veh2')::uuid, v_org, 'Cost Demo B (paid off)',      'VCDEMO 002 GP', 'active'),
    (md5(v_marker || 'veh3')::uuid, v_org, 'Cost Demo C (accident+bill)', 'VCDEMO 003 GP', 'active'),
    (md5(v_marker || 'veh4')::uuid, v_org, 'Cost Demo D (driverless fuel)','VCDEMO 004 GP', 'active'),
    (md5(v_marker || 'veh5')::uuid, v_org, 'Cost Demo E (no trips)',      'VCDEMO 005 GP', 'active')
  on conflict (id) do update set deleted_at = null, status = 'active';

  insert into public.companies (id, organisation_id, name, code, status)
  select md5(v_marker || 'co' || n)::uuid, v_org, 'Cost Demo Client ' || n || ' (FAKE)', 'DEMOV' || n, 'active'
    from generate_series(1, 4) n
  on conflict (id) do update set deleted_at = null, status = 'active';

  v_route := md5(v_marker || 'route')::uuid;
  insert into public.routes (id, organisation_id, name, code, status)
  values (v_route, v_org, 'Cost Demo Loop (FAKE)', 'DEMO-V1', 'active')
  on conflict (id) do update set deleted_at = null, status = 'active';

  -- ---- driver pay -------------------------------------------------------------
  insert into public.driver_pay_configs (organisation_id, driver_id, pay_mode, per_trip_amount)
    values (v_org, md5(v_marker || 'drv1')::uuid, 'per_trip', 400)
    on conflict (organisation_id, driver_id) where driver_id is not null
    do update set pay_mode = 'per_trip', per_trip_amount = 400, percent_revenue = null, flat_period_amount = null;
  insert into public.driver_pay_configs (organisation_id, driver_id, pay_mode, percent_revenue)
    values (v_org, md5(v_marker || 'drv2')::uuid, 'percent_revenue', 15)
    on conflict (organisation_id, driver_id) where driver_id is not null
    do update set pay_mode = 'percent_revenue', percent_revenue = 15, per_trip_amount = null, flat_period_amount = null;
  insert into public.driver_pay_configs (organisation_id, driver_id, pay_mode)
    values (v_org, md5(v_marker || 'drv3')::uuid, 'none')
    on conflict (organisation_id, driver_id) where driver_id is not null
    do update set pay_mode = 'none', per_trip_amount = null, percent_revenue = null, flat_period_amount = null;

  -- ---- trips: vehicles A-D, every second day, Dec 2026 (done) and Jan 2027 (planned) ---
  -- vehicle -> driver: A=1, B=2, C=3, D=1 on odd days / 3 on even days (a second driver on D)
  for rec in
    select n as veh, d::date as day
      from generate_series(1, 4) n,
           generate_series(date '2026-12-01', date '2027-01-31', interval '1 day') d
     where (extract(day from d)::int + n) % 2 = 0
       and not (d::date between date '2026-12-29' and date '2026-12-31')  -- nothing yet "today"+
  loop
    insert into public.trips (id, organisation_id, route_id, company_id, planned_start, planned_end, status, notes)
    values (
      md5(v_marker || 'trip' || rec.veh || ':' || rec.day)::uuid, v_org, v_route,
      md5(v_marker || 'co' || rec.veh)::uuid,
      (rec.day::timestamp + time '07:00') at time zone 'Africa/Johannesburg',
      (rec.day::timestamp + time '10:00') at time zone 'Africa/Johannesburg',
      (case when rec.day <= date '2026-12-28' then 'completed' else 'planned' end)::public.trip_status,
      v_marker
    );
    insert into public.trip_assignments (organisation_id, trip_id, driver_id, vehicle_id)
    values (
      v_org,
      md5(v_marker || 'trip' || rec.veh || ':' || rec.day)::uuid,
      md5(v_marker || 'drv' || case when rec.veh = 4 and extract(day from rec.day)::int % 2 = 0 then 3 else (case rec.veh when 1 then 1 when 2 then 2 when 3 then 3 else 1 end) end)::uuid,
      md5(v_marker || 'veh' || rec.veh)::uuid
    );
  end loop;

  -- ---- invoices: one per client per month, lines for that month's trips -------------
  for rec in
    select n as veh, m::date as month_start
      from generate_series(1, 4) n,
           generate_series(date '2026-12-01', date '2027-01-01', interval '1 month') m
  loop
    insert into public.invoices (
      id, organisation_id, company_id, period_start, period_end, status,
      subtotal, total, notes, issued_at, paid_at
    )
    select
      md5(v_marker || 'inv' || rec.veh || ':' || rec.month_start)::uuid, v_org,
      md5(v_marker || 'co' || rec.veh)::uuid,
      rec.month_start, (rec.month_start + interval '1 month - 1 day')::date,
      (case when rec.month_start = date '2026-12-01' and rec.veh <= 2 then 'paid' else 'issued' end)::public.invoice_status,
      0, 0, v_marker,
      (rec.month_start + interval '1 month')::timestamptz,
      case when rec.month_start = date '2026-12-01' and rec.veh <= 2 then (rec.month_start + interval '1 month 5 days')::timestamptz end
    where exists (
      select 1 from public.trips t
       where t.organisation_id = v_org and t.notes = v_marker
         and t.company_id = md5(v_marker || 'co' || rec.veh)::uuid
         and date_trunc('month', t.planned_start at time zone 'Africa/Johannesburg')::date = rec.month_start
    );

    insert into public.invoice_lines (organisation_id, invoice_id, line_type, trip_id, description, quantity, unit_price, amount)
    select v_org, md5(v_marker || 'inv' || rec.veh || ':' || rec.month_start)::uuid, 'trip', t.id,
           'Cost demo shuttle trip (FAKE)', 1,
           (1500 + rec.veh * 120)::numeric, (1500 + rec.veh * 120)::numeric
      from public.trips t
     where t.organisation_id = v_org and t.notes = v_marker
       and t.company_id = md5(v_marker || 'co' || rec.veh)::uuid
       and date_trunc('month', t.planned_start at time zone 'Africa/Johannesburg')::date = rec.month_start
       and exists (select 1 from public.invoices i where i.id = md5(v_marker || 'inv' || rec.veh || ':' || rec.month_start)::uuid);
  end loop;

  update public.invoices i
     set subtotal = s.total, total = s.total
    from (select invoice_id, sum(amount) total from public.invoice_lines
           where organisation_id = v_org group by invoice_id) s
   where i.id = s.invoice_id and i.organisation_id = v_org and i.notes = v_marker;

  -- ---- fuel: every 4th day in both months; vehicle D and every 3rd fill-up of A are driverless ----
  insert into public.fuel_fillups (id, organisation_id, vehicle_id, driver_id, filled_at, odometer_km, litres, unit_price, total_amount, currency, station_name, notes)
  select md5(v_marker || 'fuel' || n || ':' || d::date)::uuid, v_org,
         md5(v_marker || 'veh' || n)::uuid,
         case
           when n = 4 then null
           when n = 1 and (extract(day from d)::int / 4) % 3 = 0 then null
           else md5(v_marker || 'drv' || (case n when 1 then 1 when 2 then 2 else 3 end))::uuid
         end,
         (d::date::timestamp + time '16:00') at time zone 'Africa/Johannesburg',
         60000 + n * 9000 + (d::date - date '2026-12-01') * 110, 58 + n * 3, 23.40,
         round((58 + n * 3) * 23.40, 2), 'ZAR', 'Cost Demo Fuel Stop (FAKE)', v_marker
    from generate_series(1, 4) n,
         generate_series(date '2026-12-02', date '2027-01-30', interval '4 days') d
   where d::date not between date '2026-12-29' and date '2026-12-31'
  on conflict (id) do update set filled_at = excluded.filled_at, deleted_at = null;

  -- ---- maintenance (approved bills are locked: inserted once, never rewritten) ----------
  v_supplier := md5(v_marker || 'sup')::uuid;
  insert into public.suppliers (id, organisation_id, name) values (v_supplier, v_org, 'Cost Demo Workshop (FAKE)')
  on conflict (id) do update set deleted_at = null;

  for rec in
    select * from (values
      (1, date '2026-12-08', 2800), (1, date '2027-01-14', 3100),
      (2, date '2026-12-18', 1900), (2, date '2027-01-20', 2400),
      (3, date '2026-12-18', 14000),
      (4, date '2027-01-09', 1200)   -- vehicle D: NO bill in December (R0 maintenance, still rated)
    ) as b(veh, bill_date, amount)
  loop
    v_bill := md5(v_marker || 'bill' || rec.veh || ':' || rec.bill_date)::uuid;
    insert into public.workshop_bills (id, organisation_id, supplier_id, vehicle_id, bill_date, invoice_ref, vat_mode, vat_rate,
                                       subtotal_excl, vat_amount, total_incl, currency, status)
    values (v_bill, v_org, v_supplier, md5(v_marker || 'veh' || rec.veh)::uuid, rec.bill_date,
            v_marker || '-' || rec.veh || '-' || rec.bill_date, 'exclusive', 15,
            rec.amount, round(rec.amount * 0.15, 2), round(rec.amount * 1.15, 2), 'ZAR', 'draft')
    on conflict (id) do nothing;
  end loop;
  update public.workshop_bills
     set status = 'approved', approved_at = now()
   where organisation_id = v_org and invoice_ref like v_marker || '%' and status = 'draft';

  -- ---- cost items -------------------------------------------------------------------
  insert into public.vehicle_cost_items (organisation_id, vehicle_id, kind, name, frequency, amount, start_date, end_date) values
    -- A: financed, still paying
    (v_org, md5(v_marker || 'veh1')::uuid, 'finance',   'Vehicle finance', 'monthly', 8500, date '2025-06-01', date '2028-05-31'),
    (v_org, md5(v_marker || 'veh1')::uuid, 'insurance', 'Insurance',       'monthly', 1900, null, null),
    -- B: paid off (last instalment 30 Nov 2026) -> counts nothing in Dec / Jan
    (v_org, md5(v_marker || 'veh2')::uuid, 'finance',   'Vehicle finance', 'monthly', 7200, date '2022-03-01', date '2026-11-30'),
    (v_org, md5(v_marker || 'veh2')::uuid, 'insurance', 'Insurance',       'monthly', 1650, null, null),
    (v_org, md5(v_marker || 'veh2')::uuid, 'custom',    'Tracker',         'monthly',  250, date '2024-01-01', null),
    -- C: insurance, monthly tolls, once-off licence (Dec)
    (v_org, md5(v_marker || 'veh3')::uuid, 'insurance', 'Insurance',       'monthly', 1400, null, null),
    (v_org, md5(v_marker || 'veh3')::uuid, 'custom',    'Tolls (e-tag)',   'monthly',  600, date '2026-01-01', null),
    (v_org, md5(v_marker || 'veh3')::uuid, 'custom',    'Licence renewal', 'once_off', 1150, date '2026-12-15', null),
    -- D: insurance + once-off tracker install (Jan)
    (v_org, md5(v_marker || 'veh4')::uuid, 'insurance', 'Insurance',       'monthly', 1500, null, null),
    (v_org, md5(v_marker || 'veh4')::uuid, 'custom',    'Tracker install', 'once_off',  480, date '2027-01-06', null),
    -- E: no trips, still carries finance + insurance
    (v_org, md5(v_marker || 'veh5')::uuid, 'finance',   'Vehicle finance', 'monthly', 6400, date '2025-09-01', date '2027-08-31'),
    (v_org, md5(v_marker || 'veh5')::uuid, 'insurance', 'Insurance',       'monthly', 1300, null, null);

  -- ---- accidents (need a reporting user; skipped with a notice if the demo has none) ---------
  select m.user_id into v_user from public.organisation_members m
   where m.organisation_id = v_org and m.status = 'active' order by m.created_at limit 1;
  if v_user is null then
    select u.id into v_user from auth.users u order by u.created_at limit 1;
  end if;

  if v_user is null then
    raise notice 'no user to report incidents as: accident rows skipped';
  else
    -- 1. Vehicle B, 9 Dec: excess R4 500 paid 11 Dec, driver NOT at fault -> vehicle cost only
    insert into public.incidents (id, organisation_id, reference_code, driver_id, vehicle_id, reported_by, occurred_at, description)
    values (md5(v_marker || 'inc1')::uuid, v_org, 'DEMO-VEHCOST-0001', md5(v_marker || 'drv2')::uuid,
            md5(v_marker || 'veh2')::uuid, v_user, timestamptz '2026-12-09 10:30+02', 'Cost demo: rear-ended at a robot (FAKE)');
    insert into public.incident_financials (incident_id, organisation_id, excess_amount, excess_paid, excess_paid_at)
    values (md5(v_marker || 'inc1')::uuid, v_org, 4500, true, date '2026-12-11');
    insert into public.incident_fault (incident_id, organisation_id, driver_at_fault)
    values (md5(v_marker || 'inc1')::uuid, v_org, 'no');

    -- 2. Vehicle C, 14 Dec: excess R3 000 paid, LINKED to the R14 000 approved workshop bill
    --    (already maintenance) -> accident adds nothing, no double count
    insert into public.incidents (id, organisation_id, reference_code, driver_id, vehicle_id, reported_by, occurred_at, description)
    values (md5(v_marker || 'inc2')::uuid, v_org, 'DEMO-VEHCOST-0002', md5(v_marker || 'drv3')::uuid,
            md5(v_marker || 'veh3')::uuid, v_user, timestamptz '2026-12-14 15:10+02', 'Cost demo: parking-lot collision, repaired under claim (FAKE)');
    insert into public.incident_financials (incident_id, organisation_id, excess_amount, excess_paid, excess_paid_at, workshop_bill_id)
    values (md5(v_marker || 'inc2')::uuid, v_org, 3000, true, date '2026-12-16',
            md5(v_marker || 'bill3:2026-12-18')::uuid);
    insert into public.incident_fault (incident_id, organisation_id, driver_at_fault)
    values (md5(v_marker || 'inc2')::uuid, v_org, 'yes');

    -- 3. Vehicle A, 8 Jan: excess R2 500 paid 10 Jan, driver AT fault (no fault row elsewhere = unknown)
    insert into public.incidents (id, organisation_id, reference_code, driver_id, vehicle_id, reported_by, occurred_at, description)
    values (md5(v_marker || 'inc3')::uuid, v_org, 'DEMO-VEHCOST-0003', md5(v_marker || 'drv1')::uuid,
            md5(v_marker || 'veh1')::uuid, v_user, timestamptz '2027-01-08 08:45+02', 'Cost demo: reversed into a bollard (FAKE)');
    insert into public.incident_financials (incident_id, organisation_id, excess_amount, excess_paid, excess_paid_at)
    values (md5(v_marker || 'inc3')::uuid, v_org, 2500, true, date '2027-01-10');
    insert into public.incident_fault (incident_id, organisation_id, driver_at_fault)
    values (md5(v_marker || 'inc3')::uuid, v_org, 'yes');
  end if;
end
$seed$;
