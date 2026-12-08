-- =============================================================================
-- ROLLBACK: 00076a_goops_entitlements.sql
-- =============================================================================
-- Not applied to any remote database. Manual script, not part of the
-- migration chain. Restores the PRE-release live state:
--   (c) plans: Starter loses billing; Starter/Growth/Scale get portal back;
--   (b) org_entitled_modules = the 00060 body (fallback with portal);
--   (a) module_entitlements_key_check = the 00016 list (no maintenance, no
--       passengers; live never had 00073).
-- Refuses to run while any 'maintenance' plan row exists: roll back 00076b
-- (supabase/deferred/maintenance/rollback-00076b.sql) first. 'passengers'
-- rows (none are inserted by this release) are removed so the old check fits.
-- Demo DB note: demo had 00073 (maintenance key); Engineering resets the demo
-- history, so this file targets the live shape only.
-- =============================================================================

begin;

do $$
begin
  if exists (select 1 from public.module_entitlements where module_key = 'maintenance') then
    raise exception 'rollback-00076a: maintenance plan rows exist; run rollback-00076b first';
  end if;
end $$;

-- (c) Plans back to pre-00076a
delete from public.module_entitlements e
using public.plans p
where e.plan_id = p.id
  and p.code = 'starter'
  and e.module_key = 'billing';
insert into public.module_entitlements (plan_id, module_key)
select p.id, 'portal'
from public.plans p
where p.code in ('starter', 'growth', 'scale')
on conflict (plan_id, module_key) do nothing;

-- (b) 00060 fallback
create or replace function public.org_entitled_modules(p_organisation_id uuid)
returns text[]
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select case
    when public.is_platform_owner() or public.is_org_member(p_organisation_id) then
      coalesce(
        (
          select array_agg(distinct e.module_key order by e.module_key)
          from public.subscriptions s
          join public.module_entitlements e on e.plan_id = s.plan_id
          where s.organisation_id = p_organisation_id
            and s.status in ('trialing', 'active')
        ),
        array[
          'core',
          'gps',
          'attendance',
          'billing',
          'payroll',
          'reports',
          'portal'
        ]::text[]
      )
    else
      array[]::text[]
  end;
$$;

revoke all on function public.org_entitled_modules(uuid) from public, anon;
grant execute on function public.org_entitled_modules(uuid) to authenticated, service_role;

-- (a) 00016 key list. Remove passengers rows first or the constraint fails.
delete from public.module_entitlements where module_key = 'passengers';

alter table public.module_entitlements
  drop constraint if exists module_entitlements_key_check;
alter table public.module_entitlements
  add constraint module_entitlements_key_check check (
    module_key in (
      'core',
      'gps',
      'attendance',
      'billing',
      'payroll',
      'reports',
      'portal',
      'white_label',
      'sso',
      'integrations',
      'ai'
    )
  );

commit;
