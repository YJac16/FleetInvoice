-- =============================================================================
-- 00076b — GoOps entitlements: maintenance for Growth and Scale
-- =============================================================================
-- NOT applied in release 1; needs a Yaseen-Org-only plan first (Yaseen Org is
-- Starter; Growth would also entitle Cape Shuttle Ops).
--
-- Not applied to any remote database. Deferred (supabase/deferred/README.md).
-- Requires 00076a (key check allows 'maintenance') and the maintenance schema
-- (00073-00075, 00078, 00082, 00083, 00098, 00088b).
-- Rollback: supabase/deferred/maintenance/rollback-00076b.sql.

begin;

insert into public.module_entitlements (plan_id, module_key)
select p.id, m.module_key
from public.plans p
join (
  values
    ('growth', 'maintenance'),
    ('scale', 'maintenance')
) as m(plan_code, module_key) on m.plan_code = p.code
on conflict (plan_id, module_key) do nothing;

commit;
