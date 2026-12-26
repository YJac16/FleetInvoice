-- =============================================================================
-- ROLLBACK: 00109_employees_select_restrict.sql
-- =============================================================================
-- Not applied to any remote database. Manual script.
-- Restores the exact 00057 employees_select policy and drops the 00109 helper.
-- =============================================================================

begin;

drop policy if exists employees_select on public.employees;
create policy employees_select on public.employees
  for select
  using (
    deleted_at is null
    and (
      public.is_platform_owner()
      or profile_id = (select auth.uid())
      or (
        organisation_id in (select public.user_organisation_ids())
        and (
          case
            when public.is_company_manager(organisation_id) then
              public.company_user_can_see(organisation_id, company_id)
            else
              company_id is null
              or public.has_company_scope(organisation_id, company_id)
          end
        )
      )
    )
  );

drop function if exists public.driver_can_see_employee(uuid, uuid);

commit;
