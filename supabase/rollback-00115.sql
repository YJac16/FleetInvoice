-- Not applied to any remote database. Manual script.
-- ROLLBACK: 00115_employees_admin_manager_only.sql
-- Restores the 00109 employees_select policy and the 00002 insert/update and
-- 00001 delete policies (dispatcher and supervisor included), and drops the
-- staff passenger functions.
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
          (
            public.has_org_role_names(
              organisation_id,
              array['organisation_admin', 'manager', 'dispatcher', 'supervisor']
            )
            and (
              company_id is null
              or public.has_company_scope(organisation_id, company_id)
            )
          )
          or (
            public.is_company_manager(organisation_id)
            and public.company_user_can_see(organisation_id, company_id)
          )
          or public.driver_can_see_employee(organisation_id, id)
        )
      )
    )
  );

drop policy if exists employees_insert on public.employees;
create policy employees_insert on public.employees
  for insert
  with check (
    public.is_platform_owner()
    or public.has_org_role_names(
      organisation_id,
      array['organisation_admin', 'manager', 'dispatcher', 'supervisor']
    )
  );

drop policy if exists employees_update on public.employees;
create policy employees_update on public.employees
  for update
  using (
    public.is_platform_owner()
    or public.has_org_role_names(
      organisation_id,
      array['organisation_admin', 'manager', 'dispatcher', 'supervisor']
    )
  )
  with check (
    public.is_platform_owner()
    or public.has_org_role_names(
      organisation_id,
      array['organisation_admin', 'manager', 'dispatcher', 'supervisor']
    )
  );

drop policy if exists employees_delete on public.employees;
create policy employees_delete on public.employees
  for delete
  using (
    public.has_org_role(
      organisation_id,
      array['organisation_admin', 'manager', 'dispatcher']::public.app_role[]
    )
  );

drop function if exists public.staff_passenger_count(uuid);
drop function if exists public.staff_passenger_directory(uuid);

commit;
