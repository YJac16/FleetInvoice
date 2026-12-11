-- =============================================================================
-- 00076b — GoOps entitlements: maintenance for Growth and Scale
-- =============================================================================
-- Release 1 (Pass B): maintenance is back; Yaseen Org moves into Jacobs Org, so
-- no separate Yaseen-Org Starter plan is needed.
--
-- Requires 00076a (key check allows 'maintenance') and the maintenance schema
-- (00073-00075, 00078, 00082, 00083, 00098, 00088b).
-- Rollback: supabase/rollback-00076b.sql.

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
