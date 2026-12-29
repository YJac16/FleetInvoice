-- =============================================================================
-- rollback-J04: suspend the three Jacobs logins in the target org.
-- =============================================================================
-- J04 overwrote role/status of any copied membership, so the exact prior state
-- is NOT recoverable from the database: take a dump of organisation_members for
-- the target org BEFORE running J04 (README "Pre-flight") and restore from it
-- if you need the old roles. This script only closes access: status 'suspended'
-- for the three e-mails below (same parameters as J04). Nothing is deleted.
--
-- GUARDS
--   * app.jacobs_mode 'demo' | 'live' is required.
--   * live: app.jacobs_confirm_live = 'deactivate-live' (J04's own token is
--     'activate-live', so one cannot be pasted for the other).
--   * provenance: the target must have been created by copy_orgs_to_jacobs_org
--     (org_copy_map) and must not be Cape Shuttle Ops or a copy SOURCE org.
--   * exactly the three e-mails must match three memberships of the target (two when
--     Mansur was only invited: his pending invitation is then revoked, status 'revoked').
-- =============================================================================

begin;

do $rb$
declare
  v_mode text := lower(coalesce(nullif(current_setting('app.jacobs_mode', true), ''), ''));
  v_slug text := coalesce(nullif(current_setting('app.jacobs_target_slug', true), ''), 'jacobs-org');
  v_target uuid;
  v_emails text[] := array[
    nullif(current_setting('app.jacobs_email_yaseen', true), ''),
    nullif(current_setting('app.jacobs_email_mansur', true), ''),
    nullif(current_setting('app.jacobs_email_faadiah', true), '')];
  v_n int;
  v_expected int := 3;
  v_mansur_no_user boolean;
begin
  if v_mode = 'live' then
    if coalesce(current_setting('app.jacobs_confirm_live', true), '') <> 'deactivate-live' then
      raise exception 'rollback-J04: live mode needs app.jacobs_confirm_live = ''deactivate-live''';
    end if;
  elsif v_mode = 'demo' then
    if not (
      exists (select 1 from public.organisations where id = 'a1000000-0000-4000-8000-000000000001')
      or current_database() = 'workops_audit'
    ) then
      raise notice 'rollback-J04: demo mode but not the goops-demo / local test database; skipped';
      return;
    end if;
    v_emails := array[
      coalesce(v_emails[1], 'demo-jacobs-yaseen@example.com'),
      coalesce(v_emails[2], 'demo-jacobs-clerk@example.com'),
      coalesce(v_emails[3], 'demo-jacobs-faadiah@example.com')];
  else
    raise exception 'rollback-J04: set app.jacobs_mode to demo or live (got %)', nullif(v_mode, '');
  end if;
  if v_emails[1] is null or v_emails[2] is null or v_emails[3] is null then
    raise exception 'rollback-J04: set app.jacobs_email_yaseen / _mansur / _faadiah';
  end if;

  select o.id into v_target from public.organisations o where o.slug = v_slug and o.deleted_at is null;
  if v_target is null then
    raise exception 'rollback-J04: no active org with slug %', v_slug;
  end if;
  if v_target = 'a1000000-0000-4000-8000-000000000001' then
    raise exception 'rollback-J04: refusing Cape Shuttle Ops';
  end if;
  if not exists (select 1 from public.org_copy_map m where m.source_table = 'organisations' and m.new_id = v_target)
     or exists (select 1 from public.org_copy_map m where m.source_table = 'organisations' and m.source_id = v_target) then
    raise exception 'rollback-J04: % was not created by copy_orgs_to_jacobs_org (or is a copy source); refusing', v_slug;
  end if;
  -- Invite path: Mansur may have no auth user (and so no membership) while his invitation
  -- is still pending; then only Yaseen's and Faadiah's memberships are expected.
  v_mansur_no_user := not exists (select 1 from auth.users u where lower(u.email) = lower(btrim(v_emails[2])));
  if v_mansur_no_user and exists (
       select 1 from public.invitations i
        where i.organisation_id = v_target and lower(i.email) = lower(btrim(v_emails[2]))
          and i.status = 'pending' and i.deleted_at is null) then
    v_expected := 2;
  end if;
  if (select count(*) from public.organisation_members m
        join auth.users u on u.id = m.user_id
       where m.organisation_id = v_target
         and lower(u.email) = any (select lower(btrim(e)) from unnest(v_emails) e)) <> v_expected then
    raise exception 'rollback-J04: the three e-mails must match exactly three memberships of % (two when Mansur is still only invited)', v_slug;
  end if;

  -- a still-pending invitation for Mansur is revoked (an accepted one is left alone)
  update public.invitations i set status = 'revoked'
   where i.organisation_id = v_target and lower(i.email) = lower(btrim(v_emails[2]))
     and i.status = 'pending' and i.deleted_at is null;
  get diagnostics v_n = row_count;
  raise notice 'rollback-J04: % pending invitation(s) for Mansur revoked', v_n;

  update public.organisation_members m
     set status = 'suspended'
    from auth.users u
   where m.organisation_id = v_target and u.id = m.user_id
     and lower(u.email) = any (select lower(btrim(e)) from unnest(v_emails) e);
  get diagnostics v_n = row_count;
  raise notice 'rollback-J04: % membership(s) suspended', v_n;
end;
$rb$;

commit;
