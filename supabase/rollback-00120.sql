-- rollback-00120.sql: removes only what 00120_incidents.sql adds.
-- PROPOSED ONLY. Not run anywhere. Demo only if ever needed, after approval.
-- Note: storage.buckets rows are deleted only if empty; delete objects first if
-- any test files were uploaded to 'incident-photos' or 'incident-quotes'.

begin;

drop policy if exists incident_quotes_storage_delete on storage.objects;
drop policy if exists incident_quotes_storage_update on storage.objects;
drop policy if exists incident_quotes_storage_insert on storage.objects;
drop policy if exists incident_quotes_storage_select on storage.objects;
drop function if exists public.incident_quote_path_allowed(text, boolean);

drop policy if exists incident_photos_storage_delete on storage.objects;
drop policy if exists incident_photos_storage_update on storage.objects;
drop policy if exists incident_photos_storage_insert on storage.objects;
drop policy if exists incident_photos_storage_select on storage.objects;
drop function if exists public.incident_photo_path_allowed(text, boolean);

delete from storage.buckets where id in ('incident-photos', 'incident-quotes');

drop table if exists public.incident_events;
drop table if exists public.incident_quotes;
drop table if exists public.incident_financials;
drop table if exists public.incident_photos;
drop table if exists public.incident_injuries;
drop table if exists public.incident_parties;
drop table if exists public.incidents;

drop function if exists public.incident_child_org_match();
drop function if exists public.incidents_before_write();
drop function if exists public.is_own_editable_incident(uuid);
drop function if exists public.is_own_incident(uuid);
drop function if exists public.incidents_followup_allowed(uuid);
drop function if exists public.incident_damage_checklist_valid(jsonb);
drop function if exists public.incident_legal_police_deadline(timestamptz, boolean, boolean);
drop function if exists public.is_sa_public_holiday(date);
drop function if exists public.sa_easter_sunday(integer);

commit;
