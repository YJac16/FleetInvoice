-- Role-isolation test for migration 00123 (local throwaway DB only).
-- Run: sudo -u postgres psql -d workops_audit -v ON_ERROR_STOP=1 -f tests/db/profitability-platform-hub.test.sql
-- Needs the demo seed applied (supabase/seeds/demo_profitability_and_platform.sql).
begin;

select set_config('t.org', (select id::text from public.organisations where slug = 'cape-shuttle-ops'), false);
do $t$
declare
  v_org uuid; v_owner uuid := 'f0000000-0000-4000-8000-0000000000a1';
  v_admin uuid := 'f0000000-0000-4000-8000-0000000000a2';
  v_mgr uuid := 'f0000000-0000-4000-8000-0000000000a3';
  v_drv uuid := 'f0000000-0000-4000-8000-0000000000a4';
begin
  select id into v_org from public.organisations where slug = 'cape-shuttle-ops';
  insert into auth.users (id, email) values
    (v_owner, 'po@example.com'), (v_admin, 'adm@example.com'),
    (v_mgr, 'mgr@example.com'), (v_drv, 'drv@example.com') on conflict do nothing;
  insert into public.profiles (id, email, is_platform_owner) values
    (v_owner, 'po@example.com', true), (v_admin, 'adm@example.com', false),
    (v_mgr, 'mgr@example.com', false), (v_drv, 'drv@example.com', false)
  on conflict (id) do update set is_platform_owner = excluded.is_platform_owner;
  insert into public.organisation_members (organisation_id, user_id, role, status) values
    (v_org, v_admin, 'organisation_admin', 'active'),
    (v_org, v_mgr, 'manager', 'active'),
    (v_org, v_drv, 'driver', 'active')
  on conflict do nothing;
end $t$;

-- helpers live in public (rolled back at the end) so the authenticated role may call them
create or replace function public.zz_as_user(p_sub text) returns void language plpgsql as $f$
begin
  perform set_config('request.jwt.claim.sub', p_sub, true);
  set local role authenticated;
end $f$;

create or replace function public.zz_expect_fail(p_sql text, p_label text) returns void language plpgsql as $f$
begin
  begin
    execute p_sql;
  exception when others then
    raise notice 'PASS (denied): % [%]', p_label, sqlerrm;
    return;
  end;
  raise exception 'FAIL (allowed): %', p_label;
end $f$;

grant execute on function public.zz_as_user(text), public.zz_expect_fail(text, text) to public;

-- ---- profitability: admin of a Scale org allowed -----------------------------
select public.zz_as_user('f0000000-0000-4000-8000-0000000000a2');
do $t$ declare v_org uuid; n int; begin
  v_org := current_setting('t.org')::uuid;
  select count(*) into n from public.profitability_rows(v_org, current_date - 40, current_date, false);
  if n < 4 then raise exception 'FAIL admin should see rows, got %', n; end if;
  raise notice 'PASS admin sees % combos', n;
  select count(*) into n from public.driver_pay_configs where organisation_id = v_org;
  if n < 4 then raise exception 'FAIL admin pay configs %', n; end if;
end $t$;
-- ---- admin cannot touch platform hub ----------------------------------------
select public.zz_expect_fail($$select public.platform_overview()$$, 'admin platform_overview');
select public.zz_expect_fail($$select * from public.platform_list_orgs()$$, 'admin platform_list_orgs');
select public.zz_expect_fail($$select public.platform_list_feature_flags()$$, 'admin flags list');
select public.zz_expect_fail($$select public.platform_org_detail(current_setting('t.org')::uuid)$$, 'admin org detail');
select public.zz_expect_fail($$select public.platform_set_org_plan(current_setting('t.org')::uuid, 'starter', 'because I want to')$$, 'admin set plan');
select public.zz_expect_fail($$select public.platform_set_feature_flag('profitability_module', null, false, 'because I want to')$$, 'admin set flag');
do $t$ declare n int; begin
  select count(*) into n from public.platform_audit_logs;
  if n <> 0 then raise exception 'FAIL admin read platform audit: %', n; end if;
  select count(*) into n from public.platform_feature_flags;
  if n <> 0 then raise exception 'FAIL admin read flags: %', n; end if;
  raise notice 'PASS admin sees 0 platform audit / flag rows';
end $t$;
select public.zz_expect_fail($$insert into public.platform_audit_logs (action, reason) values ('x', 'forged entry')$$, 'admin forge audit');
reset role;

-- ---- manager + driver: no profitability at all -----------------------------------
select public.zz_as_user('f0000000-0000-4000-8000-0000000000a3');
select public.zz_expect_fail($$select * from public.profitability_rows(current_setting('t.org')::uuid, current_date-10, current_date, false)$$, 'manager rows');
select public.zz_expect_fail($$select public.profitability_set_driver_pay(current_setting('t.org')::uuid, null, 'none')$$, 'manager set pay');
do $t$ declare n int; begin
  select count(*) into n from public.driver_pay_configs;
  if n <> 0 then raise exception 'FAIL manager read pay configs %', n; end if;
end $t$;
reset role;
select public.zz_as_user('f0000000-0000-4000-8000-0000000000a4');
select public.zz_expect_fail($$select * from public.profitability_rows(current_setting('t.org')::uuid, current_date-10, current_date, false)$$, 'driver rows');
do $t$ declare n int; begin
  select count(*) into n from public.driver_pay_configs;
  if n <> 0 then raise exception 'FAIL driver read pay configs %', n; end if;
  raise notice 'PASS manager/driver see 0 pay configs';
end $t$;
reset role;

-- ---- plan switching: non-Scale org denies even admin ---------------------------
select public.zz_as_user('f0000000-0000-4000-8000-0000000000a1');  -- platform owner
select public.platform_set_org_plan(current_setting('t.org')::uuid, 'growth', 'test downgrade');
select public.zz_expect_fail($$select public.platform_set_org_plan(current_setting('t.org')::uuid, 'growth', 'same again')$$, 'unchanged plan');
select public.zz_expect_fail($$select public.platform_set_org_plan(current_setting('t.org')::uuid, 'scale', '  ')$$, 'blank reason');
select public.zz_expect_fail($$select public.platform_set_org_plan(current_setting('t.org')::uuid, 'enterprise', 'bad plan code')$$, 'bad plan');
select public.zz_expect_fail($$select * from public.profitability_rows(current_setting('t.org')::uuid, current_date-10, current_date, false)$$, 'platform owner on non-scale org');
reset role;
select public.zz_as_user('f0000000-0000-4000-8000-0000000000a2');
select public.zz_expect_fail($$select * from public.profitability_rows(current_setting('t.org')::uuid, current_date-10, current_date, false)$$, 'admin on non-scale org');
reset role;

-- ---- owner: scale again, audit written, flag kill switch ----------------------------
select public.zz_as_user('f0000000-0000-4000-8000-0000000000a1');
select public.platform_set_org_plan(current_setting('t.org')::uuid, 'scale', 'restore scale');
do $t$ declare n int; r jsonb; begin
  select count(*) into n from public.platform_audit_logs where action = 'org.plan_changed';
  if n < 3 then raise exception 'FAIL audit rows %', n; end if;
  select count(*) into n from public.profitability_rows(current_setting('t.org')::uuid, current_date-40, current_date, false);
  if n < 4 then raise exception 'FAIL owner rows %', n; end if;
  r := public.platform_set_feature_flag('profitability_module', current_setting('t.org')::uuid, false, 'kill switch test');
  begin
    perform * from public.profitability_rows(current_setting('t.org')::uuid, current_date-40, current_date, false);
    raise exception 'FAIL flag off should deny';
  exception when insufficient_privilege then null; end;
  perform public.platform_set_feature_flag('profitability_module', current_setting('t.org')::uuid, null, 'clear override');
  select count(*) into n from public.profitability_rows(current_setting('t.org')::uuid, current_date-40, current_date, false);
  if n < 4 then raise exception 'FAIL after clear %', n; end if;
  raise notice 'PASS owner: plan audit, rows, flag kill-switch';
end $t$;
select public.zz_expect_fail($$update public.platform_audit_logs set reason = 'tampered entry' where true$$, 'audit immutable (update)');
select public.zz_expect_fail($$delete from public.platform_audit_logs where true$$, 'audit immutable (delete)');
reset role;

-- ---- org detail: owner gets the document, shape checked ---------------------------------
select public.zz_as_user('f0000000-0000-4000-8000-0000000000a1');
do $t$ declare d jsonb; begin
  d := public.platform_org_detail(current_setting('t.org')::uuid);
  if d #>> '{organisation,slug}' <> 'cape-shuttle-ops' then raise exception 'FAIL detail org'; end if;
  if (d #>> '{counts,total,trips}')::int < 1 or d -> 'counts' -> 'last_30d' is null then raise exception 'FAIL detail counts'; end if;
  if jsonb_array_length(d -> 'flags') < 1 or jsonb_array_length(d -> 'audit') < 1 then raise exception 'FAIL detail flags/audit'; end if;
  raise notice 'PASS owner org detail';
end $t$;
select public.zz_expect_fail($$select public.platform_org_detail(gen_random_uuid())$$, 'unknown org');
reset role;
select public.zz_as_user('f0000000-0000-4000-8000-0000000000a3');
select public.zz_expect_fail($$select public.platform_org_detail(current_setting('t.org')::uuid)$$, 'manager org detail');
reset role;

-- ---- anon has nothing -----------------------------------------------------------------------
set local role anon;
select public.zz_expect_fail($$select public.platform_overview()$$, 'anon overview');
select public.zz_expect_fail($$select public.platform_org_detail(gen_random_uuid())$$, 'anon org detail');
select public.zz_expect_fail($$select * from public.profitability_rows(gen_random_uuid(), current_date-1, current_date, false)$$, 'anon rows');
reset role;

rollback;
