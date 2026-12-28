-- =============================================================================
-- rollback-J04: suspend the three Jacobs logins in the target org.
-- =============================================================================
-- J04 overwrote role/status of any copied membership, so the exact prior state
-- is NOT recoverable from the database: take a dump of organisation_members for
-- the target org BEFORE running J04 (README "Pre-flight") and restore from it
-- if you need the old roles. This script only closes access: status 'suspended'
-- for the three e-mails below (same parameters as J04). Nothing is deleted.
-- =============================================================================

begin;

do $rb$
declare
  v_slug text := coalesce(nullif(current_setting('app.jacobs_target_slug', true), ''), 'jacobs-org');
  v_target uuid;
  v_emails text[] := array[
    nullif(current_setting('app.jacobs_email_yaseen', true), ''),
    nullif(current_setting('app.jacobs_email_mansur', true), ''),
    nullif(current_setting('app.jacobs_email_faadiah', true), '')];
  v_n int;
begin
  if lower(coalesce(current_setting('app.jacobs_mode', true), '')) = 'demo' then
    v_emails := array[
      coalesce(v_emails[1], 'demo-jacobs-yaseen@example.com'),
      coalesce(v_emails[2], 'demo-jacobs-clerk@example.com'),
      coalesce(v_emails[3], 'demo-jacobs-faadiah@example.com')];
  end if;
  if v_emails[1] is null or v_emails[2] is null or v_emails[3] is null then
    raise exception 'rollback-J04: set app.jacobs_email_yaseen / _mansur / _faadiah (and app.jacobs_mode)';
  end if;
  select o.id into v_target from public.organisations o where o.slug = v_slug;
  if v_target is null then
    raise exception 'rollback-J04: no org with slug %', v_slug;
  end if;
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
