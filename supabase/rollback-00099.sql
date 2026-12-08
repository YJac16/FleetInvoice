-- =============================================================================
-- ROLLBACK: 00099_security_privilege_and_billing.sql
-- =============================================================================
-- Manual script, not part of the migration chain. Restores the live state
-- captured before 00099 (8 Dec 2026):
--
--   triggers/functions added by 00099 (dropped)
--   profiles UPDATE grant            table-level for authenticated
--                                    (relacl authenticated=arwdDxtm/postgres, no column ACL)
--   policy invoices_update           admin/manager/owner (00085 body)
--   policy subscriptions_select      owner or any org member (00013 body)
--
-- profiles_update, subscriptions_write and the *_set_updated_at triggers are
-- not touched. Idempotent: safe to run when 00099 was never applied.
-- =============================================================================

begin;

drop trigger if exists profiles_protect_platform_owner on public.profiles;
drop function if exists public.protect_profile_platform_owner();

drop trigger if exists organisation_members_reject_platform_owner on public.organisation_members;
drop trigger if exists invitations_reject_platform_owner on public.invitations;
drop function if exists public.reject_platform_owner_membership_role();

-- Drop the column-level grants, then restore the table-level UPDATE.
revoke update (full_name, phone, avatar_url) on table public.profiles from authenticated;
-- anon is intentionally not re-granted: live anon held no grants on profiles pre-00099.
grant update on table public.profiles to authenticated;

drop policy if exists invoices_update on public.invoices;
create policy invoices_update on public.invoices
  for update
  using (
    public.is_platform_owner()
    or public.has_org_role_names(
      organisation_id,
      array['organisation_admin', 'manager']
    )
  )
  with check (
    public.is_platform_owner()
    or public.has_org_role_names(
      organisation_id,
      array['organisation_admin', 'manager']
    )
  );

drop policy if exists subscriptions_select on public.subscriptions;
create policy subscriptions_select on public.subscriptions
  for select
  using (
    public.is_platform_owner()
    or organisation_id in (select public.user_organisation_ids())
  );

commit;
