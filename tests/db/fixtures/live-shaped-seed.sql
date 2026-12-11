-- =============================================================================
-- Live-shaped seed for scripts/local-db/run-release-live-shaped.sh (GO.md step 8)
-- =============================================================================
-- FAKE DATA ONLY. Every name, email (example.com), plate and amount is
-- invented. Nothing here was copied from any real database. Shaped like live
-- (main c9d4db2, before the GoOps v2 release) so the release migrations run
-- against rows that look like production:
--   * 3 orgs: Starter, Growth, no subscription
--   * 13 profiles: 1 platform owner, 3 org admins, 1 manager, 5 drivers,
--     2 employees, 1 company manager
--   * 1 driver with driver-week invoices (an invoice print override candidate)
--   * 5 legacy priced fuel fill-ups (money present, no fuel_type; one of them, in week B,
--     already has a STORED fuel invoice line on the issued invoice, normal non-zero
--     amount: live has 4 such lines and no R0 one) and 3 unpriced
--     driver-style fill-ups with no slip (2 on a vehicle with no company)
--   * a void invoice that still holds its trips (pre-00097 shape)
--   * a draft and an issued invoice
--   * 45 completed staff-transport trips (3 weeks x 15)
-- Runs as the postgres superuser on the BASELINE schema (no release columns).
-- =============================================================================

begin;

-- ids: 1e5e0000-0000-4000-8000-<12 digits>
create temporary table ls_ids (k text primary key, id uuid not null) on commit drop;
insert into ls_ids (k, id)
select k, ('1e5e0000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
from (values
  ('org_s', 1), ('org_g', 2), ('org_n', 3),
  ('u_owner', 11), ('u_admin_s', 12), ('u_admin_g', 13), ('u_admin_n', 14), ('u_manager_g', 15),
  ('u_drv1', 21), ('u_drv2', 22), ('u_drv3', 23), ('u_drv4', 24), ('u_drv5', 25),
  ('u_emp1', 31), ('u_emp2', 32), ('u_cmgr', 41),
  ('drv1', 121), ('drv2', 122), ('drv3', 123), ('drv4', 124), ('drv5', 125),
  ('co1', 201), ('co2', 202), ('co_s', 203),
  ('veh1', 301), ('veh2', 302), ('veh_s', 303), ('veh_nc', 304),
  ('emp1', 401), ('emp2', 402),
  ('rate_trip', 501),
  ('inv_void', 601), ('inv_issued', 602), ('inv_draft', 603), ('inv_drv_week', 604),
  ('fuel1', 701), ('fuel2', 702), ('fuel3', 703), ('fuel4', 704), ('fuel5', 705),
  ('fuel_u1', 711), ('fuel_u2', 712), ('fuel_u3', 713)
) v(k, n);

-- Users (profiles are created by the 00001 auth.users trigger)
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
select '00000000-0000-0000-0000-000000000000', i.id, 'authenticated', 'authenticated',
  replace(i.k, 'u_', '') || '@liveshaped.example.com', 'x', now(), now(), now(), '{}',
  jsonb_build_object('full_name', 'Test ' || initcap(replace(replace(i.k, 'u_', ''), '_', ' ')))
from ls_ids i where i.k like 'u\_%';

update public.profiles set is_platform_owner = true
where id = (select id from ls_ids where k = 'u_owner');

insert into public.organisations (id, name, slug, status)
select id, name, slug, 'active' from (values
  ((select id from ls_ids where k = 'org_s'), 'Example Starter Transport', 'example-starter'),
  ((select id from ls_ids where k = 'org_g'), 'Example Growth Fleet', 'example-growth'),
  ((select id from ls_ids where k = 'org_n'), 'Example No Plan Org', 'example-noplan')
) v(id, name, slug);

insert into public.subscriptions (organisation_id, plan_id, status)
select (select id from ls_ids where k = 'org_s'), p.id, 'active' from public.plans p where p.code = 'starter';
insert into public.subscriptions (organisation_id, plan_id, status)
select (select id from ls_ids where k = 'org_g'), p.id, 'active' from public.plans p where p.code = 'growth';

insert into public.organisation_members (organisation_id, user_id, role, status)
select (select id from ls_ids where k = o), (select id from ls_ids where k = u), r::public.app_role, 'active'
from (values
  ('org_s', 'u_admin_s', 'organisation_admin'),
  ('org_g', 'u_admin_g', 'organisation_admin'),
  ('org_n', 'u_admin_n', 'organisation_admin'),
  ('org_g', 'u_manager_g', 'manager'),
  ('org_g', 'u_drv1', 'driver'), ('org_g', 'u_drv2', 'driver'), ('org_g', 'u_drv3', 'driver'),
  ('org_s', 'u_drv4', 'driver'), ('org_n', 'u_drv5', 'driver'),
  ('org_g', 'u_emp1', 'employee'), ('org_g', 'u_emp2', 'employee'),
  ('org_g', 'u_cmgr', 'company_manager')
) v(o, u, r);

insert into public.companies (id, organisation_id, name, status)
select (select id from ls_ids where k = c), (select id from ls_ids where k = o), n, 'active'
from (values ('co1', 'org_g', 'Example Client One'), ('co2', 'org_g', 'Example Client Two'), ('co_s', 'org_s', 'Example Starter Client')) v(c, o, n);

insert into public.member_scopes (organisation_id, membership_id, company_id)
select m.organisation_id, m.id, (select id from ls_ids where k = 'co1')
from public.organisation_members m where m.user_id = (select id from ls_ids where k = 'u_cmgr');

insert into public.drivers (id, organisation_id, profile_id, full_name, email, status)
select (select id from ls_ids where k = d), (select id from ls_ids where k = o), (select id from ls_ids where k = u), n,
  replace(u, 'u_', '') || '@liveshaped.example.com', 'active'
from (values
  ('drv1', 'org_g', 'u_drv1', 'Test Driver One'),
  ('drv2', 'org_g', 'u_drv2', 'Test Driver Two'),
  ('drv3', 'org_g', 'u_drv3', 'Test Driver Three'),
  ('drv4', 'org_s', 'u_drv4', 'Test Driver Four'),
  ('drv5', 'org_n', 'u_drv5', 'Test Driver Five')
) v(d, o, u, n);

insert into public.vehicles (id, organisation_id, company_id, name, registration_number, status, vehicle_type)
select (select id from ls_ids where k = v), (select id from ls_ids where k = o), (select id from ls_ids where k = c), n, reg, 'active', 'other'
from (values
  ('veh1', 'org_g', 'co1', 'Test Bus One', 'FAKE 001 GP'),
  ('veh2', 'org_g', 'co2', 'Test Bus Two', 'FAKE 002 GP'),
  ('veh_s', 'org_s', 'co_s', 'Test Van S', 'FAKE 003 GP'),
  ('veh_nc', 'org_g', null, 'Test Van No Company', 'FAKE 004 GP')
) x(v, o, c, n, reg);

insert into public.employees (id, organisation_id, company_id, profile_id, full_name, phone, home_address)
select (select id from ls_ids where k = e), (select id from ls_ids where k = 'org_g'), (select id from ls_ids where k = 'co1'),
  (select id from ls_ids where k = u), n, '000 000 00' || right(e, 1), right(e, 1) || ' Example Road'
from (values ('emp1', 'u_emp1', 'Test Employee One'), ('emp2', 'u_emp2', 'Test Employee Two')) v(e, u, n);

-- Trip rate card for Client One: R450.00 per completed trip
insert into public.rate_cards (id, organisation_id, company_id, name, line_type, unit, unit_amount, effective_from)
values ((select id from ls_ids where k = 'rate_trip'), (select id from ls_ids where k = 'org_g'), (select id from ls_ids where k = 'co1'),
  'Example per-trip rate', 'trip', 'trip', 450.00, date '2026-01-01');

-- 45 completed staff-transport trips for Client One: weeks A (Mon 2026-10-05),
-- B (2026-10-12) and C (2026-10-19), 15 each, driven by drivers 1-3 on bus 1.
insert into public.trips (id, organisation_id, company_id, planned_start, status, is_staff_transport, area_text)
select ('1e5e0000-0000-4000-8000-' || lpad((1000 + g)::text, 12, '0'))::uuid,
  (select id from ls_ids where k = 'org_g'), (select id from ls_ids where k = 'co1'),
  timestamptz '2026-10-05 06:00+02' + ((g - 1) / 15) * interval '7 days' + ((g - 1) % 5) * interval '1 day' + ((g - 1) % 3) * interval '3 hours',
  'completed', true, 'Example Area ' || (1 + (g % 3))
from generate_series(1, 45) g;

insert into public.trip_assignments (organisation_id, trip_id, driver_id, vehicle_id)
select t.organisation_id, t.id, d.id, (select id from ls_ids where k = 'veh1')
from (
  select t.*, row_number() over (order by t.id) as rn
  from public.trips t where t.organisation_id = (select id from ls_ids where k = 'org_g')
) t
join ls_ids d on d.k = 'drv' || (1 + t.rn % 3);

-- Void invoice for week A that still holds its 15 trips (pre-00097 shape)
insert into public.invoices (id, organisation_id, company_id, period_start, period_end, status, subtotal, total, issued_at)
values ((select id from ls_ids where k = 'inv_void'), (select id from ls_ids where k = 'org_g'), (select id from ls_ids where k = 'co1'),
  date '2026-10-05', date '2026-10-12', 'void', 6750.00, 6750.00, timestamptz '2026-10-13 09:00+02');
insert into public.invoice_lines (organisation_id, invoice_id, line_type, rate_card_id, trip_id, description, quantity, unit_price, amount)
select t.organisation_id, (select id from ls_ids where k = 'inv_void'), 'trip', (select id from ls_ids where k = 'rate_trip'), t.id,
  'Completed trip ' || to_char(t.planned_start at time zone 'UTC', 'YYYY-MM-DD HH24:MI'), 1, 450.00, 450.00
from public.trips t
where t.organisation_id = (select id from ls_ids where k = 'org_g')
  and t.planned_start >= timestamptz '2026-10-05 00:00+02' and t.planned_start < timestamptz '2026-10-12 00:00+02';

-- Issued invoice for week B (15 trips)
insert into public.invoices (id, organisation_id, company_id, period_start, period_end, status, subtotal, total, issued_at)
values ((select id from ls_ids where k = 'inv_issued'), (select id from ls_ids where k = 'org_g'), (select id from ls_ids where k = 'co1'),
  date '2026-10-12', date '2026-10-19', 'issued', 6750.00, 6750.00, timestamptz '2026-10-20 09:00+02');
insert into public.invoice_lines (organisation_id, invoice_id, line_type, rate_card_id, trip_id, description, quantity, unit_price, amount)
select t.organisation_id, (select id from ls_ids where k = 'inv_issued'), 'trip', (select id from ls_ids where k = 'rate_trip'), t.id,
  'Completed trip ' || to_char(t.planned_start at time zone 'UTC', 'YYYY-MM-DD HH24:MI'), 1, 450.00, 450.00
from public.trips t
where t.organisation_id = (select id from ls_ids where k = 'org_g')
  and t.planned_start >= timestamptz '2026-10-12 00:00+02' and t.planned_start < timestamptz '2026-10-19 00:00+02';

-- Draft invoice for Client Two (one manual adjustment line)
insert into public.invoices (id, organisation_id, company_id, period_start, period_end, status, subtotal, total)
values ((select id from ls_ids where k = 'inv_draft'), (select id from ls_ids where k = 'org_g'), (select id from ls_ids where k = 'co2'),
  date '2026-10-19', date '2026-10-26', 'draft', 1234.56, 1234.56);
insert into public.invoice_lines (organisation_id, invoice_id, line_type, description, quantity, unit_price, amount)
values ((select id from ls_ids where k = 'org_g'), (select id from ls_ids where k = 'inv_draft'), 'adjustment', 'Example adjustment', 1, 1234.56, 1234.56);

-- Driver-week invoice for driver 1 (print override candidate), no lines
insert into public.invoices (id, organisation_id, company_id, driver_id, period_start, period_end, status, subtotal, total)
values ((select id from ls_ids where k = 'inv_drv_week'), (select id from ls_ids where k = 'org_g'), (select id from ls_ids where k = 'co2'),
  (select id from ls_ids where k = 'drv1'), date '2026-09-28', date '2026-10-05', 'issued', 0, 0);

-- 4 legacy priced fill-ups in week C for Client One (money present; live has
-- no fuel_type column yet)
insert into public.fuel_fillups (id, organisation_id, vehicle_id, driver_id, company_id, filled_at, odometer_km, litres, unit_price, total_amount, station_name)
select (select id from ls_ids where k = f), (select id from ls_ids where k = 'org_g'), (select id from ls_ids where k = 'veh1'),
  (select id from ls_ids where k = 'drv1'), (select id from ls_ids where k = 'co1'), at, km, l, up, tot, 'Example Station'
from (values
  ('fuel1', timestamptz '2026-10-19 07:00+02', 120100, 60.00, 23.45, 1407.00),
  ('fuel2', timestamptz '2026-10-20 07:00+02', 120550, 55.50, 23.45, null),
  ('fuel3', timestamptz '2026-10-22 07:00+02', 121010, 48.25, null, 1131.47),
  ('fuel4', timestamptz '2026-10-24 07:00+02', 121480, 61.10, 23.60, 1441.96),
  -- week B: already billed on the issued invoice below by a stored fuel line
  ('fuel5', timestamptz '2026-10-14 07:00+02', 119600, 50.00, 20.00, 1000.00)
) v(f, at, km, l, up, tot);

-- A STORED fuel invoice line (normal non-zero amount) on the issued week-B invoice. The
-- release must leave it byte-for-byte unchanged. No R0 line: live has none.
insert into public.invoice_lines (id, organisation_id, invoice_id, line_type, fuel_fillup_id, description, quantity, unit_price, amount)
values ('1e5e0000-0000-4000-8000-000000000721', (select id from ls_ids where k = 'org_g'), (select id from ls_ids where k = 'inv_issued'),
  'fuel', (select id from ls_ids where k = 'fuel5'), 'Example fuel fill-up 2026-10-14', 1, 1000.00, 1000.00);
update public.invoices set subtotal = 7750.00, total = 7750.00 where id = (select id from ls_ids where k = 'inv_issued');

-- 3 unpriced, driver-style fill-ups logged before this release: no price, no
-- slip (the baseline has no photo concept), created by driver 1 through the
-- driver page (driver_id = current_driver_id, created_by = the driver's login).
-- Two are on the vehicle with no company (6 of 13 live vehicles have none), so
-- they save with company null; one is on Client One in a week with no trips,
-- so the pre-release week-C snapshot is not disturbed.
insert into public.fuel_fillups (id, organisation_id, vehicle_id, driver_id, company_id, filled_at, odometer_km, litres, unit_price, total_amount, station_name, created_by)
select (select id from ls_ids where k = f), (select id from ls_ids where k = 'org_g'), (select id from ls_ids where k = v),
  (select id from ls_ids where k = 'drv1'), (select id from ls_ids where k = c), at, km, l, null, null, 'Example Station',
  (select id from ls_ids where k = 'u_drv1')
from (values
  ('fuel_u1', 'veh_nc', null, timestamptz '2026-10-21 07:30+02', 50200, 42.00),
  ('fuel_u2', 'veh_nc', null, timestamptz '2026-10-23 07:30+02', 50610, 38.75),
  ('fuel_u3', 'veh1', 'co1', timestamptz '2026-10-27 07:30+02', 121900, 57.40)
) v(f, v, c, at, km, l);

commit;
