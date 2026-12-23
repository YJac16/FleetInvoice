-- Not applied to any remote database.
-- =============================================================================
-- 00113: maintenance_intervals requires the maintenance plan entitlement
--
-- 00098 gated maintenance_intervals by role only. The maintenance RPCs
-- (00074 maintenance_assert_writer) also require the org to be entitled to the
-- 'maintenance' module through a trialing/active subscription; a table read or
-- write straight through PostgREST skipped that. Add the same check to every
-- policy. Platform owner still bypasses. No fail-open: maintenance is only
-- granted by a plan row (see 00076a).
-- Rollback: supabase/rollback-00113.sql
-- =============================================================================

begin;

create or replace function public.maintenance_org_entitled(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.subscriptions s
    join public.module_entitlements e on e.plan_id = s.plan_id
    where s.organisation_id = p_org
      and s.status in ('trialing', 'active')
      and e.module_key = 'maintenance'
  );
$$;

revoke all on function public.maintenance_org_entitled(uuid) from public, anon;
grant execute on function public.maintenance_org_entitled(uuid) to authenticated, service_role;

comment on function public.maintenance_org_entitled(uuid) is
  'True when the org has a trialing/active subscription whose plan lists the maintenance module. Same rule as maintenance_assert_writer (00074).';

drop policy if exists maintenance_intervals_select on public.maintenance_intervals;
create policy maintenance_intervals_select on public.maintenance_intervals
  for select
  to authenticated
  using (
    public.is_platform_owner()
    or (
      public.has_org_role_names(organisation_id, array['organisation_admin', 'manager'])
      and public.maintenance_org_entitled(organisation_id)
    )
  );

drop policy if exists maintenance_intervals_insert on public.maintenance_intervals;
create policy maintenance_intervals_insert on public.maintenance_intervals
  for insert
  to authenticated
  with check (
    public.is_platform_owner()
    or (
      public.has_org_role_names(organisation_id, array['organisation_admin'])
      and public.maintenance_org_entitled(organisation_id)
    )
  );

drop policy if exists maintenance_intervals_update on public.maintenance_intervals;
create policy maintenance_intervals_update on public.maintenance_intervals
  for update
  to authenticated
  using (
    public.is_platform_owner()
    or (
      public.has_org_role_names(organisation_id, array['organisation_admin'])
      and public.maintenance_org_entitled(organisation_id)
    )
  )
  with check (
    public.is_platform_owner()
    or (
      public.has_org_role_names(organisation_id, array['organisation_admin'])
      and public.maintenance_org_entitled(organisation_id)
    )
  );

drop policy if exists maintenance_intervals_delete on public.maintenance_intervals;
create policy maintenance_intervals_delete on public.maintenance_intervals
  for delete
  to authenticated
  using (
    public.is_platform_owner()
    or (
      public.has_org_role_names(organisation_id, array['organisation_admin'])
      and public.maintenance_org_entitled(organisation_id)
    )
  );

commit;
