-- =============================================================================
-- J04: post-copy activation - ALL THREE Jacobs logins active immediately.
--      (Yaseen's locked-in decision for live. DEFERRED, NOT A MIGRATION.)
--
--   In the target org (slug, default jacobs-org):
--     Yaseen  = organisation_admin  status active
--     Mansur  = organisation_admin  status active
--     Faadiah = manager             status active
--   Each login is looked up by e-mail in auth.users (must already exist).
--   An existing (copied) membership is updated in place (role + status,
--   deleted_at cleared); a missing one is inserted. Every other member of the
--   target org (drivers, clerks, company logins) is left exactly as copied.
--   Faadiah is set to 'manager' on purpose (Yaseen's locked-in choice), even when she is
--   organisation_admin in the Fadia source org: the copy carries her admin role across and
--   this step downgrades it in the TARGET only. All three go live at once.
--   MANSUR HAS NO LIVE AUTH USER YET (live pre-flight). Create / invite his account
--   first; J04 checks all three auth users BEFORE writing anything and fails fast with
--   a message naming the missing one.
--   Source orgs are never written. Idempotent. Raises (rolls back) when a
--   login is missing or the final state is not exactly as above.
--
--   PARAMETERS
--     app.jacobs_mode   'demo' | 'live'                                (required)
--     app.jacobs_target_slug (default jacobs-org)
--     demo defaults: yaseen = demo-jacobs-yaseen@example.com,
--                    mansur (stand-in) = demo-jacobs-clerk@example.com,
--                    faadiah = demo-jacobs-faadiah@example.com;
--                    guarded like 00090 (goops-demo / workops_audit)
--     live (required): app.jacobs_email_yaseen, app.jacobs_email_mansur,
--                    app.jacobs_email_faadiah, app.jacobs_confirm_live =
--                    'activate-live'
-- Undo: restore from the pre-run membership dump (README), or run
--       rollback-J04_activate_memberships.sql (suspends the three logins).
-- =============================================================================

begin;

do $act$
declare
  v_mode text := lower(coalesce(nullif(current_setting('app.jacobs_mode', true), ''), ''));
  v_slug text := coalesce(nullif(current_setting('app.jacobs_target_slug', true), ''), 'jacobs-org');
  v_target uuid;
  v_emails text[];
  v_roles constant text[] := array['organisation_admin', 'organisation_admin', 'manager'];
  v_labels constant text[] := array['Yaseen', 'Mansur', 'Faadiah'];
  v_user uuid;
  v_old record;
  v_ix int;
begin
  if v_mode = 'demo' then
    if not (
      exists (select 1 from public.organisations where id = 'a1000000-0000-4000-8000-000000000001')
      or current_database() = 'workops_audit'
    ) then
      raise notice 'J04: demo mode but not the goops-demo / local test database; skipped';
      return;
    end if;
    v_emails := array[
      coalesce(nullif(current_setting('app.jacobs_email_yaseen', true), ''), 'demo-jacobs-yaseen@example.com'),
      coalesce(nullif(current_setting('app.jacobs_email_mansur', true), ''), 'demo-jacobs-clerk@example.com'),
      coalesce(nullif(current_setting('app.jacobs_email_faadiah', true), ''), 'demo-jacobs-faadiah@example.com')];
  elsif v_mode = 'live' then
    if coalesce(current_setting('app.jacobs_confirm_live', true), '') <> 'activate-live' then
      raise exception 'J04: live mode needs app.jacobs_confirm_live = ''activate-live''';
    end if;
    v_emails := array[
      nullif(current_setting('app.jacobs_email_yaseen', true), ''),
      nullif(current_setting('app.jacobs_email_mansur', true), ''),
      nullif(current_setting('app.jacobs_email_faadiah', true), '')];
    if v_emails[1] is null or v_emails[2] is null or v_emails[3] is null then
      raise exception 'J04: live mode needs app.jacobs_email_yaseen, _mansur and _faadiah';
    end if;
  else
    raise exception 'J04: set app.jacobs_mode to demo or live (got %)', nullif(v_mode, '');
  end if;
  if (select count(distinct lower(btrim(e))) from unnest(v_emails) e) <> 3 then
    raise exception 'J04: the three logins must be three different e-mail addresses';
  end if;

  select o.id into v_target from public.organisations o where o.slug = v_slug and o.deleted_at is null;
  if v_target is null then
    raise exception 'J04: no active org with slug %', v_slug;
  end if;
  if v_target = 'a1000000-0000-4000-8000-000000000001' then
    raise exception 'J04: refusing Cape Shuttle Ops';
  end if;
  if not exists (
    select 1 from public.org_copy_map m
    where m.source_table = 'organisations' and m.new_id = v_target
  ) then
    raise exception 'J04: % was not created by copy_orgs_to_jacobs_org; refusing', v_slug;
  end if;

  -- Fail fast, before any write: every login needs an auth user + profile.
  for v_ix in 1 .. 3 loop
    select u.id into v_user from auth.users u where lower(u.email) = lower(btrim(v_emails[v_ix]));
    if v_user is null then
      raise exception 'J04: no auth user for % (%). Create / invite this account in Supabase Auth first (Mansur has no live auth user until it is invited), then re-run J04.',
        v_labels[v_ix], v_emails[v_ix];
    end if;
    if not exists (select 1 from public.profiles p where p.id = v_user) then
      raise exception 'J04: % (%) has an auth user but no profiles row; let the account sign in once / complete signup first',
        v_labels[v_ix], v_emails[v_ix];
    end if;
  end loop;

  for v_ix in 1 .. 3 loop
    select u.id into v_user from auth.users u where lower(u.email) = lower(btrim(v_emails[v_ix]));

    select m.id, m.role::text as role, m.status::text as status, m.deleted_at
      into v_old
      from public.organisation_members m
     where m.organisation_id = v_target and m.user_id = v_user;
    if found then
      update public.organisation_members
         set role = v_roles[v_ix]::public.app_role, status = 'active', deleted_at = null
       where id = v_old.id;
      raise notice 'J04: % membership updated (was % / % / deleted_at %)',
        v_labels[v_ix], v_old.role, v_old.status, v_old.deleted_at;
    else
      insert into public.organisation_members (organisation_id, user_id, role, status, created_by)
      values (v_target, v_user, v_roles[v_ix]::public.app_role, 'active', v_user);
      raise notice 'J04: % membership inserted', v_labels[v_ix];
    end if;
  end loop;

  -- Final state check
  for v_ix in 1 .. 3 loop
    if not exists (
      select 1
      from public.organisation_members m
      join auth.users u on u.id = m.user_id and lower(u.email) = lower(btrim(v_emails[v_ix]))
      where m.organisation_id = v_target and m.role::text = v_roles[v_ix]
        and m.status = 'active' and m.deleted_at is null
    ) then
      raise exception 'J04: % is not % / active after activation', v_labels[v_ix], v_roles[v_ix];
    end if;
  end loop;
end;
$act$;

commit;
