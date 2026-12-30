-- =============================================================================
-- DEMO SEED: Uber / Taxi Rental Fleet, Phase 1 (needs migrations 00123 + 00126 + 00127)
--
-- For the DEMO database only. Never run on live. Fake data only (example.com contacts, "RFDEMO"
-- plates, invented names), org slug 'cape-shuttle-ops' only. Marker: DEMO-RENTAL-SEED.
--
-- Idempotent. Every run first removes the rows it created (found through the seed vehicles
-- RFDEMO 001..005 GP and the seed drivers demo-rental-N@example.com) and rebuilds them relative to
-- today (SAST), so dates, deadlines and arrears stay meaningful whichever day it is run, and running
-- it twice never duplicates. The ledger is append-only for clients; this script runs as the table
-- owner and briefly disables the append-only triggers for its own clean-up, inside one transaction.
-- Approved workshop bills are locked by design, so they are inserted once (fixed ids) and kept.
--
-- Scenarios (all in the Rental Fleet):
--   V1 RFDEMO 001  Thabo      gate PASS, paid up, healthy check-ins, a fresh testable check-in link.
--                  Relief driver Mandla FAILS the gate: insurance does not name him.
--   V2 RFDEMO 002  Lindiwe    partial payment: owed R2 500 rent + R300 overdue fine instalment + R200
--                  deposit top-up, paid R2 600 -> R2 500 rent + R100 fine; R200 fine + R200 top-up remain.
--                  Weekly deposit plan. Brakes flagged on the latest check-in (admin alert).
--                  Operating permit expires in 6 days (urgent while the car is out).
--   V3 RFDEMO 003  Sipho      OVER the arrears cap (3+ weeks late), two missed check-ins in a row
--                  (pause / recall prompt), fines: deadline in 5 days, in 1 day, and 3 days overdue.
--   V4 RFDEMO 004  Nomsa      IMPOUNDED (6 days off the road, fees R1 850 payable by the driver) and
--                  DEACTIVATED on Bolt (rent reduced); a FLAGGED odometer (jump over the weekly limit).
--   V5 RFDEMO 005  Bongani    ABSCONDED: car missing / awaiting recovery (key + tracker shown); deposit
--                  applied, the rest moved to closed-rental debt.
--
-- Testable check-in link: see supabase/seeds/demo_rental_fleet.README.txt (DEMO ONLY token).
--
-- ROLLBACK (run as the table owner; removes everything this seed created):
--   begin;
--   alter table public.rental_ledger disable trigger rental_ledger_append_only;
--   alter table public.rental_allocations disable trigger rental_allocations_append_only;
--   delete from public.rental_allocations where organisation_id = (select id from public.organisations where slug = 'cape-shuttle-ops')
--     and driver_id in (select id from public.drivers where email like 'demo-rental-%@example.com');
--   delete from public.rental_ledger where driver_id in (select id from public.drivers where email like 'demo-rental-%@example.com');
--   delete from public.rental_payments where driver_id in (select id from public.drivers where email like 'demo-rental-%@example.com');
--   delete from public.rental_closed_debts where driver_id in (select id from public.drivers where email like 'demo-rental-%@example.com');
--   delete from public.rental_checkins where vehicle_id in (select id from public.vehicles where registration_number like 'RFDEMO %');
--   delete from public.rental_checkin_tokens where vehicle_id in (select id from public.vehicles where registration_number like 'RFDEMO %');
--   delete from public.rental_handovers where vehicle_id in (select id from public.vehicles where registration_number like 'RFDEMO %');
--   delete from public.rental_agreements where vehicle_id in (select id from public.vehicles where registration_number like 'RFDEMO %');
--   delete from public.rental_fines where vehicle_id in (select id from public.vehicles where registration_number like 'RFDEMO %');
--   delete from public.rental_impoundments where vehicle_id in (select id from public.vehicles where registration_number like 'RFDEMO %');
--   delete from public.rental_deactivations where driver_id in (select id from public.drivers where email like 'demo-rental-%@example.com');
--   delete from public.rental_insurance_cover where vehicle_id in (select id from public.vehicles where registration_number like 'RFDEMO %');
--   delete from public.rental_compliance_items where vehicle_id in (select id from public.vehicles where registration_number like 'RFDEMO %')
--      or driver_id in (select id from public.drivers where email like 'demo-rental-%@example.com');
--   delete from public.rental_vehicle_status_log where vehicle_id in (select id from public.vehicles where registration_number like 'RFDEMO %');
--   delete from public.rental_vehicle_profiles where vehicle_id in (select id from public.vehicles where registration_number like 'RFDEMO %');
--   delete from public.rental_driver_profiles where driver_id in (select id from public.drivers where email like 'demo-rental-%@example.com');
--   delete from public.vehicle_cost_items where vehicle_id in (select id from public.vehicles where registration_number like 'RFDEMO %');
--   alter table public.rental_ledger enable trigger rental_ledger_append_only;
--   alter table public.rental_allocations enable trigger rental_allocations_append_only;
--   -- the demo vehicles and drivers stay as plain Rental Fleet records (retire them in the UI if wanted;
--   -- approved workshop bills are locked by design and stay).
--   commit;
-- =============================================================================

-- Session-local helpers (dropped with the session): record a confirmed payment / a charge with instalments.
create or replace function pg_temp.seed_pay(p_org uuid, p_driver uuid, p_amount numeric, p_method text, p_on date, p_by text, p_deposit boolean)
returns void
language plpgsql
as $f$
declare
  v_id uuid := gen_random_uuid();
  v_ledger uuid;
  v_at timestamptz := ((p_on)::timestamp + time '10:00') at time zone 'Africa/Johannesburg';
begin
  insert into public.rental_payments (id, organisation_id, driver_id, agreement_id, amount, method, source, received_by, received_on, reference, deposit_marked)
  values (v_id, p_org, p_driver,
          (select a.id from public.rental_agreements a where a.driver_id = p_driver order by a.created_at desc limit 1),
          p_amount, p_method, 'office', p_by, p_on, 'DEMO-RENTAL-SEED', p_deposit);
  perform public.rental_i_confirm_payment(v_id, p_amount, null);
  select ledger_id into v_ledger from public.rental_payments where id = v_id;
  -- backdate the posting and everything it allocated to the day the money arrived
  update public.rental_ledger set created_at = v_at where id = v_ledger;
  update public.rental_payments set confirmed_at = v_at where id = v_id;
  update public.rental_allocations set created_at = v_at where source_ledger_id = v_ledger;
  update public.rental_ledger set created_at = v_at where entry_type = 'deposit_in' and ref_id in (
    select charge_ledger_id from public.rental_allocations where source_ledger_id = v_ledger);
end;
$f$;

create or replace function pg_temp.seed_charge(p_org uuid, p_driver uuid, p_agreement uuid, p_type text, p_amount numeric, p_reason text, p_instalments jsonb)
returns void
language plpgsql
as $f$
declare
  e jsonb;
  v_group uuid := gen_random_uuid();
  v_i int := 0;
  v_n int := jsonb_array_length(p_instalments);
begin
  for e in select * from jsonb_array_elements(p_instalments) loop
    v_i := v_i + 1;
    insert into public.rental_ledger (organisation_id, driver_id, agreement_id, vehicle_id, bucket, entry_type, amount, due_date, reason, document_path,
                                      instalment_group, instalment_no, instalment_total, note)
    values (p_org, p_driver, p_agreement, (select vehicle_id from public.rental_agreements where id = p_agreement), 'account', p_type,
            (e->>'amount')::numeric, (e->>'due_date')::date, p_reason, p_org || '/charges/demo-' || p_type || '.pdf', v_group, v_i, v_n, 'DEMO-RENTAL-SEED');
  end loop;
  perform public.rental_i_allocate(p_driver, null, null);
end;
$f$;

do $seed$
declare
  m constant text := 'DEMO-RENTAL-SEED';
  v_org uuid;
  v_scale uuid;
  v_today date := (now() at time zone 'Africa/Johannesburg')::date;
  w0 date := public.rental_week_start((now() at time zone 'Africa/Johannesburg')::date);
  v_supplier uuid := md5(m || 'sup')::uuid;
  veh uuid[];
  drv uuid[];
  agr uuid[];
  ins uuid;
  v_id uuid;
  n int;
  i int;
  k int;
  bill record;
  g record;
  v_odo int;
  v_ck uuid;
  v_tok uuid;
  v_h uuid;
  v_fine uuid;
  v_start date;
begin
  select id into v_org from public.organisations where slug = 'cape-shuttle-ops' and deleted_at is null;
  if v_org is null then
    raise notice 'demo org cape-shuttle-ops not found: nothing seeded';
    return;
  end if;

  veh := array(select md5(m || 'veh' || x)::uuid from generate_series(1, 5) x);
  drv := array(select md5(m || 'drv' || x)::uuid from generate_series(1, 6) x);
  agr := array(select md5(m || 'agr' || x)::uuid from generate_series(1, 5) x);

  -- ---- clean what this seed created ---------------------------------------------------------
  alter table public.rental_ledger disable trigger rental_ledger_append_only;
  alter table public.rental_allocations disable trigger rental_allocations_append_only;

  delete from public.rental_allocations where driver_id = any (drv);
  delete from public.rental_payments where driver_id = any (drv);
  delete from public.rental_ledger where driver_id = any (drv);
  delete from public.rental_closed_debts where driver_id = any (drv);
  delete from public.rental_checkins where vehicle_id = any (veh);
  delete from public.rental_checkin_tokens where vehicle_id = any (veh);
  delete from public.rental_handovers where vehicle_id = any (veh);
  delete from public.rental_agreements where vehicle_id = any (veh) or driver_id = any (drv);
  delete from public.rental_fines where vehicle_id = any (veh);
  delete from public.rental_impoundments where vehicle_id = any (veh);
  delete from public.rental_deactivations where driver_id = any (drv);
  delete from public.rental_insurance_cover where vehicle_id = any (veh);
  delete from public.rental_compliance_items where vehicle_id = any (veh) or driver_id = any (drv);
  delete from public.rental_vehicle_status_log where vehicle_id = any (veh);
  delete from public.rental_vehicle_profiles where vehicle_id = any (veh);
  delete from public.rental_driver_profiles where driver_id = any (drv);
  delete from public.vehicle_cost_items where vehicle_id = any (veh);

  -- ---- plan: Scale (the module and the Profitability tab need it) ----------------------------
  select id into v_scale from public.plans where code = 'scale';
  if v_scale is not null then
    insert into public.subscriptions (organisation_id, plan_id, status) values (v_org, v_scale, 'active')
    on conflict (organisation_id) do update set plan_id = excluded.plan_id, status = 'active';
  end if;

  -- ---- vehicles and drivers (Rental Fleet) -------------------------------------------------
  insert into public.vehicles (id, organisation_id, name, registration_number, status, fleet_label, make, model, model_year, colour,
                               license_disc_expires_on, operating_permit_number, operating_permit_expires_on)
  values
    (veh[1], v_org, 'Rental A - Toyota Corolla Quest', 'RFDEMO 001 GP', 'active', 'rental_fleet', 'Toyota', 'Corolla Quest', 2022, 'White', v_today + 300, 'OP-DEMO-001', v_today + 280),
    (veh[2], v_org, 'Rental B - Suzuki Dzire',         'RFDEMO 002 GP', 'active', 'rental_fleet', 'Suzuki', 'Dzire', 2021, 'Silver', v_today + 45, 'OP-DEMO-002', v_today + 6),
    (veh[3], v_org, 'Rental C - VW Polo Vivo',         'RFDEMO 003 GP', 'active', 'rental_fleet', 'Volkswagen', 'Polo Vivo', 2020, 'Grey', v_today + 25, 'OP-DEMO-003', v_today + 150),
    (veh[4], v_org, 'Rental D - Hyundai Grand i10',    'RFDEMO 004 GP', 'active', 'rental_fleet', 'Hyundai', 'Grand i10', 2022, 'Blue', v_today + 200, 'OP-DEMO-004', v_today + 55),
    (veh[5], v_org, 'Rental E - Kia Picanto',          'RFDEMO 005 GP', 'active', 'rental_fleet', 'Kia', 'Picanto', 2019, 'Red', v_today + 120, 'OP-DEMO-005', v_today + 90)
  on conflict (id) do update set
    deleted_at = null, status = 'active', fleet_label = 'rental_fleet', name = excluded.name,
    license_disc_expires_on = excluded.license_disc_expires_on, operating_permit_expires_on = excluded.operating_permit_expires_on;

  insert into public.drivers (id, organisation_id, full_name, email, phone, status, fleet_label, license_number, license_expires_on, pdp_number, pdp_expires_on)
  values
    (drv[1], v_org, 'Thabo Demo-Mokoena',   'demo-rental-1@example.com', '+27 82 555 0101', 'active', 'rental_fleet', 'DEMO-L-001', v_today + 700, 'DEMO-P-001', v_today + 400),
    (drv[2], v_org, 'Lindiwe Demo-Khumalo', 'demo-rental-2@example.com', '+27 82 555 0102', 'active', 'rental_fleet', 'DEMO-L-002', v_today + 500, 'DEMO-P-002', v_today + 300),
    (drv[3], v_org, 'Sipho Demo-Dlamini',   'demo-rental-3@example.com', '+27 82 555 0103', 'active', 'rental_fleet', 'DEMO-L-003', v_today + 600, 'DEMO-P-003', v_today + 350),
    (drv[4], v_org, 'Nomsa Demo-Zulu',      'demo-rental-4@example.com', '+27 82 555 0104', 'active', 'rental_fleet', 'DEMO-L-004', v_today + 650, 'DEMO-P-004', v_today + 380),
    (drv[5], v_org, 'Bongani Demo-Ndlovu',  'demo-rental-5@example.com', '+27 82 555 0105', 'active', 'rental_fleet', 'DEMO-L-005', v_today + 420, 'DEMO-P-005', v_today + 250),
    (drv[6], v_org, 'Mandla Demo-Sithole',  'demo-rental-6@example.com', '+27 82 555 0106', 'active', 'rental_fleet', 'DEMO-L-006', v_today + 800, 'DEMO-P-006', v_today + 500)
  on conflict (id) do update set
    deleted_at = null, status = 'active', fleet_label = 'rental_fleet', full_name = excluded.full_name, phone = excluded.phone,
    license_expires_on = excluded.license_expires_on, pdp_expires_on = excluded.pdp_expires_on;

  -- ---- profiles, compliance, insurance ------------------------------------------------------
  insert into public.rental_vehicle_profiles (vehicle_id, organisation_id, status, key_location, spare_key_location, tracker_provider, tracker_reference, tracker_working, notes)
  select veh[x], v_org, 'available',
         case x when 5 then 'Owner key NOT returned (driver absconded)' else 'Key with driver' end,
         case x when 5 then 'Spare key in the office safe, tag K-05' else 'Office safe, tag K-0' || x end,
         'TrackIt', 'T-55' || (10 + x), x <> 5, m
    from generate_series(1, 5) x;

  insert into public.rental_driver_profiles (driver_id, organisation_id, status, is_foreign, emergency_contact_name, emergency_contact_phone, platform_name, platform_profile_ref)
  select drv[x], v_org, 'approved', x = 5,
         'Emergency Contact ' || x, '+27 83 555 02' || (10 + x), case when x % 2 = 0 then 'Bolt' else 'Uber' end, 'DEMO-PLATFORM-' || x
    from generate_series(1, 6) x;

  for i in 1..6 loop
    insert into public.rental_compliance_items (organisation_id, driver_id, item_key, present, expires_on, note) values
      (v_org, drv[i], 'id_document', true, null, m),
      (v_org, drv[i], 'proof_of_address', true, null, m),
      (v_org, drv[i], 'platform_profile', true, null, m);
  end loop;
  insert into public.rental_compliance_items (organisation_id, driver_id, item_key, present, expires_on, note)
  values (v_org, drv[5], 'work_permit', true, v_today + 200, m);
  insert into public.rental_compliance_items (organisation_id, vehicle_id, item_key, present, expires_on, note)
  select v_org, veh[x], 'cof_roadworthy', true, v_today + (array[200, 100, 20, 55, 400])[x], m from generate_series(1, 5) x;

  for i in 1..5 loop
    insert into public.rental_insurance_cover (id, organisation_id, vehicle_id, insurer, policy_number, valid_from, valid_to, covers_vehicle, confirmed_at)
    values (md5(m || 'ins' || i)::uuid, v_org, veh[i], 'Demo Mutual (FAKE)', 'DEMO-POL-' || i, v_today - 200, v_today + 165, true, now());
    insert into public.rental_insurance_drivers (insurance_id, driver_id, organisation_id)
    values (md5(m || 'ins' || i)::uuid, drv[i], v_org);
  end loop;
  -- V1's policy names Thabo only: relief driver Mandla (drv 6) is NOT named, so his gate fails.

  -- ---- agreements ---------------------------------------------------------------------------
  insert into public.rental_agreements (id, organisation_id, vehicle_id, driver_id, weekly_rent, payment_day, deposit_required, deposit_plan_weekly,
                                        reduced_rent_rules, start_date, status, signed_at, signed_document_path) values
    (agr[1], v_org, veh[1], drv[1], 2500, 1, 5000, null, 'Rent reduced to R1 250 per week while the car is in the workshop for more than 3 days.', w0 - 28, 'draft', now(), v_org || '/agreements/demo-1.pdf'),
    (agr[2], v_org, veh[2], drv[2], 2500, 1, 3000, 200,  null, w0 - 28, 'draft', now(), v_org || '/agreements/demo-2.pdf'),
    (agr[3], v_org, veh[3], drv[3], 2400, 1, 2000, null, null, w0 - 35, 'draft', now(), v_org || '/agreements/demo-3.pdf'),
    (agr[4], v_org, veh[4], drv[4], 2300, 1, 3000, null, 'Rent R1 150 per week while deactivated or impounded.', w0 - 21, 'draft', now(), v_org || '/agreements/demo-4.pdf'),
    (agr[5], v_org, veh[5], drv[5], 2200, 1, 3000, null, null, w0 - 42, 'draft', now(), v_org || '/agreements/demo-5.pdf');
  insert into public.rental_agreement_drivers (agreement_id, driver_id, organisation_id, role)
  select agr[x], drv[x], v_org, 'main' from generate_series(1, 5) x;
  insert into public.rental_agreement_drivers (agreement_id, driver_id, organisation_id, role) values (agr[1], drv[6], v_org, 'relief');

  -- ---- handovers (with fake photo rows; the image files are not seeded) ---------------------------
  for i in 1..5 loop
    v_start := (select start_date from public.rental_agreements where id = agr[i]);
    v_h := md5(m || 'ho' || i)::uuid;
    insert into public.rental_handovers (id, organisation_id, agreement_id, vehicle_id, driver_id, kind, occurred_at, odometer, fuel_level,
                                         spare_wheel, jack, tools, keys_count, tracker_working, driver_signed_at, office_signed_at)
    values (v_h, v_org, agr[i], veh[i], drv[i], 'handover', ((v_start + 0)::timestamp + time '09:00') at time zone 'Africa/Johannesburg',
            30000 + i * 5000, 'full', true, true, true, 2, true,
            ((v_start)::timestamp + time '09:10') at time zone 'Africa/Johannesburg', ((v_start)::timestamp + time '09:10') at time zone 'Africa/Johannesburg');
    insert into public.rental_handover_photos (organisation_id, handover_id, angle, storage_path, taken_at)
    select v_org, v_h, a, v_org || '/handovers/' || v_h || '/' || a || '.jpg', ((v_start)::timestamp + time '09:05') at time zone 'Africa/Johannesburg'
      from unnest(array['dash_odometer', 'front_left', 'front_right', 'rear_left', 'rear_right']) a;
  end loop;

  -- ---- impound and deactivation first, so the weekly charge sees them ------------------------
  insert into public.rental_impoundments (organisation_id, vehicle_id, driver_id, place, impounded_on, fees, fee_payer, rent_effect, reduced_rent, notes)
  values (v_org, veh[4], drv[4], 'Metro Pound, Epping (FAKE)', v_today - 6, 1850, 'driver', 'reduced', 1150, 'Towed after an expired licence disc was reported (demo).');
  insert into public.rental_deactivations (organisation_id, driver_id, platform, deactivated_on, reason, rent_effect, reduced_rent)
  values (v_org, drv[4], 'Bolt', v_today - 6, 'Rating below the platform minimum (demo)', 'reduced', 1150);

  -- ---- agreements go live, charges, payments (all through the internal money functions) -----------
  update public.rental_agreements set status = 'active' where id = any (agr);

  -- D1 Thabo: paid up (deposit R5 000 + five weeks of rent)
  perform public.rental_i_charge_agreement(agr[1], v_today);
  perform pg_temp.seed_pay(v_org, drv[1], 5000, 'eft', w0 - 28, null, true);
  perform pg_temp.seed_pay(v_org, drv[1], 7500, 'eft', w0 - 14, null, false);
  perform pg_temp.seed_pay(v_org, drv[1], 5000, 'cash', w0 - 1, 'Anele (office)', false);

  -- D2 Lindiwe: earlier weeks paid, then the payment-order example
  perform public.rental_i_charge_agreement(agr[2], w0 - 7);
  perform pg_temp.seed_pay(v_org, drv[2], 1000, 'eft', w0 - 28, null, true);
  perform pg_temp.seed_pay(v_org, drv[2], 4 * 2500 + 4 * 200, 'eft', w0 - 8, null, false);
  -- a fine charged in two instalments of R300: one overdue, one next week
  perform pg_temp.seed_charge(v_org, drv[2], agr[2], 'fine', 600, 'Speeding R300 + R300 (demo notice DEMO-N-2001)', jsonb_build_array(
    jsonb_build_object('amount', 300, 'due_date', v_today - 3), jsonb_build_object('amount', 300, 'due_date', w0 + 7)));
  perform public.rental_i_charge_agreement(agr[2], v_today);   -- this week's R2 500 rent + R200 top-up
  perform pg_temp.seed_pay(v_org, drv[2], 2600, 'eft', v_today, null, false);

  -- D3 Sipho: two weeks paid, then four unpaid -> over cap (cap = deposit held R2 000)
  perform public.rental_i_charge_agreement(agr[3], v_today);
  perform pg_temp.seed_pay(v_org, drv[3], 2000, 'cash', w0 - 35, 'Anele (office)', true);
  perform pg_temp.seed_pay(v_org, drv[3], 4800, 'eft', w0 - 28, null, false);
  perform pg_temp.seed_charge(v_org, drv[3], agr[3], 'fine', 750, 'Red light fine, nominated to Sipho (demo)', jsonb_build_array(
    jsonb_build_object('amount', 250, 'due_date', v_today - 7), jsonb_build_object('amount', 250, 'due_date', v_today),
    jsonb_build_object('amount', 250, 'due_date', v_today + 7)));

  -- D4 Nomsa: reduced rent since the deactivation / impound, part paid
  perform public.rental_i_charge_agreement(agr[4], v_today);
  perform pg_temp.seed_pay(v_org, drv[4], 3000, 'eft', w0 - 21, null, true);
  perform pg_temp.seed_pay(v_org, drv[4], 4600, 'eft', w0 - 7, null, false);
  perform pg_temp.seed_charge(v_org, drv[4], agr[4], 'excess', 1500, 'Insurance excess, rear bumper (demo claim DEMO-C-77)', jsonb_build_array(
    jsonb_build_object('amount', 750, 'due_date', v_today + 3), jsonb_build_object('amount', 750, 'due_date', v_today + 10)));

  -- D5 Bongani: paid two weeks, then absconded
  perform public.rental_i_charge_agreement(agr[5], w0 - 21);
  perform pg_temp.seed_pay(v_org, drv[5], 3000, 'eft', w0 - 42, null, true);
  perform pg_temp.seed_pay(v_org, drv[5], 4400, 'eft', w0 - 36, null, false);
  perform pg_temp.seed_charge(v_org, drv[5], agr[5], 'repair', 1800, 'Rear damage repair contribution (demo)', jsonb_build_array(
    jsonb_build_object('amount', 1800, 'due_date', w0 - 21)));
  perform public.rental_i_end_agreement(agr[5], 'absconding', w0 - 14 + 2, 'Driver stopped answering and the car left its usual area (demo)', null);
  perform public.rental_i_settle_deposit(agr[5], null, null);

  -- vehicle states
  perform public.rental_i_set_vehicle_status(veh[1], 'rented', m);
  perform public.rental_i_set_vehicle_status(veh[2], 'rented', m);
  perform public.rental_i_set_vehicle_status(veh[3], 'rented', m);
  perform public.rental_i_set_vehicle_status(veh[4], 'impounded', m);
  perform public.rental_i_set_vehicle_status(veh[5], 'missing', m);
  -- the absconded driver's car has been missing for 12 days (drives the 'off the road' days on the Rental fleet tab)
  update public.rental_vehicle_profiles set status_changed_at = now() - interval '12 days' where vehicle_id = veh[5];
  update public.rental_driver_profiles set status = 'deactivated', status_note = 'Bolt deactivation (demo)' where driver_id = drv[4];
  update public.rental_driver_profiles set status = 'ended', status_note = 'Absconded (demo)' where driver_id = drv[5];

  -- ---- fines on V3 (holder at the offence time = Sipho) ------------------------------------------
  insert into public.rental_fines (id, organisation_id, vehicle_id, driver_id, offence_at, notice_number, authority, amount, issued_on, due_on, nomination_deadline, status, document_path) values
    (md5(m || 'fine1')::uuid, v_org, veh[3], drv[3], (v_today - 20)::timestamp at time zone 'Africa/Johannesburg' + interval '14 hours', 'DEMO-N-3001', 'City of Cape Town (FAKE)', 750, v_today - 16, v_today + 14, v_today + 5, 'received', v_org || '/fines/demo-3001.pdf'),
    (md5(m || 'fine2')::uuid, v_org, veh[3], drv[3], (v_today - 25)::timestamp at time zone 'Africa/Johannesburg' + interval '9 hours', 'DEMO-N-3002', 'Joburg Metro Police (FAKE)', 500, v_today - 21, v_today + 9, v_today + 1, 'received', v_org || '/fines/demo-3002.pdf'),
    (md5(m || 'fine3')::uuid, v_org, veh[3], drv[3], (v_today - 40)::timestamp at time zone 'Africa/Johannesburg' + interval '17 hours', 'DEMO-N-3003', 'Ekurhuleni Traffic (FAKE)', 1000, v_today - 36, v_today - 6, v_today - 3, 'received', v_org || '/fines/demo-3003.pdf'),
    (md5(m || 'fine4')::uuid, v_org, veh[3], drv[3], (v_today - 60)::timestamp at time zone 'Africa/Johannesburg' + interval '11 hours', 'DEMO-N-3004', 'City of Cape Town (FAKE)', 400, v_today - 55, v_today - 25, v_today - 30, 'transferred', v_org || '/fines/demo-3004.pdf');
  update public.rental_fines set charged_at = now() where id = md5(m || 'fine1')::uuid;  -- charged to the driver; nomination tracking continues

  -- ---- check-ins ---------------------------------------------------------------------------------
  -- weeks submitted per driver: D1 all five previous, D2 all four, D3 the first three only (two missed in a row),
  -- D4 four with a flagged jump, D5 two before absconding
  for g in
    select * from (values
      (1, w0 - 28), (1, w0 - 21), (1, w0 - 14), (1, w0 - 7),
      (2, w0 - 28), (2, w0 - 21), (2, w0 - 14), (2, w0 - 7),
      (3, w0 - 35), (3, w0 - 28), (3, w0 - 21),
      (4, w0 - 21), (4, w0 - 14), (4, w0 - 7),
      (5, w0 - 42), (5, w0 - 35)
    ) as c(d, wk)
  loop
    v_ck := md5(m || 'ck' || g.d || g.wk)::uuid;
    v_tok := md5(m || 'tok' || g.d || g.wk)::uuid;
    -- a different weekly distance per car (V5 absconded after two weeks)
    v_odo := 30000 + g.d * 5000 + ((g.wk - (select start_date from public.rental_agreements where id = agr[g.d])) / 7 + 1) * (array[840, 1120, 490, 610, 700])[g.d];
    insert into public.rental_checkin_tokens (id, organisation_id, agreement_id, vehicle_id, driver_id, week_start, token_hash, expires_at, locked_at)
    values (v_tok, v_org, agr[g.d], veh[g.d], drv[g.d], g.wk, encode(sha256(convert_to(m || 'unusable' || g.d || g.wk, 'UTF8')), 'hex'),
            ((g.wk + 9)::timestamp at time zone 'Africa/Johannesburg'), ((g.wk + 6)::timestamp + time '17:30') at time zone 'Africa/Johannesburg');
    insert into public.rental_checkins (id, organisation_id, agreement_id, vehicle_id, driver_id, token_id, week_start, submitted_at, odometer,
                                        odometer_flags, odometer_status, all_ok, issues, needs_attention)
    values (v_ck, v_org, agr[g.d], veh[g.d], drv[g.d], v_tok, g.wk, ((g.wk + 6)::timestamp + time '17:30') at time zone 'Africa/Johannesburg',
            v_odo,
            case when g.d = 4 and g.wk = w0 - 7 then array['jump_over_limit'] else '{}'::text[] end,
            case when g.d = 4 and g.wk = w0 - 7 then 'flagged' else 'accepted' end,
            not (g.d = 2 and g.wk = w0 - 7),
            case when g.d = 2 and g.wk = w0 - 7 then array['brakes'] else '{}'::text[] end,
            g.d = 2 and g.wk = w0 - 7);
    if g.d = 4 and g.wk = w0 - 7 then
      update public.rental_checkins set odometer = v_odo + 5200 where id = v_ck;   -- 5 200 km in a week (limit 3 000)
    end if;
    insert into public.rental_checkin_photos (organisation_id, checkin_id, kind, storage_path, taken_at)
    select v_org, v_ck, kind, v_org || '/checkins/' || v_ck || '/' || kind || '.jpg', ((g.wk + 6)::timestamp + time '17:30') at time zone 'Africa/Johannesburg'
      from unnest(array['dash_odometer', 'selfie']) kind;
  end loop;

  -- The testable link: Thabo, this week, not yet submitted. Plain token: demo_rental_fleet.README.txt (DEMO ONLY).
  insert into public.rental_checkin_tokens (id, organisation_id, agreement_id, vehicle_id, driver_id, week_start, token_hash, expires_at)
  values (md5(m || 'tok-live')::uuid, v_org, agr[1], veh[1], drv[1], w0,
          'df78b1b8d53d037383332e4ded0807ddc042bf18a3402f31d82c6160eeb39c91',
          ((w0 + 7 + 2)::timestamp at time zone 'Africa/Johannesburg'));

  -- ---- maintenance (approved bills are locked: inserted once, never rewritten) -------------------
  insert into public.suppliers (id, organisation_id, name) values (v_supplier, v_org, 'Rental Demo Workshop (FAKE)')
  on conflict (id) do update set deleted_at = null;
  for bill in
    select * from (values (1, 1250, 20), (3, 2100, 9), (4, 3400, 12), (2, 650, 30)) as b(veh_no, amount, days_ago)
  loop
    v_id := md5(m || 'bill' || bill.veh_no)::uuid;
    insert into public.workshop_bills (id, organisation_id, supplier_id, vehicle_id, bill_date, invoice_ref, vat_mode, vat_rate,
                                       subtotal_excl, vat_amount, total_incl, currency, status)
    values (v_id, v_org, v_supplier, veh[bill.veh_no], v_today - bill.days_ago, m || '-' || bill.veh_no, 'exclusive', 15,
            bill.amount, round(bill.amount * 0.15, 2), round(bill.amount * 1.15, 2), 'ZAR', 'draft')
    on conflict (id) do nothing;
  end loop;
  update public.workshop_bills set status = 'approved', approved_at = now()
   where organisation_id = v_org and invoice_ref like m || '%' and status = 'draft';

  -- ---- vehicle costs (00126) so the Rental Fleet profitability tab has the full picture -----------
  insert into public.vehicle_cost_items (organisation_id, vehicle_id, kind, name, frequency, amount, start_date, end_date) values
    (v_org, veh[1], 'finance',   'Vehicle finance', 'monthly', 4800, date '2025-03-01', date '2029-02-28'),
    (v_org, veh[1], 'insurance', 'Insurance',       'monthly',  950, null, null),
    (v_org, veh[2], 'finance',   'Vehicle finance', 'monthly', 4200, date '2024-06-01', date '2028-05-31'),
    (v_org, veh[2], 'insurance', 'Insurance',       'monthly',  900, null, null),
    (v_org, veh[3], 'insurance', 'Insurance',       'monthly',  870, null, null),
    (v_org, veh[3], 'custom',    'Tracker',         'monthly',  180, date '2024-01-01', null),
    (v_org, veh[4], 'finance',   'Vehicle finance', 'monthly', 4500, date '2025-09-01', date '2030-08-31'),
    (v_org, veh[4], 'insurance', 'Insurance',       'monthly',  930, null, null),
    (v_org, veh[5], 'insurance', 'Insurance',       'monthly',  800, null, null);

  -- ---- sanity notices ---------------------------------------------------------------------------
  select count(*) into n from public.rental_i_gate_check(agr[1], drv[1]) x where not x.ok;
  raise notice 'seed: Thabo gate failures (expect 0): %', n;
  select count(*) into n from public.rental_i_gate_check(agr[1], drv[6]) x where not x.ok;
  raise notice 'seed: Mandla gate failures (expect 1, insurance not naming him): %', n;
  raise notice 'seed: Sipho over cap (expect true): %', (select over_cap from public.rental_i_position(drv[3]));
  raise notice 'seed: done for org % on %', v_org, v_today;

  alter table public.rental_ledger enable trigger rental_ledger_append_only;
  alter table public.rental_allocations enable trigger rental_allocations_append_only;
end;
$seed$;
