-- =============================================================================
-- ROLLBACK: 00076b_goops_entitlements_maintenance.sql
-- =============================================================================
-- Not applied to any remote database. Manual script. Removes the Growth/Scale
-- maintenance rows; maintenance_assert_writer (00074) then refuses writes for
-- those orgs again. Existing workshop bills stay.

begin;

delete from public.module_entitlements e
using public.plans p
where e.plan_id = p.id
  and p.code in ('growth', 'scale')
  and e.module_key = 'maintenance';

commit;
