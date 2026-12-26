-- Not applied to any remote database.
-- =============================================================================
-- 00115: passenger (employees) rows are admin + manager only
--
-- Decision (Yaseen, 21:28): the Passengers page and passenger data are for
-- platform owner, organisation_admin and manager only, on every plan.
-- Dispatchers and supervisors lose direct access to public.employees (name,
-- phone, email, home address, coordinates): SELECT, INSERT, UPDATE and DELETE.
--
-- Unchanged on purpose:
--   * the employee themself (profile_id = auth.uid());
--   * company managers, for employees of companies they can see;
--   * drivers, ONLY for passengers on a trip assigned to them
--     (driver_can_see_employee, 00109). Drivers gain nothing.
--
-- Dispatcher/supervisor screens that need a passenger NAME keep working through
-- two narrow SECURITY DEFINER functions that return no contact or address data:
--   * staff_passenger_directory(org): id, full_name, company_id, company_name
--     (Attendance: QR / manual boarding pickers, event and trip-passenger names);
--   * staff_passenger_count(org): the Dashboard passenger count.
-- Both refuse drivers, employees and company managers.
--
-- Rollback: supabase/rollback-00115.sql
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
          (
            public.has_org_role_names(
              organisation_id,
              array['organisation_admin', 'manager']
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
    or public.has_org_role_names(organisation_id, array['organisation_admin', 'manager'])
  );

drop policy if exists employees_update on public.employees;
create policy employees_update on public.employees
  for update
  using (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin', 'manager'])
  )
  with check (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin', 'manager'])
  );

drop policy if exists employees_delete on public.employees;
create policy employees_delete on public.employees
  for delete
  using (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin', 'manager'])
  );

-- ---------------------------------------------------------------------------
-- Narrow staff read: names only, for roles that still run attendance/trips.
-- ---------------------------------------------------------------------------

create or replace function public.staff_passenger_directory(p_organisation_id uuid)
returns table (
  id uuid,
  full_name text,
  company_id uuid,
  company_name text
)
language sql
stable
security definer
set search_path = ''
as $$
  select e.id, e.full_name, e.company_id, c.name
  from public.employees e
  left join public.companies c on c.id = e.company_id
  where e.organisation_id = p_organisation_id
    and e.deleted_at is null
    and (
      public.is_platform_owner()
      or public.has_org_role_names(
        p_organisation_id,
        array['organisation_admin', 'manager', 'dispatcher', 'supervisor']
      )
    )
    and (
      e.company_id is null
      or public.is_platform_owner()
      or public.has_company_scope(p_organisation_id, e.company_id)
    )
  order by e.full_name;
$$;

revoke all on function public.staff_passenger_directory(uuid) from public, anon;
grant execute on function public.staff_passenger_directory(uuid) to authenticated, service_role;

comment on function public.staff_passenger_directory(uuid) is
  '00115: passenger id, name and company only (no phone, email or address) for platform owner, admin, manager, dispatcher, supervisor.';

create or replace function public.staff_passenger_count(p_organisation_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from public.staff_passenger_directory(p_organisation_id);
$$;

revoke all on function public.staff_passenger_count(uuid) from public, anon;
grant execute on function public.staff_passenger_count(uuid) to authenticated, service_role;

comment on function public.staff_passenger_count(uuid) is
  '00115: number of passengers visible to the caller through staff_passenger_directory (Dashboard count).';

commit;
