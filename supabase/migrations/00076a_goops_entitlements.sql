-- =============================================================================
-- 00076a — GoOps entitlements (release 1: no maintenance on any plan)
-- =============================================================================
-- Not applied to any remote database. Written for the GoOps v2 release
-- (release/goops-v2); Engineering applies it after review.
--
-- Demo 00076 minus the two maintenance plan rows (those are in
-- supabase/deferred/maintenance/00076b_goops_entitlements_maintenance.sql,
-- not applied in release 1).
--
-- (a) Widen module_entitlements_key_check to include 'maintenance' and
--     'passengers' (so 00076b can insert later). The list equals APP_MODULES
--     in lib/entitlements.ts.
-- (b) org_entitled_modules fallback (org with no trialing/active plan rows)
--     equals FAIL_OPEN_MODULES in lib/entitlements.ts: every module except the
--     NEVER_FAIL_OPEN ones (portal, passengers, maintenance).
-- (c) Plans: Starter gains billing; Starter, Growth and Scale lose portal.
--     Growth and Scale do NOT get maintenance.
--
-- Does not touch the 00057 company-portal RLS helpers, RLS policies, or any
-- plan price / vehicle columns or rate data. No plan is given 'passengers'.
--
-- Live apply order: 00099 -> 00106 -> 00076a -> ... (see
-- docs/release-notes-goops-v2.md). Idempotent (psql -f, not db push).
-- Rollback: supabase/rollback-00076a.sql.

begin;

-- ---------------------------------------------------------------------------
-- (a) Module key
-- ---------------------------------------------------------------------------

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
      'ai',
      'maintenance',
      'passengers'
    )
  );

-- ---------------------------------------------------------------------------
-- (b) Fail-open fallback
-- ---------------------------------------------------------------------------
-- Same body as 00060 except the fallback array. Keeps the member /
-- platform-owner gate and the pinned search_path.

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
        -- FAIL_OPEN_MODULES: every module except portal, passengers, maintenance.
        array[
          'ai',
          'attendance',
          'billing',
          'core',
          'gps',
          'integrations',
          'payroll',
          'reports',
          'sso',
          'white_label'
        ]::text[]
      )
    else
      array[]::text[]
  end;
$$;

revoke all on function public.org_entitled_modules(uuid) from public, anon;
grant execute on function public.org_entitled_modules(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- (c) Plan entitlements
-- ---------------------------------------------------------------------------

delete from public.module_entitlements e
using public.plans p
where e.plan_id = p.id
  and p.code in ('starter', 'growth', 'scale')
  and e.module_key = 'portal';

insert into public.module_entitlements (plan_id, module_key)
select p.id, m.module_key
from public.plans p
join (
  values
    ('starter', 'billing')
) as m(plan_code, module_key) on m.plan_code = p.code
on conflict (plan_id, module_key) do nothing;

commit;
