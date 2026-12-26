-- Not applied to any remote database.
-- ROLLBACK: 00113_maintenance_intervals_entitlement.sql
-- Manual script, not part of the migration chain. Restores the 00098 policies
-- (role only) and drops the entitlement helper.
begin;

drop policy if exists maintenance_intervals_select on public.maintenance_intervals;
create policy maintenance_intervals_select on public.maintenance_intervals
  for select to authenticated
  using (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin', 'manager'])
  );

drop policy if exists maintenance_intervals_insert on public.maintenance_intervals;
create policy maintenance_intervals_insert on public.maintenance_intervals
  for insert to authenticated
  with check (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin'])
  );

drop policy if exists maintenance_intervals_update on public.maintenance_intervals;
create policy maintenance_intervals_update on public.maintenance_intervals
  for update to authenticated
  using (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin'])
  )
  with check (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin'])
  );

drop policy if exists maintenance_intervals_delete on public.maintenance_intervals;
create policy maintenance_intervals_delete on public.maintenance_intervals
  for delete to authenticated
  using (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin'])
  );

drop function if exists public.maintenance_org_entitled(uuid);

commit;
