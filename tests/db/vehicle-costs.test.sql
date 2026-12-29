-- Role-isolation + data test for migration 00126 (local throwaway DB only).
-- Run: sudo -u postgres psql -d workops_audit -v ON_ERROR_STOP=1 -f tests/db/vehicle-costs.test.sql
-- Needs 00123 + 00126 and supabase/seeds/demo_vehicle_costs.sql applied. Rolls back at the end.
begin;

select set_config('t.org', (select id::text from public.organisations where slug = 'cape-shuttle-ops'), false);
select set_config('t.veh5', (select id::text from public.vehicles where registration_number = 'VCDEMO 005 GP'), false);
select set_config('t.inc1', (select id::text from public.incidents where reference_code = 'DEMO-VEHCOST-0001'), false);
do $t$
declare
  v_org uuid := current_setting('t.org')::uuid;
begin
  insert into auth.users (id, email) values
    ('f0000000-0000-4000-8000-0000000000a2', 'adm@example.com'),
    ('f0000000-0000-4000-8000-0000000000a3', 'mgr@example.com'),
    ('f0000000-0000-4000-8000-0000000000a4', 'drv@example.com') on conflict do nothing;
  insert into public.profiles (id, email, is_platform_owner) values
    ('f0000000-0000-4000-8000-0000000000a2', 'adm@example.com', false),
    ('f0000000-0000-4000-8000-0000000000a3', 'mgr@example.com', false),
    ('f0000000-0000-4000-8000-0000000000a4', 'drv@example.com', false)
  on conflict (id) do nothing;
  insert into public.organisation_members (organisation_id, user_id, role, status) values
    (v_org, 'f0000000-0000-4000-8000-0000000000a2', 'organisation_admin', 'active'),
    (v_org, 'f0000000-0000-4000-8000-0000000000a3', 'manager', 'active'),
    (v_org, 'f0000000-0000-4000-8000-0000000000a4', 'driver', 'active')
  on conflict do nothing;
end $t$;

create or replace function public.zz_as_user(p_sub text) returns void language plpgsql as $f$
begin
  perform set_config('request.jwt.claim.sub', p_sub, true);
  set local role authenticated;
end $f$;
create or replace function public.zz_expect_fail(p_sql text, p_label text) returns void language plpgsql as $f$
begin
  begin
    execute p_sql;
  exception when others then
    raise notice 'PASS (denied): % [%]', p_label, sqlerrm;
    return;
  end;
  raise exception 'FAIL: % was allowed', p_label;
end $f$;
grant execute on function public.zz_as_user(text), public.zz_expect_fail(text, text) to public;

-- ---- Scale organisation admin: reads, December and January ----------------------------------
select public.zz_as_user('f0000000-0000-4000-8000-0000000000a2');
do $t$
declare
  v_org uuid := current_setting('t.org')::uuid;
  r record; n int;
begin
  -- every active vehicle is listed, including the one with no trips
  select count(*) into n from public.profitability_vehicle_rows(v_org, date '2026-12-01', date '2026-12-31', false)
   where vehicle_registration like 'VCDEMO %';
  if n <> 5 then raise exception 'FAIL expected 5 demo vehicles, got %', n; end if;
  select * into r from public.profitability_vehicle_rows(v_org, date '2026-12-01', date '2026-12-31', false)
   where vehicle_registration = 'VCDEMO 005 GP';
  if r.trips <> 0 or r.revenue <> 0 then raise exception 'FAIL vehicle E should have no trips'; end if;
  raise notice 'PASS vehicles incl. no-trip vehicle';

  -- vehicle D: driverless fuel counted on the vehicle; no December bill = 0 maintenance
  select * into r from public.profitability_vehicle_rows(v_org, date '2026-12-01', date '2026-12-31', false)
   where vehicle_registration = 'VCDEMO 004 GP';
  if r.fuel_cost is null or r.fuel_cost <= 0 or r.maintenance_cost <> 0 then raise exception 'FAIL vehicle D fuel/maint %', r; end if;
  -- all of D's fill-ups are driverless, so a positive vehicle fuel proves driverless fuel is counted
  raise notice 'PASS driverless fuel on vehicle; no bill = R0 maintenance';

  -- driverless fuel is allocated to the Driver-Vehicle rows: their fuel sums to the vehicle fuel
  select coalesce(sum(p.fuel_cost), 0) into n from public.profitability_rows(v_org, date '2026-12-01', date '2026-12-31', false) p
   where p.vehicle_registration = 'VCDEMO 004 GP';
  if n <> r.fuel_cost then raise exception 'FAIL combos fuel % <> vehicle fuel %', n, r.fuel_cost; end if;
  raise notice 'PASS driverless fuel allocated to combinations';
  if exists (select 1 from public.profitability_rows(v_org, date '2026-12-01', date '2026-12-31', false) p
              where p.vehicle_registration = 'VCDEMO 004 GP' and p.maintenance_cost is null) then
    raise exception 'FAIL maintenance must never be null';
  end if;

  -- accidents: B not-at-fault, C linked to counted bill, A in January only
  select * into r from public.profitability_incidents(v_org, date '2026-12-01', date '2026-12-31') where reference_code = 'DEMO-VEHCOST-0001';
  if r.excess_amount <> 4500 or not r.excess_paid or r.driver_at_fault <> 'no' or r.linked_bill_counted then raise exception 'FAIL incident 1 %', r; end if;
  select * into r from public.profitability_incidents(v_org, date '2026-12-01', date '2026-12-31') where reference_code = 'DEMO-VEHCOST-0002';
  if not r.linked_bill_counted then raise exception 'FAIL incident 2 must be flagged as already in maintenance'; end if;
  if exists (select 1 from public.profitability_incidents(v_org, date '2026-12-01', date '2026-12-31') where reference_code = 'DEMO-VEHCOST-0003') then
    raise exception 'FAIL January accident leaked into December';
  end if;
  select * into r from public.profitability_incidents(v_org, date '2027-01-01', date '2027-01-31') where reference_code = 'DEMO-VEHCOST-0003';
  if r.driver_at_fault <> 'yes' then raise exception 'FAIL incident 3 fault'; end if;
  raise notice 'PASS accidents, fault and linked-bill flag';

  -- January has its own revenue and bills
  select count(*) into n from public.profitability_vehicle_rows(v_org, date '2027-01-01', date '2027-01-31', false) where revenue > 0;
  if n <> 4 then raise exception 'FAIL January revenue vehicles %', n; end if;
  raise notice 'PASS January numbers';

  select count(*) into n from public.vehicle_cost_items where organisation_id = v_org;
  if n < 12 then raise exception 'FAIL admin cannot read cost items'; end if;
end $t$;

-- ---- admin writes through the RPCs only --------------------------------------------------------
do $t$
declare
  v_org uuid := current_setting('t.org')::uuid;
  v_veh uuid; v_id uuid; v_inc uuid;
begin
  v_veh := current_setting('t.veh5')::uuid;
  v_id := public.profitability_save_cost_item(v_org, null, v_veh, 'custom', 'Test cost', 'once_off', 99, date '2026-12-20', null);
  perform public.profitability_save_cost_item(v_org, v_id, v_veh, 'custom', 'Test cost', 'once_off', 120, date '2026-12-21', null);
  if (select amount from public.vehicle_cost_items where id = v_id) <> 120 then raise exception 'FAIL edit cost'; end if;
  perform public.profitability_delete_cost_item(v_org, v_id);
  if exists (select 1 from public.vehicle_cost_items where id = v_id) then raise exception 'FAIL delete cost'; end if;
  -- a second insurance for the same vehicle edits the existing one instead of duplicating
  perform public.profitability_save_cost_item(v_org, null, v_veh, 'insurance', 'x', 'monthly', 1400, null, null);
  if (select count(*) from public.vehicle_cost_items where vehicle_id = v_veh and kind = 'insurance') <> 1 then raise exception 'FAIL insurance dup'; end if;
  v_inc := current_setting('t.inc1')::uuid;
  perform public.profitability_set_incident_fault(v_org, v_inc, 'unknown');
  if (select driver_at_fault from public.incident_fault where incident_id = v_inc) <> 'unknown' then raise exception 'FAIL set fault'; end if;
  raise notice 'PASS admin add / edit / remove cost and set fault';
end $t$;
select public.zz_expect_fail($$select public.profitability_save_cost_item(current_setting('t.org')::uuid, null, gen_random_uuid(), 'custom', 'x', 'monthly', 1, null, null)$$, 'foreign vehicle');
select public.zz_expect_fail($$insert into public.vehicle_cost_items (organisation_id, vehicle_id, kind, name, amount) select current_setting('t.org')::uuid, current_setting('t.veh5')::uuid, 'custom', 'x', 1$$, 'direct table insert');
select public.zz_expect_fail($$select public.profitability_save_cost_item(current_setting('t.org')::uuid, null, current_setting('t.veh5')::uuid, 'finance', 'x', 'monthly', 10, null, null)$$, 'finance without start');
reset role;

-- ---- manager and driver: nothing --------------------------------------------------------------
select public.zz_as_user('f0000000-0000-4000-8000-0000000000a3');
select public.zz_expect_fail($$select * from public.profitability_vehicle_rows(current_setting('t.org')::uuid, date '2026-12-01', date '2026-12-31', false)$$, 'manager vehicle rows');
select public.zz_expect_fail($$select * from public.profitability_incidents(current_setting('t.org')::uuid, date '2026-12-01', date '2026-12-31')$$, 'manager incidents');
select public.zz_expect_fail($$select public.profitability_set_incident_fault(current_setting('t.org')::uuid, current_setting('t.inc1')::uuid, 'yes')$$, 'manager set fault');
select public.zz_expect_fail($$select public.profitability_delete_cost_item(current_setting('t.org')::uuid, gen_random_uuid())$$, 'manager delete cost');
do $t$ begin
  if exists (select 1 from public.vehicle_cost_items) or exists (select 1 from public.incident_fault) then raise exception 'FAIL manager can read cost tables'; end if;
  raise notice 'PASS manager reads no cost rows';
end $t$;
reset role;

select public.zz_as_user('f0000000-0000-4000-8000-0000000000a4');
select public.zz_expect_fail($$select * from public.profitability_vehicle_rows(current_setting('t.org')::uuid, date '2026-12-01', date '2026-12-31', false)$$, 'driver vehicle rows');
select public.zz_expect_fail($$select public.profitability_save_cost_item(current_setting('t.org')::uuid, null, current_setting('t.veh5')::uuid, 'custom', 'x', 'monthly', 1, null, null)$$, 'driver save cost');
do $t$ begin
  if exists (select 1 from public.vehicle_cost_items) or exists (select 1 from public.incident_fault) then raise exception 'FAIL driver can read cost tables'; end if;
  raise notice 'PASS driver reads no cost rows';
end $t$;
reset role;

-- ---- anon ---------------------------------------------------------------------------------------
set local role anon;
select public.zz_expect_fail($$select * from public.profitability_vehicle_rows(gen_random_uuid(), date '2026-12-01', date '2026-12-31', false)$$, 'anon vehicle rows');
select public.zz_expect_fail($$select * from public.vehicle_cost_items$$, 'anon cost items');
reset role;

rollback;
