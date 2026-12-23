-- Not applied to any remote database.
-- =============================================================================
-- 00116: maintenance_org_entitled only answers for members
--
-- 00113 added maintenance_org_entitled(uuid) as a SECURITY DEFINER helper
-- executable by authenticated. Called directly it told any signed-in user
-- whether ANY organisation has the maintenance plan. Gate it like
-- org_entitled_modules (00060/00076a): platform owner or a member of the org,
-- otherwise false. Policy behaviour for real members is unchanged.
-- Rollback: supabase/rollback-00116.sql
-- =============================================================================

begin;

create or replace function public.maintenance_org_entitled(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (public.is_platform_owner() or public.is_org_member(p_org))
    and exists (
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

commit;
