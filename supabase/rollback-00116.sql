-- Not applied to any remote database. Manual script.
-- ROLLBACK: 00116_maintenance_org_entitled_member_gate.sql (restores the 00113 body).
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

commit;
