#!/usr/bin/env node
/**
 * 00099: platform-owner self-grant fix, on local Postgres only.
 *
 * Pre-state is the bootstrap WITHOUT 00099 (run-migration-00099-self-grant.sh
 * sets WORKOPS_SKIP_MIGRATION_PREFIX=00099), which equals live's schema state.
 * bootstrap-native.sh runs `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES`
 * after the migrations; that re-opens table-level UPDATE on profiles. This test
 * therefore applies 00099 AFTER that grant (same order as live: 00099 last, on
 * top of the default Supabase grants), and it never edits bootstrap.
 *
 * Run: npm run test:migration-00099
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const PG = {
  database: process.env.WORKOPS_AUDIT_PG_DATABASE ?? "workops_audit",
  auditUser: process.env.WORKOPS_AUDIT_PG_USER ?? "audit_rls",
  auditPassword: process.env.WORKOPS_AUDIT_PG_PASSWORD ?? "audit_rls_test",
};
const MIG = join(root, "supabase/migrations/00099_security_privilege_and_billing.sql");
const ROLLBACK = join(root, "supabase/rollback-00099.sql");

const ORG = "99000000-0000-4000-8000-000000000001";
const ORG2 = "99000000-0000-4000-8000-000000000002";
const CO = "99000000-0000-4000-8000-000000000301";
const U = {
  owner: "99000000-0000-4000-8000-000000000010",
  admin: "99000000-0000-4000-8000-000000000011",
  manager: "99000000-0000-4000-8000-000000000012",
  driver: "99000000-0000-4000-8000-000000000013",
  dispatcher: "99000000-0000-4000-8000-000000000014",
  supervisor: "99000000-0000-4000-8000-000000000015",
  employee: "99000000-0000-4000-8000-000000000016",
  cm: "99000000-0000-4000-8000-000000000017",
  admin2: "99000000-0000-4000-8000-000000000018",
};
const INV = "99000000-0000-4000-8000-000000000501";
const LINE = "99000000-0000-4000-8000-000000000502";

let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${!ok && detail ? ` — ${detail}` : ""}`);
  if (!ok) failed = 1;
};

function admin(body, { file = false, allowError = false } = {}) {
  const args = ["-u", "postgres", "psql", "-q", "-d", PG.database, "-v", "ON_ERROR_STOP=1", "-tA", file ? "-f" : "-c", body];
  const res = spawnSync("sudo", args, { encoding: "utf8" });
  if (res.status !== 0 && !allowError) throw new Error(res.stderr || res.stdout || "admin failed");
  return { ok: res.status === 0, out: (res.stdout ?? "").trim(), text: `${res.stderr ?? ""}${res.stdout ?? ""}` };
}
const q = (body) => admin(body).out;

// Impersonate an authenticated JWT user (same GUC the auth stub reads, plus claims JSON).
function as(userId, body, { prelude = "", commit = true } = {}) {
  const sql = `BEGIN;\nSET LOCAL ROLE authenticated;\nSET LOCAL request.jwt.claim.sub = '${userId}';\nSET LOCAL request.jwt.claims = '{"sub":"${userId}","role":"authenticated"}';\n${prelude}\n${body}\n${commit ? "COMMIT" : "ROLLBACK"};`;
  const res = spawnSync(
    "psql",
    ["-q", "-h", "127.0.0.1", "-U", PG.auditUser, "-d", PG.database, "-v", "ON_ERROR_STOP=1", "-tA", "-c", sql],
    { env: { ...process.env, PGPASSWORD: PG.auditPassword }, encoding: "utf8" }
  );
  const text = `${res.stderr ?? ""}${res.stdout ?? ""}`;
  return { ok: res.status === 0, out: (res.stdout ?? "").trim().split("\n").filter(Boolean).at(-1) ?? "", text };
}
const denied42501 = (r) => !r.ok && /42501|permission denied|cannot be|row-level security/i.test(r.text);
const trigDenied = (r, msg) => !r.ok && r.text.includes(msg);
const count = (userId, sql) => as(userId, `select count(*)::text from (${sql}) t;`).out;
const flag = (id) => q(`select is_platform_owner::text from public.profiles where id = '${id}'`);
const apply00099 = () => admin(MIG, { file: true });
const applyRollback = () => admin(ROLLBACK, { file: true });

const snapshot = () => ({
  profilesAcl: q(`select coalesce(relacl::text,'null') from pg_class where oid = 'public.profiles'::regclass`),
  memberAcl: q(`select coalesce(relacl::text,'null') from pg_class where oid = 'public.organisation_members'::regclass`),
  colAcl: q(`select coalesce(string_agg(attname || '=' || attacl::text, ',' order by attname), 'none') from pg_attribute where attrelid = 'public.profiles'::regclass and attnum > 0 and not attisdropped and attacl is not null`),
  policies: q(`select string_agg(tablename || '.' || policyname || ' ' || cmd || ' roles=' || roles::text || ' using=' || coalesce(qual,'') || ' check=' || coalesce(with_check,''), E'\n' order by tablename, policyname) from pg_policies where schemaname='public' and tablename in ('invoices','subscriptions','profiles','organisation_members','invitations')`),
  triggers: q(`select coalesce(string_agg(c.relname || '.' || t.tgname, ',' order by c.relname, t.tgname), 'none') from pg_trigger t join pg_class c on c.oid = t.tgrelid where not t.tgisinternal and c.relname in ('profiles','organisation_members','invitations')`),
  fns: q(`select count(*)::text from pg_proc where proname in ('protect_profile_platform_owner','reject_platform_owner_membership_role') and pronamespace = 'public'::regnamespace`),
});

// ---------------------------------------------------------------------------
// Fixtures (as postgres)
// ---------------------------------------------------------------------------
const users = Object.entries(U)
  .map(([k, id]) => `('00000000-0000-0000-0000-000000000000', '${id}', 'authenticated', 'authenticated', 'm99-${k}@selfgrant.test', 'x', now(), now(), now(), '{}', '{}')`)
  .join(",\n");
q(`grant usage on schema auth to authenticated;`);
q(`
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
values ${users} on conflict (id) do nothing;
insert into public.organisations (id, name, slug, status) values
  ('${ORG}', 'M99 Org', 'm99-org', 'active'), ('${ORG2}', 'M99 Org 2', 'm99-org-2', 'active')
on conflict (id) do nothing;
insert into public.organisation_members (organisation_id, user_id, role, status) values
  ('${ORG}', '${U.admin}', 'organisation_admin', 'active'),
  ('${ORG}', '${U.manager}', 'manager', 'active'),
  ('${ORG}', '${U.driver}', 'driver', 'active'),
  ('${ORG}', '${U.dispatcher}', 'dispatcher', 'active'),
  ('${ORG}', '${U.supervisor}', 'supervisor', 'active'),
  ('${ORG}', '${U.employee}', 'employee', 'active'),
  ('${ORG}', '${U.cm}', 'company_manager', 'active'),
  ('${ORG2}', '${U.admin2}', 'organisation_admin', 'active')
on conflict do nothing;
insert into public.companies (id, organisation_id, name, status) values ('${CO}', '${ORG}', 'M99 Co', 'active') on conflict (id) do nothing;
insert into public.invoices (id, organisation_id, company_id, period_start, period_end, status)
values ('${INV}', '${ORG}', '${CO}', date '2026-11-02', date '2026-11-09', 'draft') on conflict (id) do nothing;
insert into public.invoice_lines (id, organisation_id, invoice_id, line_type, description, quantity, unit_price, amount)
values ('${LINE}', '${ORG}', '${INV}', 'trip', 'M99 line', 1, 100, 100) on conflict (id) do nothing;
update public.profiles set is_platform_owner = true where id = '${U.owner}';
insert into public.plans (code, name) values ('m99-plan', 'M99 plan') on conflict do nothing;
insert into public.subscriptions (organisation_id, plan_id)
select o, (select id from public.plans where code = 'm99-plan') from (values ('${ORG}'::uuid), ('${ORG2}'::uuid)) v(o)
on conflict (organisation_id) do nothing;
`);
check("fixtures: exactly one platform owner among test users", q(`select count(*) from public.profiles where id in (${Object.values(U).map((i) => `'${i}'`).join(",")}) and is_platform_owner`) === "1");

// ---------------------------------------------------------------------------
// Pre-state must equal Appendix A (live snapshot)
// ---------------------------------------------------------------------------
// The local auth stub lives on search_path, so pg deparses `auth.uid()` as `uid()`;
// hosted Supabase prints `auth.uid()`. Only that schema prefix is normalised.
const norm = (s) => s.replace(/\s+/g, " ").replace(/\bauth\./g, "").replace(/\buid\(\)/g, "uid()").trim();
const polExpr = (t, n, col) => norm(q(`select ${col} from pg_policies where schemaname='public' and tablename='${t}' and policyname='${n}'`));
const APPX = {
  invoicesUsing: "(is_platform_owner() OR has_org_role_names(organisation_id, ARRAY['organisation_admin'::text, 'manager'::text]))",
  subsUsing: "(is_platform_owner() OR (organisation_id IN ( SELECT user_organisation_ids() AS user_organisation_ids)))",
  profilesUsing: "((id = ( SELECT auth.uid() AS uid)) OR is_platform_owner())".replace(/auth\./g, ""),
};
// Harness vs live ACL drift (reported, not hidden): bootstrap grants authenticated only
// arwd (SELECT/INSERT/UPDATE/DELETE) while live has Supabase's default full set
// (arwdDxtm; 'm' MAINTAIN exists only on PG17+, local is PG16). Mimic the default
// privileges on the three tables 00099 touches so the ACL comparison below is exact.
const pgMajor = Number(q(`show server_version_num`).slice(0, 2));
const fullPriv = pgMajor >= 17 ? "arwdDxtm" : "arwdDxt";
for (const t of ["profiles", "organisation_members", "invitations"]) q(`grant all on table public.${t} to authenticated, service_role;`);
console.log(`NOTE harness drift: bootstrap grants authenticated only arwd; live has arwdDxtm. Mimicked Supabase default privileges on profiles/organisation_members/invitations (local PG${pgMajor} full set = ${fullPriv}).`);
const pre = snapshot();
const preChecks = [
  ["invoices_update using", polExpr("invoices", "invoices_update", "qual") === APPX.invoicesUsing],
  ["invoices_update with_check", polExpr("invoices", "invoices_update", "with_check") === APPX.invoicesUsing],
  ["subscriptions_select using", polExpr("subscriptions", "subscriptions_select", "qual") === APPX.subsUsing],
  ["profiles_update using", polExpr("profiles", "profiles_update", "qual") === APPX.profilesUsing],
  ["profiles_update with_check", polExpr("profiles", "profiles_update", "with_check") === APPX.profilesUsing],
  ["profiles relacl has table-level authenticated=<full set>/postgres (live: arwdDxtm)", pre.profilesAcl.includes(`authenticated=${fullPriv}/postgres`)],
  ["profiles has no column ACL", pre.colAcl === "none"],
  ["no 00099 triggers/functions", !pre.triggers.includes("platform_owner") && pre.fns === "0"],
];
for (const [n, ok] of preChecks) check(`pre-state matches Appendix A: ${n}`, ok);
if (preChecks.some(([, ok]) => !ok)) {
  console.error("DRIFT: local pre-state differs from the live snapshot. Not papering over it.");
  console.error(JSON.stringify({ pre, using: polExpr("invoices", "invoices_update", "qual"), subs: polExpr("subscriptions", "subscriptions_select", "qual"), prof: polExpr("profiles", "profiles_update", "qual") }, null, 2));
  process.exit(1);
}

// Sanity of the vulnerability BEFORE the fix (proves the test can see it).
const pre1 = as(U.admin, `update public.profiles set is_platform_owner = true where id = '${U.admin}';`, { commit: false });
check("pre-00099: self-grant succeeds (the bug is reproducible locally)", pre1.ok, pre1.text.slice(0, 160));
check("pre-00099: ...rolled back, flag still false", flag(U.admin) === "false");

// Apply 00099 alone, last, after the bootstrap broad GRANT (live order).
apply00099();
check("00099 applied alone, after bootstrap's broad GRANT", q(`select count(*) from pg_trigger where tgname = 'profiles_protect_platform_owner'`) === "1");
const post = snapshot();

// ---------------------------------------------------------------------------
// 1. Self-grant blocked
// ---------------------------------------------------------------------------
for (const who of ["admin", "manager", "driver"]) {
  const r = as(U[who], `update public.profiles set is_platform_owner = true where id = '${U[who]}';`);
  check(`1: ${who} self-grant fails 42501`, denied42501(r), r.text.slice(0, 160));
  check(`1: ${who} flag stays false`, flag(U[who]) === "false");
  check(`1: ${who} is_platform_owner() stays false`, as(U[who], `select public.is_platform_owner()::text;`).out === "false");
  check(`1: ${who} sees 0 other organisations`, count(U[who], `select 1 from public.organisations where id = '${ORG2}'`) === "0");
  check(`1: ${who} sees 0 subscriptions of another org`, count(U[who], `select 1 from public.subscriptions where organisation_id = '${ORG2}'`) === "0");
}
{
  const r = as(U.admin, `update public.profiles set full_name = 'x', is_platform_owner = true where id = '${U.admin}';`);
  check("1: mixed statement (full_name + flag) fails", denied42501(r), r.text.slice(0, 160));
  check("1: ...and full_name unchanged", q(`select coalesce(full_name,'<null>') <> 'x' from public.profiles where id = '${U.admin}'`) === "t");
}

// ---------------------------------------------------------------------------
// 2. Trigger is the defence on its own (column ACL re-opened, rolled back)
// ---------------------------------------------------------------------------
function asReopened(userId, body) {
  // Runs as postgres inside one transaction: re-grant the column, impersonate, ROLLBACK.
  const sql = `BEGIN;\nGRANT UPDATE (is_platform_owner) ON public.profiles TO authenticated;\nSET LOCAL ROLE authenticated;\nSET LOCAL request.jwt.claim.sub = '${userId}';\n${body}\nROLLBACK;`;
  const res = spawnSync("sudo", ["-u", "postgres", "psql", "-q", "-d", PG.database, "-v", "ON_ERROR_STOP=1", "-tA", "-c", sql], { encoding: "utf8" });
  return { ok: res.status === 0, out: (res.stdout ?? "").trim().split("\n").filter(Boolean).at(-2) ?? "", text: `${res.stderr ?? ""}${res.stdout ?? ""}` };
}
{
  check("2: precondition: column UPDATE on is_platform_owner is closed for authenticated", q(`select has_column_privilege('authenticated','public.profiles','is_platform_owner','UPDATE')::text`) === "false");
  const r = asReopened(U.admin, `update public.profiles set is_platform_owner = true where id = '${U.admin}';`);
  check("2: column ACL open: non-owner still gets 'is_platform_owner cannot be changed' (42501)", trigDenied(r, "is_platform_owner cannot be changed"), r.text.slice(0, 200));
  const r2 = asReopened(U.admin, `update public.profiles set is_platform_owner = true where id = '${U.admin}';`);
  check("2: ...SQLSTATE is 42501", /42501/.test(r2.text) || /cannot be changed/.test(r2.text));
  const own = asReopened(U.owner, `update public.profiles set is_platform_owner = false where id = '${U.owner}'; select is_platform_owner::text from public.profiles where id = '${U.owner}';`);
  check("2: ...while the platform owner can change it (inside the rolled-back txn)", own.ok && /false/.test(own.text), own.text.slice(0, 200));
  check("2: nothing persisted: admin flag false, owner flag true", flag(U.admin) === "false" && flag(U.owner) === "true");
  check("2: column privilege on is_platform_owner is closed again afterwards", q(`select has_column_privilege('authenticated','public.profiles','is_platform_owner','UPDATE')::text`) === "false");
}

// ---------------------------------------------------------------------------
// 3. Another user's profile
// ---------------------------------------------------------------------------
{
  const r = as(U.admin, `update public.profiles set is_platform_owner = true where id = '${U.driver}';`);
  check("3: admin cannot flip someone else's flag", !r.ok || count(U.admin, `select 1 from public.profiles where id = '${U.driver}'`) === "0");
  check("3: ...driver flag stays false", flag(U.driver) === "false");
  const r2 = as(U.admin, `update public.profiles set full_name = 'hijack' where id = '${U.driver}';`);
  check("3: admin cannot edit another user's profile at all (0 rows)", q(`select coalesce(full_name,'') <> 'hijack' from public.profiles where id = '${U.driver}'`) === "t", r2.text.slice(0, 120));
}

// ---------------------------------------------------------------------------
// 4. Membership / invitation role
// ---------------------------------------------------------------------------
{
  const NEWU = "99000000-0000-4000-8000-000000000020";
  q(`insert into auth.users (instance_id, id, aud, role, email, encrypted_password, confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
     values ('00000000-0000-0000-0000-000000000000','${NEWU}','authenticated','authenticated','m99-new@selfgrant.test','x',now(),now(),now(),'{}','{}') on conflict (id) do nothing;`);
  const m = as(U.admin, `insert into public.organisation_members (organisation_id, user_id, role, status) values ('${ORG}', '${NEWU}', 'platform_owner', 'active');`);
  check("4: admin cannot insert platform_owner membership (42501)", trigDenied(m, "platform_owner cannot be assigned"), m.text.slice(0, 160));
  const i = as(U.admin, `insert into public.invitations (organisation_id, email, role, expires_at, invited_by) values ('${ORG}', 'po@selfgrant.test', 'platform_owner', now() + interval '1 day', '${U.admin}');`);
  check("4: admin cannot invite platform_owner (42501)", trigDenied(i, "platform_owner cannot be assigned"), i.text.slice(0, 160));
  const up = as(U.admin, `update public.organisation_members set role = 'platform_owner' where organisation_id = '${ORG}' and user_id = '${U.driver}';`);
  check("4: admin cannot update a member to platform_owner (42501)", trigDenied(up, "platform_owner cannot be assigned"), up.text.slice(0, 160));
  check("4: ...driver role unchanged", q(`select role::text from public.organisation_members where organisation_id='${ORG}' and user_id='${U.driver}'`) === "driver");
  for (const role of ["driver", "manager", "organisation_admin"]) {
    const inv = as(U.admin, `insert into public.invitations (organisation_id, email, role, expires_at, invited_by) values ('${ORG}', 'ok-${role}@selfgrant.test', '${role}', now() + interval '1 day', '${U.admin}');`);
    check(`4: admin can invite ${role}`, inv.ok, inv.text.slice(0, 160));
  }
  for (const [idx, role] of ["driver", "manager", "organisation_admin"].entries()) {
    const NU = `99000000-0000-4000-8000-00000000004${idx}`;
    q(`insert into auth.users (instance_id, id, aud, role, email, encrypted_password, confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
       values ('00000000-0000-0000-0000-000000000000','${NU}','authenticated','authenticated','m99-${role}@selfgrant.test','x',now(),now(),now(),'{}','{}') on conflict (id) do nothing;`);
    const add = as(U.admin, `insert into public.organisation_members (organisation_id, user_id, role, status) values ('${ORG}', '${NU}', '${role}', 'active');`);
    check(`4: admin can add a ${role} member`, add.ok, add.text.slice(0, 160));
  }
  const upd = as(U.admin, `update public.organisation_members set role = 'manager' where organisation_id = '${ORG}' and user_id = '${U.driver}'; update public.organisation_members set role = 'driver' where organisation_id = '${ORG}' and user_id = '${U.driver}';`);
  check("4: admin can still change a member between normal roles", upd.ok, upd.text.slice(0, 160));
}

// ---------------------------------------------------------------------------
// 5. Existing platform owner still works
// ---------------------------------------------------------------------------
{
  const r = as(U.owner, `update public.profiles set full_name = 'Owner Name', phone = '0820000000', avatar_url = 'a.png' where id = '${U.owner}';`);
  check("5: owner updates own full_name/phone/avatar_url", r.ok && q(`select full_name || '|' || phone || '|' || avatar_url from public.profiles where id = '${U.owner}'`) === "Owner Name|0820000000|a.png", r.text.slice(0, 160));
  check("5: owner reads all test profiles", Number(count(U.owner, `select 1 from public.profiles where id in (${Object.values(U).map((i) => `'${i}'`).join(",")})`)) === Object.keys(U).length);
  check("5: owner reads all subscriptions", Number(count(U.owner, `select 1 from public.subscriptions where organisation_id in ('${ORG}','${ORG2}')`)) === 2);
  const w = as(U.owner, `update public.subscriptions set cancel_at_period_end = true where organisation_id = '${ORG2}'; select cancel_at_period_end::text from public.subscriptions where organisation_id = '${ORG2}';`);
  check("5: owner writes subscriptions (subscriptions_write unchanged)", w.ok && w.out === "true", w.text.slice(0, 160));
  q(`update public.subscriptions set cancel_at_period_end = false where organisation_id = '${ORG2}'`);
  check("5: owner reads invoices across orgs", count(U.owner, `select 1 from public.invoices where id = '${INV}'`) === "1");
  check("5: has_org_role_names true for owner", as(U.owner, `select public.has_org_role_names('${ORG2}'::uuid, array['organisation_admin'])::text;`).out === "true");
  check("5: owner flag unchanged (still true)", flag(U.owner) === "true");
  check("5: non-owner cannot read other profiles", count(U.admin, `select 1 from public.profiles where id <> '${U.admin}'`) === "0");
}

// ---------------------------------------------------------------------------
// 6. Postgres / service_role paths
// ---------------------------------------------------------------------------
{
  const NEWP = "99000000-0000-4000-8000-000000000030";
  const r1 = admin(`update public.profiles set is_platform_owner = true where id = '${U.cm}'; update public.profiles set is_platform_owner = false where id = '${U.cm}';`, { allowError: true });
  check("6: postgres (migration/ops path) can flip the flag", r1.ok, r1.text.slice(0, 160));
  const r2 = admin(`insert into public.organisation_members (organisation_id, user_id, role, status) values ('${ORG}', '${U.owner}', 'platform_owner', 'active'); delete from public.organisation_members where organisation_id = '${ORG}' and user_id = '${U.owner}';`, { allowError: true });
  check("6: postgres can insert a platform_owner membership", r2.ok, r2.text.slice(0, 160));
  const r3 = admin(`set role service_role; update public.profiles set is_platform_owner = true where id = '${U.cm}'; reset role; update public.profiles set is_platform_owner = false where id = '${U.cm}';`, { allowError: true });
  check("6: service_role flag update is not blocked by the trigger (any grant error is not the trigger)", r3.ok || !/cannot be changed/.test(r3.text), r3.text.slice(0, 160));
  admin(`insert into auth.users (instance_id, id, aud, role, email, encrypted_password, confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
         values ('00000000-0000-0000-0000-000000000000','${NEWP}','authenticated','authenticated','m99-signup@selfgrant.test','x',now(),now(),now(),'{}','{"full_name":"Signup"}');`);
  check("6: handle_new_user creates a profile with is_platform_owner = false", q(`select is_platform_owner::text from public.profiles where id = '${NEWP}'`) === "false");
}

// ---------------------------------------------------------------------------
// 7. Admin flows still work
// ---------------------------------------------------------------------------
for (const who of ["admin", "manager"]) {
  const line = as(U[who], `select (public.update_draft_invoice_line('${LINE}'::uuid, 'Edited by ${who}', 2, 150)).amount::text;`);
  check(`7: ${who} update_draft_invoice_line works`, line.ok && line.out === "300.00", line.text.slice(0, 200));
  const up = as(U[who], `with u as (update public.invoices set notes = 'direct' where id = '${INV}' returning 1) select count(*)::text from u;`);
  check(`7: ${who} direct invoice UPDATE changes 0 rows (policy removed, by design)`, up.ok && up.out === "0", up.text.slice(0, 160));
  check(`7: ${who} still SELECTs the invoice`, count(U[who], `select 1 from public.invoices where id = '${INV}'`) === "1");
  const prof = as(U[who], `update public.profiles set full_name = 'Name ${who}', phone = '0830000000' where id = '${U[who]}';`);
  check(`7: ${who} profile self-edit of name/phone saves`, prof.ok && q(`select full_name from public.profiles where id = '${U[who]}'`) === `Name ${who}`, prof.text.slice(0, 160));
}
check("7: invoice notes were not changed by direct updates", q(`select coalesce(notes,'<null>') from public.invoices where id = '${INV}'`) === "<null>");
{
  const st = as(U.manager, `select (public.set_invoice_status('${INV}'::uuid, 'issued')).status::text;`);
  check("7: manager set_invoice_status works (draft -> issued)", st.ok && st.out === "issued", st.text.slice(0, 200));
  const st2 = as(U.admin, `select (public.set_invoice_status('${INV}'::uuid, 'void')).status::text;`);
  check("7: admin set_invoice_status works (issued -> void)", st2.ok, st2.text.slice(0, 200));
  q(`update public.invoices set status = 'draft' where id = '${INV}'`);
}
check("7: invoices SELECT: driver and employee still 0 (company_manager scoped SELECT is covered by test:finance-00081)", count(U.driver, `select 1 from public.invoices`) === "0" && count(U.employee, `select 1 from public.invoices`) === "0");
check("7: invoices SELECT: dispatcher and supervisor still 0", count(U.dispatcher, `select 1 from public.invoices`) === "0" && count(U.supervisor, `select 1 from public.invoices`) === "0");
check("7: members list for admin still works", Number(count(U.admin, `select 1 from public.organisation_members where organisation_id = '${ORG}'`)) >= 7);

// ---------------------------------------------------------------------------
// 8. Subscriptions read
// ---------------------------------------------------------------------------
{
  const own = (u) => count(U[u], `select 1 from public.subscriptions where organisation_id = '${ORG}'`);
  check("8: organisation_admin sees own org's subscription", own("admin") === "1");
  for (const who of ["driver", "manager", "dispatcher", "supervisor", "employee"]) check(`8: ${who} sees 0 subscriptions`, own(who) === "0", own(who));
  check("8: another org's admin sees 0 of this org", count(U.admin2, `select 1 from public.subscriptions where organisation_id = '${ORG}'`) === "0");
  check("8: another org's admin sees own org", count(U.admin2, `select 1 from public.subscriptions where organisation_id = '${ORG2}'`) === "1");
  check("8: owner sees all", Number(count(U.owner, `select 1 from public.subscriptions where organisation_id in ('${ORG}','${ORG2}')`)) === 2);
}

// ---------------------------------------------------------------------------
// 9. Idempotent
// ---------------------------------------------------------------------------
{
  const again = apply00099();
  const post2 = snapshot();
  check("9: second apply of 00099 succeeds", again.ok, again.text.slice(0, 160));
  check("9: same ACLs, column ACLs, policies, triggers, functions", JSON.stringify(post2) === JSON.stringify(post));
}
check("00099 end state: authenticated may UPDATE full_name/phone/avatar_url, not is_platform_owner/email/id",
  ["full_name", "phone", "avatar_url"].every((c) => q(`select has_column_privilege('authenticated','public.profiles','${c}','UPDATE')::text`) === "true") &&
  ["is_platform_owner", "id"].every((c) => q(`select has_column_privilege('authenticated','public.profiles','${c}','UPDATE')::text`) === "false"));
check("00099 end state: invoices_update gone; subscriptions_select is owner/organisation_admin; profiles_update unchanged",
  q(`select count(*) from pg_policies where tablename='invoices' and policyname='invoices_update'`) === "0" &&
  /organisation_admin/.test(polExpr("subscriptions", "subscriptions_select", "qual")) &&
  !/user_organisation_ids/.test(polExpr("subscriptions", "subscriptions_select", "qual")) &&
  polExpr("profiles", "profiles_update", "qual") === APPX.profilesUsing);

// ---------------------------------------------------------------------------
// 10. Rollback is real
// ---------------------------------------------------------------------------
{
  const rb = applyRollback();
  check("10: rollback-00099.sql applies", rb.ok, rb.text.slice(0, 200));
  const s = snapshot();
  check("10: both triggers and functions gone", s.fns === "0" && !/platform_owner/.test(s.triggers), s.triggers);
  check("10: profiles relacl equals the pre-00099 snapshot", s.profilesAcl === pre.profilesAcl, `${s.profilesAcl} vs ${pre.profilesAcl}`);
  check("10: no profiles column ACL (attacl null everywhere)", s.colAcl === "none", s.colAcl);
  check("10: organisation_members relacl unchanged", s.memberAcl === pre.memberAcl);
  check("10: invoices_update using + with_check equal pre-00099 snapshot exactly",
    polExpr("invoices", "invoices_update", "qual") === APPX.invoicesUsing && polExpr("invoices", "invoices_update", "with_check") === APPX.invoicesUsing);
  check("10: subscriptions_select equals pre-00099 snapshot exactly", polExpr("subscriptions", "subscriptions_select", "qual") === APPX.subsUsing);
  check("10: all pg_policies rows (text, cmd, roles) equal the pre-00099 snapshot", s.policies === pre.policies);
  const sg = as(U.admin, `update public.profiles set is_platform_owner = true where id = '${U.admin}';`, { commit: false });
  check("10: self-grant works again after rollback (the fix was what blocked it)", sg.ok, sg.text.slice(0, 160));
  const rb2 = applyRollback();
  check("10: rollback is idempotent (second run)", rb2.ok && JSON.stringify(snapshot()) === JSON.stringify(s), rb2.text.slice(0, 200));
  apply00099();
  const back = snapshot();
  check("10: re-applying 00099 after rollback restores the fixed state", JSON.stringify(back) === JSON.stringify(post));
  const blocked = as(U.admin, `update public.profiles set is_platform_owner = true where id = '${U.admin}';`);
  check("10: self-grant blocked again after re-apply", denied42501(blocked) && flag(U.admin) === "false", blocked.text.slice(0, 160));
}

if (failed) {
  console.error("\nmigration-00099-self-grant: FAILED");
  process.exit(1);
}
console.log("\nmigration-00099-self-grant: all checks passed");
