-- Synthetic org-scoped rows for the dry run only (tables from migrations 00098-00121 that
-- the 00090 demo seed does not populate). Fixed ids 5eed0000-...-5xxx. Run as postgres in
-- the throwaway workops_audit database; never part of a live run.
\set ON_ERROR_STOP on
begin;
set local app.preserve_audit_actor = 'true';

-- extra live-shaped Yaseen-Org driver with NO override of its own ('Yaseen Driver' on live)
insert into public.drivers (id, organisation_id, full_name, phone, license_number, owner_tag, status, created_by)
values ('5eed0000-0000-4000-8000-000000001103', '5eed0000-0000-4000-8000-000000000001', 'Yaseen Driver Demo',
        '+27 00 000 1103', 'DEMO-LIC-1103', 'yaseen', 'active', '5eed0000-0000-4000-8000-000000000101');

-- vehicle categories (same name in both orgs -> must collapse; vehicles.category_id remaps)
insert into public.org_vehicle_categories (id, organisation_id, name, active) values
  ('5eed0000-0000-4000-8000-000000005101', '5eed0000-0000-4000-8000-000000000001', 'Sedan', true),
  ('5eed0000-0000-4000-8000-000000005102', '5eed0000-0000-4000-8000-000000000002', 'Sedan', true),
  ('5eed0000-0000-4000-8000-000000005103', '5eed0000-0000-4000-8000-000000000002', 'Minibus', true);
update public.vehicles set category_id = '5eed0000-0000-4000-8000-000000005101' where id = '5eed0000-0000-4000-8000-000000001201';
update public.vehicles set category_id = '5eed0000-0000-4000-8000-000000005102' where id = '5eed0000-0000-4000-8000-000000002201';
update public.vehicles set category_id = '5eed0000-0000-4000-8000-000000005103' where id = '5eed0000-0000-4000-8000-000000002202';

insert into public.maintenance_service_types (id, organisation_id, name, active, sort_order) values
  ('5eed0000-0000-4000-8000-000000005111', '5eed0000-0000-4000-8000-000000000001', 'Full service', true, 1),
  ('5eed0000-0000-4000-8000-000000005112', '5eed0000-0000-4000-8000-000000000002', 'Full service', true, 1),
  ('5eed0000-0000-4000-8000-000000005113', '5eed0000-0000-4000-8000-000000000002', 'Brake job', true, 2);

insert into public.org_settings (organisation_id, company_legal_name, invoice_next_number) values
  ('5eed0000-0000-4000-8000-000000000001', 'Demo Yaseen Legal', 11),
  ('5eed0000-0000-4000-8000-000000000002', 'Demo Fadia Legal', 22);

insert into public.org_role_modules (organisation_id, role, module_key, enabled) values
  ('5eed0000-0000-4000-8000-000000000001', 'manager', 'trips', true),
  ('5eed0000-0000-4000-8000-000000000002', 'manager', 'trips', false),
  ('5eed0000-0000-4000-8000-000000000002', 'manager', 'fuel', true);

insert into public.org_custom_field_defs (id, organisation_id, entity, label, field_type, required, sort_order, active)
values ('5eed0000-0000-4000-8000-000000005121', '5eed0000-0000-4000-8000-000000000001', 'driver', 'Badge', 'text', false, 1, true);
insert into public.custom_field_values (field_id, organisation_id, entity_id, value)
values ('5eed0000-0000-4000-8000-000000005121', '5eed0000-0000-4000-8000-000000000001', '5eed0000-0000-4000-8000-000000001101', 'B-77');

-- incidents (same reference code in both orgs: the unique index is per org, the target needs a suffix)
insert into public.incidents (id, organisation_id, reference_code, vehicle_id, reported_by, description, police_legal_deadline_at, police_nudge_deadline_at) values
  ('5eed0000-0000-4000-8000-000000005131', '5eed0000-0000-4000-8000-000000000001', 'INC-0001', '5eed0000-0000-4000-8000-000000001201', '5eed0000-0000-4000-8000-000000000101', 'Demo Yaseen scrape', now(), now()),
  ('5eed0000-0000-4000-8000-000000005132', '5eed0000-0000-4000-8000-000000000002', 'INC-0001', '5eed0000-0000-4000-8000-000000002201', '5eed0000-0000-4000-8000-000000000102', 'Demo Fadia dent', now(), now());

-- GPS history + geofence
insert into public.gps_points (id, organisation_id, driver_id, vehicle_id, latitude, longitude) values
  ('5eed0000-0000-4000-8000-000000005141', '5eed0000-0000-4000-8000-000000000001', '5eed0000-0000-4000-8000-000000001101', '5eed0000-0000-4000-8000-000000001201', -33.9, 18.4),
  ('5eed0000-0000-4000-8000-000000005142', '5eed0000-0000-4000-8000-000000000001', '5eed0000-0000-4000-8000-000000001101', '5eed0000-0000-4000-8000-000000001201', -33.91, 18.41),
  ('5eed0000-0000-4000-8000-000000005143', '5eed0000-0000-4000-8000-000000000002', '5eed0000-0000-4000-8000-000000002102', '5eed0000-0000-4000-8000-000000002202', -33.8, 18.5);
insert into public.gps_last_positions (organisation_id, driver_id, vehicle_id, latitude, longitude, recorded_at) values
  ('5eed0000-0000-4000-8000-000000000001', '5eed0000-0000-4000-8000-000000001101', '5eed0000-0000-4000-8000-000000001201', -33.91, 18.41, now()),
  ('5eed0000-0000-4000-8000-000000000002', '5eed0000-0000-4000-8000-000000002102', '5eed0000-0000-4000-8000-000000002202', -33.8, 18.5, now());
insert into public.geofences (id, organisation_id, name, center_lat, center_lng, radius_m)
values ('5eed0000-0000-4000-8000-000000005151', '5eed0000-0000-4000-8000-000000000002', 'Demo Fence', -33.8, 18.5, 200);

-- company-level (driver_id null) invoices with NO owner tag, as live has them: one per source org.
-- J05 must stamp only the Yaseen-source one (and a printed issuer follows from that).
insert into public.invoices (id, organisation_id, company_id, driver_id, period_start, period_end, status,
                             subtotal, total, notes, generated_by, updated_by, owner_tag) values
  ('5eed0000-0000-4000-8000-000000005161', '5eed0000-0000-4000-8000-000000000001', '5eed0000-0000-4000-8000-000000001001', null,
   '2026-11-23', '2026-11-29', 'draft', 100, 100, 'Demo untagged company invoice (Yaseen)',
   '5eed0000-0000-4000-8000-000000000101', '5eed0000-0000-4000-8000-000000000101', null),
  ('5eed0000-0000-4000-8000-000000005162', '5eed0000-0000-4000-8000-000000000002', '5eed0000-0000-4000-8000-000000002001', null,
   '2026-11-30', '2026-12-06', 'draft', 200, 200, 'Demo untagged company invoice (Fadia)',
   '5eed0000-0000-4000-8000-000000000102', '5eed0000-0000-4000-8000-000000000102', null);
commit;
