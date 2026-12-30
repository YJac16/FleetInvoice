-- Role-isolation + data test for migration 00127 (local throwaway DB only).
-- Run: sudo -u postgres psql -d workops_audit -v ON_ERROR_STOP=1 -f tests/db/rental-fleet.test.sql
-- Needs 00123 + 00126 + 00127 and supabase/seeds/demo_rental_fleet.sql applied (org cape-shuttle-ops).
-- Builds its own scenario rows inside the transaction and rolls everything back at the end.
begin;

select set_config('t.org', (select id::text from public.organisations where slug = 'cape-shuttle-ops'), false);
do $t$
declare
  v_org uuid := current_setting('t.org')::uuid;
begin
  insert into auth.users (id, email) values
    ('f1270000-0000-4000-8000-0000000000a1', 'rf-admin@example.com'),
    ('f1270000-0000-4000-8000-0000000000a2', 'rf-staff-driver@example.com'),
    ('f1270000-0000-4000-8000-0000000000a3', 'rf-rental-driver@example.com') on conflict do nothing;
  insert into public.profiles (id, email, is_platform_owner) values
    ('f1270000-0000-4000-8000-0000000000a1', 'rf-admin@example.com', false),
    ('f1270000-0000-4000-8000-0000000000a2', 'rf-staff-driver@example.com', false),
    ('f1270000-0000-4000-8000-0000000000a3', 'rf-rental-driver@example.com', false) on conflict (id) do nothing;
  insert into public.organisation_members (organisation_id, user_id, role, status) values
    (v_org, 'f1270000-0000-4000-8000-0000000000a1', 'organisation_admin', 'active'),
    (v_org, 'f1270000-0000-4000-8000-0000000000a2', 'driver', 'active'),
    (v_org, 'f1270000-0000-4000-8000-0000000000a3', 'driver', 'active') on conflict do nothing;
  -- a staff (Staff & Travel) driver and the seeded rental driver Thabo, both with a sign-in
  insert into public.drivers (id, organisation_id, full_name, email, status, profile_id)
  values ('f1270000-0000-4000-8000-0000000000d1', v_org, 'Staff Driver Test', 'rf-staff@example.com', 'active', 'f1270000-0000-4000-8000-0000000000a2');
  update public.drivers set profile_id = 'f1270000-0000-4000-8000-0000000000a3' where email = 'demo-rental-1@example.com' and organisation_id = v_org;
end $t$;

create or replace function public.zz_as_user(p_sub text) returns void language plpgsql as $f$
begin
  perform set_config('request.jwt.claim.sub', p_sub, true);
  set local role authenticated;
end $f$;
create or replace function public.zz_expect_fail(p_sql text, p_label text, p_like text default null) returns void language plpgsql as $f$
begin
  begin
    execute p_sql;
  exception when others then
    if p_like is not null and sqlerrm not ilike '%' || p_like || '%' then
      raise exception 'FAIL: % failed with the wrong message: %', p_label, sqlerrm;
    end if;
    raise notice 'PASS (denied): % [%]', p_label, left(sqlerrm, 140);
    return;
  end;
  raise exception 'FAIL: % was allowed', p_label;
end $f$;
grant execute on function public.zz_as_user(text), public.zz_expect_fail(text, text, text) to public;

-- ---- fresh scenario fixtures (owner) -------------------------------------------------------------
-- vehicle X + driver X: for the payment order test; vehicle G + driver G: for the gate test
insert into public.vehicles (id, organisation_id, name, registration_number, status, fleet_label)
values ('f1270000-0000-4000-8000-0000000000b1', current_setting('t.org')::uuid, 'RF Test X', 'RFTEST 001 GP', 'active', 'rental_fleet'),
       ('f1270000-0000-4000-8000-0000000000b2', current_setting('t.org')::uuid, 'RF Test G', 'RFTEST 002 GP', 'active', 'rental_fleet');
insert into public.drivers (id, organisation_id, full_name, email, status, fleet_label)
values ('f1270000-0000-4000-8000-0000000000c1', current_setting('t.org')::uuid, 'Driver X Test', 'rf-x@example.com', 'active', 'rental_fleet'),
       ('f1270000-0000-4000-8000-0000000000c2', current_setting('t.org')::uuid, 'Driver G Test', 'rf-g@example.com', 'active', 'rental_fleet');
insert into public.rental_vehicle_profiles (vehicle_id, organisation_id) values
  ('f1270000-0000-4000-8000-0000000000b1', current_setting('t.org')::uuid), ('f1270000-0000-4000-8000-0000000000b2', current_setting('t.org')::uuid);
insert into public.rental_driver_profiles (driver_id, organisation_id, status) values
  ('f1270000-0000-4000-8000-0000000000c1', current_setting('t.org')::uuid, 'approved'),
  ('f1270000-0000-4000-8000-0000000000c2', current_setting('t.org')::uuid, 'awaiting_approval');
insert into public.rental_agreements (id, organisation_id, vehicle_id, driver_id, weekly_rent, start_date, status, deposit_required)
values ('f1270000-0000-4000-8000-0000000000e1', current_setting('t.org')::uuid, 'f1270000-0000-4000-8000-0000000000b1', 'f1270000-0000-4000-8000-0000000000c1', 2500, public.rental_week_start(public.rental_today()), 'active', 0),
       ('f1270000-0000-4000-8000-0000000000e2', current_setting('t.org')::uuid, 'f1270000-0000-4000-8000-0000000000b2', 'f1270000-0000-4000-8000-0000000000c2', 2000, public.rental_today(), 'draft', 1000);
insert into public.rental_agreement_drivers (agreement_id, driver_id, organisation_id, role) values
  ('f1270000-0000-4000-8000-0000000000e1', 'f1270000-0000-4000-8000-0000000000c1', current_setting('t.org')::uuid, 'main'),
  ('f1270000-0000-4000-8000-0000000000e2', 'f1270000-0000-4000-8000-0000000000c2', current_setting('t.org')::uuid, 'main');

-- ======================= 1. PAYMENT ORDER (the worked example) ====================================
-- owes R2 500 rent + R300 overdue fine instalment + R200 deposit top-up; pays R2 600
insert into public.rental_ledger (organisation_id, driver_id, agreement_id, vehicle_id, bucket, entry_type, amount, week_start, due_date, reason, document_path)
values
  (current_setting('t.org')::uuid, 'f1270000-0000-4000-8000-0000000000c1', 'f1270000-0000-4000-8000-0000000000e1', 'f1270000-0000-4000-8000-0000000000b1', 'account', 'rent', 2500, public.rental_week_start(public.rental_today()), public.rental_today(), null, null),
  (current_setting('t.org')::uuid, 'f1270000-0000-4000-8000-0000000000c1', 'f1270000-0000-4000-8000-0000000000e1', 'f1270000-0000-4000-8000-0000000000b1', 'account', 'fine', 300, null, public.rental_today() - 5, 'Speeding (test)', current_setting('t.org') || '/charges/test.pdf'),
  (current_setting('t.org')::uuid, 'f1270000-0000-4000-8000-0000000000c1', 'f1270000-0000-4000-8000-0000000000e1', 'f1270000-0000-4000-8000-0000000000b1', 'account', 'deposit_topup', 200, public.rental_week_start(public.rental_today()), public.rental_today(), null, null);

select public.zz_as_user('f1270000-0000-4000-8000-0000000000a1');
do $t$
declare
  v_org uuid := current_setting('t.org')::uuid;
  v_driver constant uuid := 'f1270000-0000-4000-8000-0000000000c1';
  v_rent numeric; v_fine numeric; v_top numeric;
begin
  -- cash needs "who received it"
  perform public.zz_expect_fail(format($q$select public.rental_record_payment(%L, %L, 2600, 'cash', null, null, null, null)$q$, v_org, v_driver),
    'cash payment without a receiver', 'rental_payments_cash_check');
  perform public.rental_record_payment(v_org, v_driver, 2600, 'eft', null, null, 'TEST-EFT-1', null);

  select coalesce(sum(a.amount) filter (where ch.entry_type = 'rent'), 0),
         coalesce(sum(a.amount) filter (where ch.entry_type = 'fine'), 0),
         coalesce(sum(a.amount) filter (where ch.entry_type = 'deposit_topup'), 0)
    into v_rent, v_fine, v_top
    from public.rental_allocations a join public.rental_ledger ch on ch.id = a.charge_ledger_id where a.driver_id = v_driver;
  if v_rent <> 2500 or v_fine <> 100 or v_top <> 0 then raise exception 'FAIL payment order: rent %, fine %, topup %', v_rent, v_fine, v_top; end if;
  raise notice 'PASS payment order: 2 600 -> 2 500 rent + 100 fine';
end $t$;
reset role;
do $t$
declare
  v_driver constant uuid := 'f1270000-0000-4000-8000-0000000000c1';
  v_fine numeric; v_top numeric; v_credit numeric; p record;
begin
  select coalesce(sum(remaining) filter (where entry_type = 'fine'), 0), coalesce(sum(remaining) filter (where entry_type = 'deposit_topup'), 0)
    into v_fine, v_top from public.rental_i_open_charges(v_driver);
  if v_fine <> 200 or v_top <> 200 then raise exception 'FAIL remaining: fine %, topup %', v_fine, v_top; end if;
  select * into p from public.rental_i_position(v_driver);
  if p.credit <> 0 or p.balance <> 400 then raise exception 'FAIL position: credit %, balance %', p.credit, p.balance; end if;
  if p.rent_owed <> 0 or p.other_owed <> 200 or p.topup_owed <> 200 then raise exception 'FAIL split: rent %, other %, topup %', p.rent_owed, p.other_owed, p.topup_owed; end if;
  raise notice 'PASS 200 fine + 200 top-up remain; rent vs other split correct';
end $t$;

-- deposit-marked payment, idempotent weekly charge, reallocation needs a reason
select public.zz_as_user('f1270000-0000-4000-8000-0000000000a1');
do $t$
declare
  v_org uuid := current_setting('t.org')::uuid;
  v_driver constant uuid := 'f1270000-0000-4000-8000-0000000000c1';
  v_held numeric; v_bal_before numeric; v_bal_after numeric; n1 int; n2 int;
begin
  select balance into v_bal_before from public.rental_positions(v_org) where driver_id = v_driver;
  perform public.rental_record_payment(v_org, v_driver, 500, 'eft', null, null, 'DEP', null, true);
  select balance, deposit_held into v_bal_after, v_held from public.rental_positions(v_org) where driver_id = v_driver;
  if v_held <> 500 or v_bal_after <> v_bal_before then raise exception 'FAIL deposit-marked payment: held %, balance % -> %', v_held, v_bal_before, v_bal_after; end if;
  raise notice 'PASS deposit-marked payment goes straight to the deposit (not income)';

  n1 := public.rental_generate_charges(v_org);
  n2 := public.rental_generate_charges(v_org);
  if n2 <> 0 then raise exception 'FAIL weekly charge not idempotent: second run created %', n2; end if;
  raise notice 'PASS weekly charge idempotent (re-run created 0 rows, earlier run %)', n1;

  perform public.zz_expect_fail(format($q$select public.rental_add_charge(%L, %L, null, 'fine', 100, 'no doc', null)$q$, v_org, v_driver),
    'fine without a document', 'document_required');
  perform public.zz_expect_fail(format($q$select public.rental_add_charge(%L, %L, null, 'repair', 100, '', %L)$q$, v_org, v_driver, v_org || '/x.pdf'),
    'repair without a reason', 'reason_required');
end $t$;
reset role;

-- ======================= 2. HANDOVER GATE (no override) ===========================================
select public.zz_as_user('f1270000-0000-4000-8000-0000000000a1');
do $t$
declare
  v_org uuid := current_setting('t.org')::uuid;
  v_ag constant uuid := 'f1270000-0000-4000-8000-0000000000e2';
  v_drv constant uuid := 'f1270000-0000-4000-8000-0000000000c2';
  v_veh constant uuid := 'f1270000-0000-4000-8000-0000000000b2';
  v_photos jsonb;
  v_sql text;
  v_msg text;
  v_n int;
begin
  v_photos := (select jsonb_agg(jsonb_build_object('angle', a, 'path', v_org || '/handovers/test/' || a || '.jpg'))
                 from unnest(array['dash_odometer', 'front_left', 'front_right', 'rear_left', 'rear_right']) a);
  v_sql := format($q$select public.rental_record_handover(%L, %L, %L, 'handover', now(), 51000, 'full', true, true, true, 2, true, null, true, null, true, %L::jsonb)$q$,
                  v_org, v_ag, v_drv, v_photos);

  begin
    execute v_sql; raise exception 'FAIL handover allowed with nothing on file';
  exception when others then
    v_msg := sqlerrm;
    if v_msg not like 'handover_blocked:%' then raise exception 'FAIL wrong error: %', v_msg; end if;
    foreach v_sql in array array['ID / passport', 'Driving licence', 'PrDP', 'Proof of address', 'Emergency contact', 'Signed agreement',
                                  'Uber / Bolt profile', 'Deposit paid or plan agreed', 'Vehicle licence disc', 'COF / roadworthy',
                                  'E-hailing operating permit', 'Insurance confirmed', 'Driver approved'] loop
      if v_msg not like '%' || v_sql || '%' then raise exception 'FAIL missing list does not mention % : %', v_sql, v_msg; end if;
    end loop;
    raise notice 'PASS handover blocked, missing items listed';
  end;

  -- fill everything EXCEPT: the insurance does not name the driver
  reset role;
  update public.drivers set license_expires_on = public.rental_today() + 400, pdp_expires_on = public.rental_today() + 400 where id = v_drv;
  update public.vehicles set license_disc_expires_on = public.rental_today() + 100, operating_permit_expires_on = public.rental_today() + 100 where id = v_veh;
  update public.rental_agreements set signed_at = now(), signed_document_path = v_org || '/agreements/test.pdf' where id = v_ag;
  update public.rental_driver_profiles set status = 'approved', emergency_contact_name = 'EC', emergency_contact_phone = '000' where driver_id = v_drv;
  insert into public.rental_compliance_items (organisation_id, driver_id, item_key, present) values
    (v_org, v_drv, 'id_document', true), (v_org, v_drv, 'proof_of_address', true), (v_org, v_drv, 'platform_profile', true);
  insert into public.rental_compliance_items (organisation_id, vehicle_id, item_key, present, expires_on)
    values (v_org, v_veh, 'cof_roadworthy', true, public.rental_today() + 100);
  insert into public.rental_ledger (organisation_id, driver_id, agreement_id, bucket, entry_type, amount) values (v_org, v_drv, v_ag, 'deposit', 'deposit_in', 1000);
  insert into public.rental_insurance_cover (id, organisation_id, vehicle_id, insurer, valid_from, valid_to, covers_vehicle, confirmed_at)
    values ('f1270000-0000-4000-8000-0000000000f1', v_org, v_veh, 'Test Insurer', public.rental_today() - 10, public.rental_today() + 300, true, now());
  perform public.zz_as_user('f1270000-0000-4000-8000-0000000000a1');

  v_sql := format($q$select public.rental_record_handover(%L, %L, %L, 'handover', now(), 51000, 'full', true, true, true, 2, true, null, true, null, true, %L::jsonb)$q$,
                  v_org, v_ag, v_drv, v_photos);
  begin
    execute v_sql; raise exception 'FAIL handover allowed although the insurance does not name the driver';
  exception when others then
    if sqlerrm not like '%Insurance names / authorises this driver%' or sqlerrm like '%ID / passport%' then
      raise exception 'FAIL expected only the insurance line: %', sqlerrm;
    end if;
    raise notice 'PASS insurance not naming the driver blocks the handover [%]', left(sqlerrm, 120);
  end;

  -- name the driver on the policy: the gate opens
  reset role;
  insert into public.rental_insurance_drivers (insurance_id, driver_id, organisation_id) values ('f1270000-0000-4000-8000-0000000000f1', v_drv, v_org);
  update public.rental_vehicle_profiles set status = 'available' where vehicle_id = v_veh;
  perform public.zz_as_user('f1270000-0000-4000-8000-0000000000a1');
  perform public.zz_expect_fail(replace(v_sql, 'true, true, true, 2, true, null, true', 'true, true, true, 2, true, null, false'),
    'handover with only the office signature', 'both_signatures_required');
  execute v_sql;
  select count(*) into v_n from public.rental_handovers where agreement_id = v_ag;
  if v_n <> 1 or (select status from public.rental_vehicle_profiles where vehicle_id = v_veh) <> 'rented'
     or (select status from public.rental_agreements where id = v_ag) <> 'active' then
    raise exception 'FAIL handover side effects';
  end if;
  raise notice 'PASS handover recorded once the gate is clear (vehicle rented, agreement active)';

  -- who had the car
  select count(*) into v_n from public.rental_who_had_vehicle(v_org, v_veh, now() + interval '1 hour') where driver_id = v_drv;
  if v_n <> 1 then raise exception 'FAIL who had the car'; end if;
  select count(*) into v_n from public.rental_who_had_vehicle(v_org, v_veh, now() - interval '30 days');
  if v_n <> 0 then raise exception 'FAIL who had the car before the handover'; end if;
  raise notice 'PASS who had the car (vehicle + date/time -> holder)';
end $t$;
reset role;

-- the seeded relief driver fails only on insurance, the seeded main driver passes
do $t$
declare
  v_ag uuid := (select id from public.rental_agreements where vehicle_id = (select id from public.vehicles where registration_number = 'RFDEMO 001 GP') limit 1);
  v_fail text;
begin
  select string_agg(label, ', ') into v_fail from public.rental_i_gate_check(v_ag, (select id from public.drivers where email = 'demo-rental-6@example.com')) where not ok;
  if v_fail is distinct from 'Insurance names / authorises this driver' then raise exception 'FAIL relief driver gate: %', v_fail; end if;
  if exists (select 1 from public.rental_i_gate_check(v_ag, (select id from public.drivers where email = 'demo-rental-1@example.com')) where not ok) then
    raise exception 'FAIL main driver gate should pass';
  end if;
  raise notice 'PASS seeded gate: Thabo passes, relief driver Mandla fails on insurance only';
end $t$;

-- ======================= 3. LEDGER IS APPEND-ONLY ==================================================
select public.zz_as_user('f1270000-0000-4000-8000-0000000000a1');
select public.zz_expect_fail($q$update public.rental_ledger set amount = 1$q$, 'admin updates ledger directly');
select public.zz_expect_fail($q$delete from public.rental_ledger$q$, 'admin deletes ledger directly');
select public.zz_expect_fail($q$insert into public.rental_ledger (organisation_id, driver_id, entry_type, amount) values (gen_random_uuid(), gen_random_uuid(), 'adjustment', 1)$q$, 'admin inserts ledger directly');
select public.zz_expect_fail($q$update public.rental_allocations set amount = 1$q$, 'admin updates allocations directly');
reset role;
select public.zz_expect_fail($q$update public.rental_ledger set amount = amount + 1$q$, 'owner updates ledger (trigger)', 'append-only');
select public.zz_expect_fail($q$delete from public.rental_ledger$q$, 'owner deletes ledger (trigger)', 'append-only');
select public.zz_expect_fail($q$truncate public.rental_ledger$q$, 'owner truncates ledger (FK / trigger)');
select public.zz_expect_fail($q$update public.rental_allocations set amount = amount + 1$q$, 'owner updates allocations (trigger)', 'append-only');

-- ======================= 4. OWN STATEMENT ONLY / STAFF DRIVER SEES NO RENTAL MONEY ===================
select public.zz_as_user('f1270000-0000-4000-8000-0000000000a3');   -- Thabo (rental driver, signed in)
do $t$
declare
  s jsonb;
  n int;
begin
  select count(*) into n from public.rental_ledger;
  if n <> 0 then raise exception 'FAIL rental driver can read % ledger rows directly', n; end if;
  select count(*) into n from public.rental_agreements; if n <> 0 then raise exception 'FAIL rental driver reads agreements'; end if;
  select count(*) into n from public.rental_fines; if n <> 0 then raise exception 'FAIL rental driver reads fines'; end if;
  select count(*) into n from public.vehicle_cost_items; if n <> 0 then raise exception 'FAIL rental driver reads vehicle costs'; end if;
  s := public.rental_my_summary();
  if s is null or s->>'driver_name' <> 'Thabo Demo-Mokoena' then raise exception 'FAIL my summary: %', s; end if;
  if (s->'view'->>'balance')::numeric <> 0 or (s->'view'->>'deposit_held')::numeric <> 5000 then raise exception 'FAIL own balance: %', s->'view'; end if;
  if s::text ilike '%cap%' or s::text ilike '%profit%' or s::text ilike '%purchase%' or s::text ilike '%insurance%' then raise exception 'FAIL summary leaks internals: %', s; end if;
  if exists (select 1 from jsonb_array_elements(s->'statement') e where e->>'driver_id' is not null) then raise exception 'FAIL statement has other fields'; end if;
  raise notice 'PASS rental driver sees only their own summary and statement (and no table rows)';
end $t$;
select public.zz_expect_fail($q$select * from public.rental_positions(current_setting('t.org')::uuid)$q$, 'rental driver reads all positions', 'forbidden');
select public.zz_expect_fail($q$select public.rental_record_payment(current_setting('t.org')::uuid, gen_random_uuid(), 1, 'eft', null, null, null, null)$q$, 'rental driver records a payment', 'forbidden');
reset role;

select public.zz_as_user('f1270000-0000-4000-8000-0000000000a2');   -- Staff & Travel driver
do $t$
begin
  if public.rental_my_summary() is not null then raise exception 'FAIL staff driver got a rental summary'; end if;
  if (select count(*) from public.rental_ledger) + (select count(*) from public.rental_payments) + (select count(*) from public.rental_allocations)
     + (select count(*) from public.rental_closed_debts) + (select count(*) from public.rental_checkins) + (select count(*) from public.rental_fines) <> 0 then
    raise exception 'FAIL staff driver reads rental money';
  end if;
  raise notice 'PASS staff driver sees no rental money and has no My rental';
end $t$;
select public.zz_expect_fail($q$select * from public.rental_positions(current_setting('t.org')::uuid)$q$, 'staff driver reads positions', 'forbidden');
reset role;

-- ======================= 5. SEPARATION ============================================================
select set_config('t.veh1', (select id::text from public.vehicles where registration_number = 'RFDEMO 001 GP'), false);
select public.zz_as_user('f1270000-0000-4000-8000-0000000000a1');
do $t$
declare
  v_org uuid := current_setting('t.org')::uuid;
begin
  if exists (select 1 from public.profitability_vehicle_rows(v_org, public.rental_today() - 30, public.rental_today(), false) where vehicle_registration like 'RF%') then
    raise exception 'FAIL rental vehicles leak into Staff & Travel profitability (by vehicle)';
  end if;
  if exists (select 1 from public.profitability_rows(v_org, public.rental_today() - 30, public.rental_today(), false) where vehicle_registration like 'RF%') then
    raise exception 'FAIL rental vehicles leak into Driver-Vehicle profitability';
  end if;
  if (select count(*) from public.rental_profitability_rows(v_org, public.rental_today() - 30, public.rental_today()) where vehicle_registration like 'RFDEMO%') <> 5 then
    raise exception 'FAIL rental profitability should list the 5 demo cars';
  end if;
  raise notice 'PASS rental cars are out of Staff & Travel profitability and in the Rental fleet tab';
end $t$;
select public.zz_expect_fail(
  format($q$select public.rental_set_fleet_label(%L, 'vehicle', %L, 'staff_travel')$q$, current_setting('t.org'), current_setting('t.veh1')),
  'fleet switch while the car has a live agreement', 'fleet_switch_blocked');
reset role;
select public.zz_expect_fail(
  $q$insert into public.trip_assignments (organisation_id, trip_id, driver_id, vehicle_id) values (current_setting('t.org')::uuid, gen_random_uuid(), (select id from public.drivers where email = 'demo-rental-1@example.com'), null)$q$,
  'rental driver on a staff trip', 'rental_fleet_no_trips');

-- ======================= 6. CHECK-IN TOKENS =========================================================
do $t$
declare
  r jsonb;
  v_hash constant text := 'df78b1b8d53d037383332e4ded0807ddc042bf18a3402f31d82c6160eeb39c91';   -- the DEMO token's sha256
  i int;
  v_org uuid := current_setting('t.org')::uuid;
  v_ck uuid := gen_random_uuid();
  v_pref text;
begin
  -- public RPCs: service_role only, never anon / authenticated
  if has_function_privilege('anon', 'public.rental_public_checkin_lookup(text, text)', 'execute')
     or has_function_privilege('authenticated', 'public.rental_public_checkin_lookup(text, text)', 'execute')
     or has_function_privilege('anon', 'public.rental_public_checkin_submit(text, text, jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.rental_public_checkin_submit(text, text, jsonb)', 'execute')
     or not has_function_privilege('service_role', 'public.rental_public_checkin_lookup(text, text)', 'execute')
     or not has_function_privilege('service_role', 'public.rental_public_checkin_submit(text, text, jsonb)', 'execute') then
    raise exception 'FAIL public check-in RPC grants';
  end if;
  raise notice 'PASS public check-in RPCs are service_role only';

  r := public.rental_public_checkin_lookup(v_hash, 'test-ip-good');
  if r->>'status' <> 'ok' or r->>'first_name' <> 'Thabo' then raise exception 'FAIL token lookup: %', r; end if;
  if r::text ilike '%cap%' or r ? 'deposit_cap' or (r->'view') ? 'cap' then raise exception 'FAIL lookup leaks internals'; end if;
  if (r->'view'->>'balance')::numeric <> 0 then raise exception 'FAIL lookup shows own balance wrongly: %', r->'view'; end if;
  raise notice 'PASS token lookup: driver, vehicle and own balance only';

  r := public.rental_public_checkin_lookup('0000000000000000000000000000000000000000000000000000000000000000', 'test-ip-good');
  if r <> '{"status": "invalid"}'::jsonb then raise exception 'FAIL neutral error: %', r; end if;
  -- a revoked / expired link gives the very same neutral answer
  update public.rental_checkin_tokens set expires_at = now() - interval '1 minute' where token_hash = v_hash;
  r := public.rental_public_checkin_lookup(v_hash, 'test-ip-good');
  if r <> '{"status": "invalid"}'::jsonb then raise exception 'FAIL expired token not neutral: %', r; end if;
  update public.rental_checkin_tokens set expires_at = now() + interval '2 days' where token_hash = v_hash;
  raise notice 'PASS neutral error for unknown and expired tokens';

  -- rate limit: ten bad lookups from one caller lock that caller out, even for a good token
  for i in 1..10 loop perform public.rental_public_checkin_lookup(md5(i::text) || md5(i::text), 'test-ip-bad'); end loop;
  r := public.rental_public_checkin_lookup(v_hash, 'test-ip-bad');
  if r->>'status' <> 'invalid' then raise exception 'FAIL rate limit not applied: %', r; end if;
  r := public.rental_public_checkin_lookup(v_hash, 'test-ip-other');
  if r->>'status' <> 'ok' then raise exception 'FAIL rate limit hit another caller: %', r; end if;
  raise notice 'PASS bad-token rate limit';

  -- submit: required photos, odometer rules, flagged readings kept for review, link locks
  v_pref := v_org || '/checkins/' || v_ck || '/';
  r := public.rental_public_checkin_submit(v_hash, 'test-ip-good', jsonb_build_object('checkin_id', v_ck, 'odometer', 1000, 'issues', '[]'::jsonb,
         'photos', jsonb_build_array(jsonb_build_object('kind', 'dash_odometer', 'path', v_pref || 'dash.jpg'))));
  if r->>'status' <> 'bad_request' then raise exception 'FAIL submit without a selfie: %', r; end if;
  r := public.rental_public_checkin_submit(v_hash, 'test-ip-good', jsonb_build_object('checkin_id', v_ck, 'odometer', 1000, 'issues', '["new_damage"]'::jsonb,
         'photos', jsonb_build_array(jsonb_build_object('kind', 'dash_odometer', 'path', v_pref || 'dash.jpg'), jsonb_build_object('kind', 'selfie', 'path', v_pref || 's.jpg'))));
  if r->>'status' <> 'bad_request' then raise exception 'FAIL new damage without an exterior photo: %', r; end if;
  r := public.rental_public_checkin_submit(v_hash, 'test-ip-good', jsonb_build_object('checkin_id', v_ck, 'odometer', 1000, 'issues', '["brakes"]'::jsonb,
         'photos', jsonb_build_array(jsonb_build_object('kind', 'dash_odometer', 'path', v_pref || 'dash.jpg'), jsonb_build_object('kind', 'selfie', 'path', v_pref || 's.jpg'))));
  if r->>'status' <> 'ok' or (r->>'flagged')::boolean is not true then raise exception 'FAIL lower-than-last odometer should be flagged: %', r; end if;
  if not (select 'lower_than_last' = any (odometer_flags) and odometer_status = 'flagged' and needs_attention from public.rental_checkins where id = v_ck) then
    raise exception 'FAIL flagged check-in row';
  end if;
  if public.rental_i_last_odometer((select id from public.vehicles where registration_number = 'RFDEMO 001 GP'))
     < 35000 then raise exception 'FAIL a flagged reading replaced valid mileage'; end if;
  r := public.rental_public_checkin_lookup(v_hash, 'test-ip-good');
  if r->>'status' <> 'locked' then raise exception 'FAIL link should lock after submit: %', r; end if;
  r := public.rental_public_checkin_submit(v_hash, 'test-ip-good', '{}'::jsonb);
  if r->>'status' <> 'locked' then raise exception 'FAIL second submit should be locked: %', r; end if;
  raise notice 'PASS check-in: photos required, odometer flagged and kept for review, brakes alert, link locks';
end $t$;

-- admin issues and revokes a link; the plain token is never stored
select public.zz_as_user('f1270000-0000-4000-8000-0000000000a1');
do $t$
declare
  v_org uuid := current_setting('t.org')::uuid;
  v_ag uuid := 'f1270000-0000-4000-8000-0000000000e1';
  v_h text := encode(sha256(convert_to('unit-test-token', 'UTF8')), 'hex');
  v_id uuid;
begin
  v_id := public.rental_create_checkin_token(v_org, v_ag, 'f1270000-0000-4000-8000-0000000000c1', public.rental_today(), v_h);
  if v_id is null then raise exception 'FAIL token issue'; end if;
  perform public.rental_revoke_checkin_token(v_org, v_id);
  perform public.zz_expect_fail(format($q$select token_hash from public.rental_checkin_tokens$q$), 'admin reads the token hash column', 'permission denied');
  raise notice 'PASS token issued (hash only), revoked, hash column not readable';
end $t$;
reset role;
do $t$
begin
  if public.rental_public_checkin_lookup(encode(sha256(convert_to('unit-test-token', 'UTF8')), 'hex'), 'test-ip-good')->>'status' <> 'invalid' then
    raise exception 'FAIL revoked token still works';
  end if;
  raise notice 'PASS revoked token is neutral-invalid';
end $t$;

rollback;
