-- =============================================================================
-- J02: DEMO ONLY - fake WNS rows in Demo Yaseen Org + Demo Fadia Org, so the
--   one-off WNS company merge (J03) can be rehearsed. Run AFTER 00090.
--
--   Same guard as 00090: runs only where the Cape Shuttle Ops demo org exists
--   (goops-demo) or on the local throwaway test DB (workops_audit). A no-op
--   with a NOTICE anywhere else, and when the 00090 demo orgs are missing or
--   the WNS rows are already present. Cape Shuttle Ops is never read or written.
--
--   Every name / plate / email is FAKE. All ids are fixed (5eed0000-...-4xxx)
--   so rollback-J02_demo_wns_seed.sql can delete exactly these rows.
--
--   Yaseen Org : 'Demo WNS Global Services SA (Pty) Ltd'  (survivor in the merge)
--   Fadia Org  : 'Demo WNS'                               (duplicate in the merge)
--   Deliberate collisions for the merge to resolve:
--     * both WNS have a route price labelled 'Airport -> Demo WNS Campus'
--       (route_prices_active_label_uidx);
--     * the demo ops clerk (manager in both orgs, so ONE merged target
--       membership) is scoped to BOTH WNS companies
--       (member_scopes (membership_id, company_id) unique).
--   A company_manager login may only be linked to ONE company (trigger
--   guard_company_manager_member_scope), so the Fadia-only WNS portal login
--   below is scoped to Fadia WNS alone.
--   Fadia WNS also carries a row in every other company-referencing table:
--   trips, invoices, invoice_lines.trip_company_id, rate_cards, vehicles,
--   routes, pay_rates, sites, employees, fuel_fillups.
-- Rollback: rollback-J02_demo_wns_seed.sql
-- =============================================================================

do $seed$
declare
  o_y constant uuid := '5eed0000-0000-4000-8000-000000000001';
  o_f constant uuid := '5eed0000-0000-4000-8000-000000000002';
  u_yaseen  constant uuid := '5eed0000-0000-4000-8000-000000000101';
  u_faadiah constant uuid := '5eed0000-0000-4000-8000-000000000102';
  u_wns     constant uuid := '5eed0000-0000-4000-8000-000000000106';
  d_yaseen  constant uuid := '5eed0000-0000-4000-8000-000000001101';
  d_shaheed constant uuid := '5eed0000-0000-4000-8000-000000002101';
  v_y1 constant uuid := '5eed0000-0000-4000-8000-000000001201';
  v_f1 constant uuid := '5eed0000-0000-4000-8000-000000002201';
  c_y_wns constant uuid := '5eed0000-0000-4000-8000-000000004001';
  c_f_wns constant uuid := '5eed0000-0000-4000-8000-000000004002';
  rc_y_wns constant uuid := '5eed0000-0000-4000-8000-000000004101';
  rc_f_wns constant uuid := '5eed0000-0000-4000-8000-000000004102';
  rp_y_wns constant uuid := '5eed0000-0000-4000-8000-000000004201';
  rp_f_wns constant uuid := '5eed0000-0000-4000-8000-000000004202';
  r_f_wns  constant uuid := '5eed0000-0000-4000-8000-000000004301';
  v_f_wns  constant uuid := '5eed0000-0000-4000-8000-000000004302';
  s_f_wns  constant uuid := '5eed0000-0000-4000-8000-000000004303';
  e_f_wns  constant uuid := '5eed0000-0000-4000-8000-000000004304';
  pr_f_wns constant uuid := '5eed0000-0000-4000-8000-000000004305';
  ff_f_wns constant uuid := '5eed0000-0000-4000-8000-000000004306';
  t_y_wns  constant uuid := '5eed0000-0000-4000-8000-000000004401';
  t_f_wns  constant uuid := '5eed0000-0000-4000-8000-000000004402';
  i_f_wns  constant uuid := '5eed0000-0000-4000-8000-000000004501';
  m_f_wns  constant uuid := '5eed0000-0000-4000-8000-000000004602';
  u_clerk  constant uuid := '5eed0000-0000-4000-8000-000000000103';
  v_has_col boolean;
begin
  if not (
    exists (select 1 from public.organisations where id = 'a1000000-0000-4000-8000-000000000001')
    or current_database() = 'workops_audit'
  ) then
    raise notice 'J02: not the goops-demo / local test database; demo WNS seed skipped';
    return;
  end if;
  if (select count(*) from public.organisations where id in (o_y, o_f)) <> 2 then
    raise notice 'J02: Demo Yaseen / Fadia orgs (00090) not present; demo WNS seed skipped';
    return;
  end if;
  if exists (select 1 from public.companies where id in (c_y_wns, c_f_wns)) then
    raise notice 'J02: demo WNS rows already present; seed skipped';
    return;
  end if;

  -- WNS company-manager login (fake, no password)
  insert into auth.users (instance_id, id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', u_wns, 'authenticated', 'authenticated',
          'demo-jacobs-wns@example.com', '{"provider":"email","providers":["email"]}',
          '{"full_name":"Demo WNS Contact"}', now(), now())
  on conflict (id) do nothing;
  select exists (
    select 1 from information_schema.columns
    where table_schema = 'auth' and table_name = 'users' and column_name = 'email_confirmed_at'
  ) into v_has_col;
  if v_has_col then
    update auth.users
    set email_confirmed_at = coalesce(email_confirmed_at, now()),
        confirmation_token = coalesce(confirmation_token, ''),
        recovery_token = coalesce(recovery_token, ''),
        email_change_token_new = coalesce(email_change_token_new, ''),
        email_change = coalesce(email_change, '')
    where id = u_wns;
  end if;
  insert into public.profiles (id, email, full_name)
  values (u_wns, 'demo-jacobs-wns@example.com', 'Demo WNS Contact')
  on conflict (id) do update set email = excluded.email, full_name = excluded.full_name;

  insert into public.organisation_members (id, organisation_id, user_id, role, status, created_by) values
    (m_f_wns, o_f, u_wns, 'company_manager', 'active', u_faadiah);

  insert into public.companies (id, organisation_id, name, code, contact_email, status, created_by) values
    (c_y_wns, o_y, 'Demo WNS Global Services SA (Pty) Ltd', 'DEMO-WNS', 'ap@wns-demo.example.com', 'active', u_yaseen),
    (c_f_wns, o_f, 'Demo WNS',                              'DEMO-WNS', 'ap@wns-demo.example.com', 'active', u_faadiah);

  insert into public.member_scopes (id, organisation_id, membership_id, company_id) values
    ('5eed0000-0000-4000-8000-000000004603', o_f, m_f_wns, c_f_wns);
  insert into public.member_scopes (id, organisation_id, membership_id, company_id)
  select '5eed0000-0000-4000-8000-000000004604', o_y, m.id, c_y_wns
    from public.organisation_members m where m.organisation_id = o_y and m.user_id = u_clerk;
  insert into public.member_scopes (id, organisation_id, membership_id, company_id)
  select '5eed0000-0000-4000-8000-000000004605', o_f, m.id, c_f_wns
    from public.organisation_members m where m.organisation_id = o_f and m.user_id = u_clerk;

  insert into public.rate_cards (id, organisation_id, company_id, name, line_type, unit, unit_amount, effective_from, created_by) values
    (rc_y_wns, o_y, c_y_wns, 'Demo WNS trip', 'trip', 'trip', 500, date '2026-01-01', u_yaseen),
    (rc_f_wns, o_f, c_f_wns, 'Demo WNS trip', 'trip', 'trip', 500, date '2026-01-01', u_faadiah);

  insert into public.route_prices (id, organisation_id, company_id, label, match_kind, stops, bidirectional, unit_amount, created_by) values
    (rp_y_wns, o_y, c_y_wns, 'Airport -> Demo WNS Campus', 'exact', array['Airport', 'Demo WNS Campus'], true, 520.00, u_yaseen),
    (rp_f_wns, o_f, c_f_wns, 'Airport -> Demo WNS Campus', 'exact', array['Airport', 'Demo WNS Campus'], true, 520.00, u_faadiah);

  insert into public.routes (id, organisation_id, company_id, name, code, status, created_by)
  values (r_f_wns, o_f, c_f_wns, 'Demo WNS Shuttle', 'DEMO-WNS-1', 'active', u_faadiah);

  insert into public.vehicles (id, organisation_id, name, registration_number, vehicle_type, capacity, company_id, owner_tag, status, created_by)
  values (v_f_wns, o_f, 'Demo WNS Van', 'CA-DEMO-W1', 'van', 10, c_f_wns, 'fadia', 'active', u_faadiah);

  insert into public.sites (id, organisation_id, company_id, name)
  values (s_f_wns, o_f, c_f_wns, 'Demo WNS Campus');

  insert into public.employees (id, organisation_id, company_id, full_name)
  values (e_f_wns, o_f, c_f_wns, 'Demo WNS Employee');

  insert into public.pay_rates (id, organisation_id, company_id, name, subject_role, unit, unit_amount, effective_from, created_by)
  values (pr_f_wns, o_f, c_f_wns, 'Demo WNS driver per trip', 'driver', 'trip', 160, date '2026-01-01', u_faadiah);

  insert into public.fuel_fillups (id, organisation_id, vehicle_id, company_id, odometer_km, litres)
  values (ff_f_wns, o_f, v_f1, c_f_wns, 1000, 40);

  -- Two completed WNS trips (one per org); the Fadia one is billed.
  insert into public.trips (
    id, organisation_id, route_id, company_id, planned_start, planned_end, status,
    is_staff_transport, area_text, pax_count, staff_started_at, staff_completed_at,
    waybill_confirmed_at, created_by, updated_by, created_at, updated_at
  ) values
    (t_y_wns, o_y, null, c_y_wns, '2026-11-12 07:00+02', '2026-11-12 08:00+02', 'completed', true,
     'Airport -> Demo WNS Campus', 3, '2026-11-12 07:00+02', '2026-11-12 08:00+02', '2026-11-12 08:00+02',
     u_yaseen, u_yaseen, '2026-11-11 07:00+02', '2026-11-12 09:00+02'),
    (t_f_wns, o_f, null, c_f_wns, '2026-11-12 07:30+02', '2026-11-12 08:30+02', 'completed', true,
     'Airport -> Demo WNS Campus', 3, '2026-11-12 07:30+02', '2026-11-12 08:30+02', '2026-11-12 08:30+02',
     u_faadiah, u_faadiah, '2026-11-11 07:00+02', '2026-11-12 09:00+02');
  insert into public.trip_assignments (organisation_id, trip_id, driver_id, vehicle_id, assigned_by, assigned_at) values
    (o_y, t_y_wns, d_yaseen,  v_y1, u_yaseen,  '2026-11-11 07:00+02'),
    (o_f, t_f_wns, d_shaheed, v_f1, u_faadiah, '2026-11-11 07:00+02');

  insert into public.invoices (
    id, organisation_id, company_id, driver_id, period_start, period_end, status,
    subtotal, total, notes, generated_by, updated_by, owner_tag, created_at
  ) values
    (i_f_wns, o_f, c_f_wns, null, '2026-11-09', '2026-11-15', 'draft', 520, 520,
     'Demo WNS week 1', u_faadiah, u_faadiah, 'fadia', '2026-11-16 07:00+02');
  insert into public.invoice_lines (
    organisation_id, invoice_id, line_type, rate_card_id, route_price_id, trip_id, trip_company_id,
    rate_effective_on, description, quantity, unit_price, amount, price_overridden, priced_area_key
  ) values
    (o_f, i_f_wns, 'trip', rc_f_wns, rp_f_wns, t_f_wns, c_f_wns, '2026-01-01',
     '12/11/2026 07:30 | Demo WNS | 3 pax', 1, 520, 520, true,
     public.route_area_key('Airport -> Demo WNS Campus'));
end;
$seed$;
