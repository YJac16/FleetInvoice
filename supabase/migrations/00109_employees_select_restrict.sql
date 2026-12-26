-- =============================================================================
-- 00109: employees SELECT restricted by role (GO.md step 7.3)
-- =============================================================================
-- Replaces ONLY the employees_select policy (00057 text). INSERT / UPDATE /
-- DELETE policies are not touched.
--
-- Before: every member of the org (any role, drivers and passengers included)
-- could read every employee row in scope (name, phone, home address).
-- After, SELECT is allowed for:
--   * the platform owner;
--   * organisation_admin, manager, dispatcher, supervisor (same company
--     scoping as before: company_id is null or has_company_scope);
--   * the employee themself (profile_id = auth.uid());
--   * a company manager, for employees of companies they can see
--     (company_user_can_see, unchanged from 00057);
--   * a driver, ONLY for employees who are passengers on a trip currently
--     assigned to that driver (trip_passengers + trip_assigned_to_current_driver).
--
-- The driver check goes through a SECURITY DEFINER helper so the policy does
-- not read trip_passengers under RLS (no policy recursion).
--
-- Product question (release notes, Open questions): GO.md addendum 10.4 asks
-- for organisation_admin + owner only. That would break the manager screens
-- that embed employees through trip_passengers (Staff transport passengers
-- dialog, driver trips page). Per "if a manager screen breaks, STOP", this
-- migration implements the GO.md 7.3 rule instead; tightening further is a
-- one-line change once Product decides.
--
-- Idempotent: create or replace + drop policy if exists.
-- Not applied to any remote database (Engineering applies after review).
-- Rollback: supabase/rollback-00109.sql (restores the exact 00057 policy).
-- =============================================================================

begin;

create or replace function public.driver_can_see_employee(p_organisation_id uuid, p_employee_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1
    from public.trip_passengers tp
    where tp.organisation_id = p_organisation_id
      and tp.employee_id = p_employee_id
      and public.trip_assigned_to_current_driver(tp.trip_id)
  );
$$;

revoke all on function public.driver_can_see_employee(uuid, uuid) from public, anon;
grant execute on function public.driver_can_see_employee(uuid, uuid) to authenticated;

comment on function public.driver_can_see_employee(uuid, uuid) is
  'True when the employee is a passenger on a trip currently assigned to the calling driver (00109 employees_select).';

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

commit;
