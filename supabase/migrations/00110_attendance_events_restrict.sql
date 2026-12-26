-- =============================================================================
-- 00110: attendance_events SELECT, drivers see only their own rows
-- =============================================================================
-- GO.md addendum 10.5. Replaces ONLY attendance_events_select (00057 text).
-- No INSERT/UPDATE/DELETE policies exist on this table (writes go through
-- the SECURITY DEFINER RPCs), so none are touched.
--
-- Before: 'driver' was in the role list, so every driver read every boarding
-- event of the org.
-- After:
--   * platform owner, organisation_admin, manager: all rows (unchanged);
--   * dispatcher, supervisor: all rows (unchanged; safest reading, the
--     addendum names only drivers. Release notes, Open questions);
--   * company manager: rows of employees they can see (unchanged);
--   * employee: their own rows (unchanged);
--   * driver: ONLY rows they recorded (recorded_by = auth.uid(): the boarding
--     scans and manual boardings they made). attendance_events has no
--     driver_id column; recorded_by is the only per-driver link.
--
-- Idempotent: drop policy if exists + create.
-- Not applied to any remote database (Engineering applies after review).
-- Rollback: supabase/rollback-00110.sql (restores the exact 00057 policy).
-- =============================================================================

begin;

drop policy if exists attendance_events_select on public.attendance_events;
create policy attendance_events_select on public.attendance_events
  for select
  using (
    public.is_platform_owner()
    or public.has_org_role_names(
      organisation_id,
      array[
        'organisation_admin',
        'manager',
        'dispatcher',
        'supervisor'
      ]
    )
    or (
      public.has_org_role_names(organisation_id, array['driver'])
      and recorded_by = (select auth.uid())
    )
    or (
      public.is_company_manager(organisation_id)
      and exists (
        select 1
        from public.employees e
        where e.id = attendance_events.employee_id
          and e.deleted_at is null
          and public.company_user_can_see(e.organisation_id, e.company_id)
      )
    )
    or employee_id = public.current_employee_id(organisation_id)
  );

commit;
