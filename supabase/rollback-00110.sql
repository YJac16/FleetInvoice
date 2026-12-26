-- =============================================================================
-- ROLLBACK: 00110_attendance_events_restrict.sql
-- =============================================================================
-- Not applied to any remote database. Manual script.
-- Restores the exact 00057 attendance_events_select policy (drivers read all).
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
        'supervisor',
        'driver'
      ]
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
