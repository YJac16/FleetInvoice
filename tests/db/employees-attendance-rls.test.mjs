#!/usr/bin/env node
/**
 * GoOps v2 step 7.3: 00109 employees_select and 00110 attendance_events_select.
 * Per role, as the authenticated role under RLS:
 *  - employees: admin / manager / dispatcher / supervisor see the org;
 *    a driver sees only passengers of trips assigned to them (released
 *    assignments do not count); an employee sees only themself; a company
 *    manager sees only their companies; another org sees nothing
 *  - attendance_events: admin / manager / dispatcher / supervisor see all;
 *    a driver sees only rows they recorded; employee own; company manager
 *    scoped; another org nothing
 *  - the driver trips page embed (trip_passengers -> employees) still shows
 *    the assigned driver's passengers; the manager passengers dialog too
 *  - rollback restores the exact pre-release policies; re-apply is idempotent
 * Fake data only. Local throwaway Postgres only (scripts/local-db).
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (p) => readFileSync(join(root, p), "utf8");
const FILES = {
  m109: "supabase/migrations/00109_employees_select_restrict.sql",
  m110: "supabase/migrations/00110_attendance_events_restrict.sql",
  rb109: "supabase/rollback-00109.sql",
  rb110: "supabase/rollback-00110.sql",
  m115: "supabase/migrations/00115_employees_admin_manager_only.sql",
  rb115: "supabase/rollback-00115.sql",
};

let failed = 0;
function check(name, pass, detail = "") {
  console.log(pass ? `PASS ${name}` : `FAIL ${name} ${detail}`);
  if (!pass) failed = 1;
}

if (spawnSync("which", ["psql"]).status !== 0) {
  console.error("FAIL integration — psql not available (required)");
  process.exit(1);
}

const PG = {
  database: process.env.WORKOPS_AUDIT_PG_DATABASE ?? "workops_audit",
  auditUser: process.env.WORKOPS_AUDIT_PG_USER ?? "audit_rls",
  auditPassword: process.env.WORKOPS_AUDIT_PG_PASSWORD ?? "audit_rls_test",
};

function psqlAdmin(body) {
  const res = spawnSync(
    "sudo",
    ["-u", "postgres", "psql", "-q", "-d", PG.database, "-v", "ON_ERROR_STOP=1", "-tA", "-c", body],
    { encoding: "utf8" }
  );
  if (res.status !== 0) throw new Error(res.stderr || res.stdout || "psqlAdmin failed");
  return (res.stdout ?? "").trim();
}
function psqlFile(rel) {
  const res = spawnSync(
    "sudo",
    ["-u", "postgres", "psql", "-q", "-d", PG.database, "-v", "ON_ERROR_STOP=1", "-f", "-"],
    { encoding: "utf8", input: read(rel) }
  );
  return res.status === 0 ? "" : res.stderr || res.stdout || "failed";
}
function psqlAs(userId, body) {
  const res = spawnSync(
    "psql",
    ["-q", "-h", "127.0.0.1", "-U", PG.auditUser, "-d", PG.database, "-v", "ON_ERROR_STOP=1", "-tA", "-c",
      `BEGIN; SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub = '${userId}'; ${body} COMMIT;`],
    { env: { ...process.env, PGPASSWORD: PG.auditPassword }, encoding: "utf8" }
  );
  if (res.status !== 0) return `ERROR ${res.stderr}`;
  return (res.stdout ?? "").trim().split("\n").filter(Boolean).at(-1) ?? "";
}

// ---------------------------------------------------------------------------
// Static checks
// ---------------------------------------------------------------------------
const code = (t) => t.replace(/--[^\n]*/g, "");
for (const [name, rel] of Object.entries(FILES)) {
  const t = read(rel);
  check(`${name} wrapped in begin/commit`, /^\s*begin;/.test(code(t)) && /commit;\s*$/.test(code(t)));
  check(`${name} header: not applied to any remote database`, /Not applied to any remote database/.test(t));
}
check(
  "00109 touches only employees_select",
  !/policy\s+employees_(insert|update|delete)/i.test(code(read(FILES.m109))) &&
    !/policy\s+\w+\s+on\s+public\.(?!employees\b)/i.test(code(read(FILES.m109)))
);
check(
  "00110 touches only attendance_events_select",
  (code(read(FILES.m110)).match(/policy\s+(?:if exists\s+)?(\w+)/gi) ?? []).every((m) => /attendance_events_select/.test(m))
);
check("00110 drops the driver from the all-rows role list", !/'driver',?\s*\n\s*\]/.test(code(read(FILES.m110))));
check("00109 helper pins search_path", /security definer\s+set search_path = pg_catalog, public/.test(read(FILES.m109)));

// ---------------------------------------------------------------------------
// Fixtures (fake data)
// ---------------------------------------------------------------------------
if (!process.env.WORKOPS_SKIP_BOOTSTRAP) {
  const bootstrap = spawnSync("bash", [join(root, "scripts/local-db/bootstrap-native.sh")], {
    encoding: "utf8",
    env: { ...process.env, WORKOPS_AUDIT_PG_PORT: "5432" },
  });
  if (bootstrap.status !== 0) {
    console.error("FAIL integration — bootstrap-native.sh failed");
    console.error(bootstrap.stderr || bootstrap.stdout);
    process.exit(1);
  }
}

const id = (n) => `d1090000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(1);
const ORG2 = id(2);
const U = {
  admin: id(11),
  manager: id(12),
  dispatcher: id(13),
  supervisor: id(14),
  driverA: id(15),
  driverB: id(16),
  employee: id(17),
  companyMgr: id(18),
  outsider: id(19),
};
const DRV_A = id(201);
const DRV_B = id(202);
const CO_A = id(301);
const CO_B = id(302);
const E1 = id(401); // company A, self of U.employee, passenger on T1
const E2 = id(402); // company B, not a passenger of driver A
const E3 = id(403); // company A, passenger on T1
const E9 = id(409); // other org
const T1 = id(501); // assigned to driver A (open); driver B released
const T2 = id(502); // no open assignment
const EV1 = id(601); // T1 / E3, recorded by driver A
const EV2 = id(602); // T1 / E1, recorded by admin
const EV3 = id(603); // T2 / E2, recorded by driver B

psqlAdmin(`grant usage on schema auth to authenticated, anon;`);
psqlAdmin(`
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
select '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email, crypt('x', gen_salt('bf')), now(), now(), now(), '{}', '{}'
from (values
${Object.entries(U).map(([k, v]) => `  ('${v}'::uuid, '${k.toLowerCase()}@rls109.example.com')`).join(",\n")}
) as u(id, email)
on conflict (id) do nothing;
insert into public.organisations (id, name, slug, status) values
  ('${ORG}', 'Rls109 Test Org', 'rls109-org', 'active'),
  ('${ORG2}', 'Rls109 Other Org', 'rls109-other', 'active')
on conflict (id) do nothing;
insert into public.organisation_members (organisation_id, user_id, role, status) values
  ('${ORG}', '${U.admin}', 'organisation_admin', 'active'),
  ('${ORG}', '${U.manager}', 'manager', 'active'),
  ('${ORG}', '${U.dispatcher}', 'dispatcher', 'active'),
  ('${ORG}', '${U.supervisor}', 'supervisor', 'active'),
  ('${ORG}', '${U.driverA}', 'driver', 'active'),
  ('${ORG}', '${U.driverB}', 'driver', 'active'),
  ('${ORG}', '${U.employee}', 'employee', 'active'),
  ('${ORG}', '${U.companyMgr}', 'company_manager', 'active'),
  ('${ORG2}', '${U.outsider}', 'organisation_admin', 'active')
on conflict do nothing;
insert into public.companies (id, organisation_id, name, status) values
  ('${CO_A}', '${ORG}', 'Example Client A', 'active'),
  ('${CO_B}', '${ORG}', 'Example Client B', 'active')
on conflict (id) do nothing;
insert into public.member_scopes (organisation_id, membership_id, company_id)
select '${ORG}', m.id, '${CO_A}' from public.organisation_members m
where m.organisation_id = '${ORG}' and m.user_id = '${U.companyMgr}'
  and not exists (select 1 from public.member_scopes s where s.membership_id = m.id);
insert into public.drivers (id, organisation_id, profile_id, full_name, status) values
  ('${DRV_A}', '${ORG}', '${U.driverA}', 'Test Driver A', 'active'),
  ('${DRV_B}', '${ORG}', '${U.driverB}', 'Test Driver B', 'active')
on conflict (id) do nothing;
insert into public.employees (id, organisation_id, company_id, profile_id, full_name, phone, home_address) values
  ('${E1}', '${ORG}', '${CO_A}', '${U.employee}', 'Test Passenger One', '000 000 0001', '1 Example Street'),
  ('${E2}', '${ORG}', '${CO_B}', null, 'Test Passenger Two', '000 000 0002', '2 Example Street'),
  ('${E3}', '${ORG}', '${CO_A}', null, 'Test Passenger Three', '000 000 0003', '3 Example Street'),
  ('${E9}', '${ORG2}', null, null, 'Test Passenger Other', '000 000 0009', '9 Example Street')
on conflict (id) do nothing;
insert into public.trips (id, organisation_id, company_id, planned_start, is_staff_transport, area_text) values
  ('${T1}', '${ORG}', '${CO_A}', '2026-11-02 07:00+02', true, 'Example Area'),
  ('${T2}', '${ORG}', '${CO_B}', '2026-11-02 08:00+02', true, 'Example Area')
on conflict (id) do nothing;
insert into public.trip_assignments (organisation_id, trip_id, driver_id, released_at)
select v.org, v.trip, v.drv, v.rel from (values
  ('${ORG}'::uuid, '${T1}'::uuid, '${DRV_B}'::uuid, timestamptz '2026-11-01 10:00+02'),
  ('${ORG}'::uuid, '${T1}'::uuid, '${DRV_A}'::uuid, null::timestamptz)
) v(org, trip, drv, rel)
where not exists (select 1 from public.trip_assignments ta where ta.trip_id = v.trip and ta.driver_id = v.drv);
insert into public.trip_passengers (organisation_id, trip_id, employee_id)
select '${ORG}', v.trip, v.emp from (values ('${T1}'::uuid, '${E1}'::uuid), ('${T1}'::uuid, '${E3}'::uuid), ('${T2}'::uuid, '${E2}'::uuid)) v(trip, emp)
where not exists (select 1 from public.trip_passengers tp where tp.trip_id = v.trip and tp.employee_id = v.emp);
insert into public.attendance_events (id, organisation_id, trip_id, employee_id, event_type, recorded_by) values
  ('${EV1}', '${ORG}', '${T1}', '${E3}', 'boarded', '${U.driverA}'),
  ('${EV2}', '${ORG}', '${T1}', '${E1}', 'boarded', '${U.admin}'),
  ('${EV3}', '${ORG}', '${T2}', '${E2}', 'boarded', '${U.driverB}')
on conflict (id) do nothing;
`);

// 00115 (admin/manager only) supersedes the 00109 policy. This file tests 00109
// and 00110 as shipped, so step back to the 00109 state first; 00115 is
// re-applied at the end and covered by tests/db/employees-admin-manager-only.test.mjs.
{
  const e = psqlFile(FILES.rb115);
  check("setup: rollback-00115 restores the 00109 state", e === "", e);
}

const names = { [E1]: "E1", [E2]: "E2", [E3]: "E3", [E9]: "E9", [EV1]: "EV1", [EV2]: "EV2", [EV3]: "EV3" };
const label = (out) =>
  out.startsWith("ERROR") ? out : out.split(",").filter(Boolean).map((x) => names[x] ?? x).sort().join(",");
const seeEmployees = (u) =>
  label(psqlAs(u, `select coalesce(string_agg(id::text, ',' order by id), '') from public.employees where id in ('${E1}','${E2}','${E3}','${E9}');`));
const seeEvents = (u) =>
  label(psqlAs(u, `select coalesce(string_agg(id::text, ',' order by id), '') from public.attendance_events where id in ('${EV1}','${EV2}','${EV3}');`));
// The driver trips page / manager dialog embed: trip_passengers -> employees.
const embedT1 = (u) =>
  psqlAs(
    u,
    `select count(*) || '/' || count(e.id) from public.trip_passengers tp left join public.employees e on e.id = tp.employee_id where tp.trip_id = '${T1}';`
  );

const EXPECT_109 = {
  admin: "E1,E2,E3",
  manager: "E1,E2,E3",
  dispatcher: "E1,E2,E3",
  supervisor: "E1,E2,E3",
  driverA: "E1,E3",
  driverB: "",
  employee: "E1",
  companyMgr: "E1,E3",
  outsider: "E9", // own org only
};
const EXPECT_110 = {
  admin: "EV1,EV2,EV3",
  manager: "EV1,EV2,EV3",
  dispatcher: "EV1,EV2,EV3",
  supervisor: "EV1,EV2,EV3",
  driverA: "EV1",
  driverB: "EV3",
  employee: "EV2",
  companyMgr: "EV1,EV2",
  outsider: "",
};

function roleMatrix(tag, expEmp, expEv) {
  for (const [role, uid] of Object.entries(U)) {
    const e = seeEmployees(uid);
    check(`${tag} employees: ${role} sees [${expEmp[role]}]`, e === expEmp[role], `got [${e}]`);
    const a = seeEvents(uid);
    check(`${tag} attendance_events: ${role} sees [${expEv[role]}]`, a === expEv[role], `got [${a}]`);
  }
}

roleMatrix("00109/00110", EXPECT_109, EXPECT_110);

// Screens that read employees through trip_passengers keep working.
check("driver A trips page: both passengers of T1 embed their employee", embedT1(U.driverA) === "2/2", embedT1(U.driverA));
check("manager passengers dialog: T1 embeds both employees", embedT1(U.manager) === "2/2", embedT1(U.manager));
check("dispatcher dispatch board: T1 embeds both employees", embedT1(U.dispatcher) === "2/2", embedT1(U.dispatcher));
// Driver pickup view: passengers of an UNASSIGNED trip (T2, passenger E2) are not readable.
const embedT2 = (u) =>
  psqlAs(
    u,
    `select count(*) || '/' || count(e.id) from public.trip_passengers tp left join public.employees e on e.id = tp.employee_id where tp.trip_id = '${T2}';`
  );
check("driver A sees no passengers (nor their employee rows) on unassigned trip T2", embedT2(U.driverA) === "0/0", embedT2(U.driverA));
check("driver B sees no passengers on unassigned trip T2", embedT2(U.driverB) === "0/0", embedT2(U.driverB));
check("manager still sees T2 passenger and employee", embedT2(U.manager) === "1/1", embedT2(U.manager));
check("driver B (released) sees no T1 passengers", embedT1(U.driverB) === "0/0", embedT1(U.driverB));
check(
  "employee self page: own passenger row embeds own employee",
  embedT1(U.employee) === "1/1",
  embedT1(U.employee)
);

// Writes unchanged: the INSERT/UPDATE/DELETE policies are the 00057 ones.
const otherPolicies = psqlAdmin(
  `select string_agg(polname || ':' || md5(coalesce(pg_get_expr(polqual, polrelid), '') || coalesce(pg_get_expr(polwithcheck, polrelid), '')), ',' order by polname) from pg_policy where polrelid = 'public.employees'::regclass and polname <> 'employees_select';`
);

// ---------------------------------------------------------------------------
// Rollback round trip
// ---------------------------------------------------------------------------
const qual = (table, pol) =>
  psqlAdmin(`select pg_get_expr(polqual, polrelid) from pg_policy where polrelid = 'public.${table}'::regclass and polname = '${pol}';`);
const afterEmp = qual("employees", "employees_select");
const afterEv = qual("attendance_events", "attendance_events_select");

// Expected pre-release text: the 00057 create policy statements, run in a
// transaction that is rolled back.
const m57 = read("supabase/migrations/00057_company_portal_phase1_isolation.sql");
const stmt = (pol, table) => {
  const m = m57.match(new RegExp(`create policy ${pol} on public\\.${table}[\\s\\S]*?\\n  \\);`));
  return `drop policy if exists ${pol} on public.${table}; ${m[0]}`;
};
const preQual = (pol, table) =>
  psqlAdmin(`begin; ${stmt(pol, table)} select pg_get_expr(polqual, polrelid) from pg_policy where polrelid = 'public.${table}'::regclass and polname = '${pol}'; rollback;`)
    .split("\n")
    .filter(Boolean)
    .join("\n");
const preEmp = preQual("employees_select", "employees");
const preEv = preQual("attendance_events_select", "attendance_events");

let err = psqlFile(FILES.rb110) || psqlFile(FILES.rb109);
check("rollbacks apply", err === "", err);
check("rollback-00109 restores the exact 00057 employees_select", qual("employees", "employees_select") === preEmp);
check("rollback-00110 restores the exact 00057 attendance_events_select", qual("attendance_events", "attendance_events_select") === preEv);
check(
  "rollback drops the 00109 helper",
  psqlAdmin(`select count(*) from pg_proc where proname = 'driver_can_see_employee';`) === "0"
);
const PRE = {
  emp: { ...Object.fromEntries(Object.keys(U).map((k) => [k, "E1,E2,E3"])), employee: "E1,E2,E3", companyMgr: "E1,E3", outsider: "E9" },
  ev: { ...Object.fromEntries(Object.keys(U).map((k) => [k, "EV1,EV2,EV3"])), employee: "EV2", companyMgr: "EV1,EV2", outsider: "" },
};
roleMatrix("rolled back", PRE.emp, PRE.ev);

err = psqlFile(FILES.m109) || psqlFile(FILES.m110) || psqlFile(FILES.m109) || psqlFile(FILES.m110);
check("re-apply (twice) succeeds", err === "", err);
check("re-apply: employees_select identical", qual("employees", "employees_select") === afterEmp);
check("re-apply: attendance_events_select identical", qual("attendance_events", "attendance_events_select") === afterEv);
check(
  "employees insert/update/delete policies unchanged through the round trip",
  psqlAdmin(
    `select string_agg(polname || ':' || md5(coalesce(pg_get_expr(polqual, polrelid), '') || coalesce(pg_get_expr(polwithcheck, polrelid), '')), ',' order by polname) from pg_policy where polrelid = 'public.employees'::regclass and polname <> 'employees_select';`
  ) === otherPolicies
);
roleMatrix("re-applied", EXPECT_109, EXPECT_110);

{
  const e = psqlFile(FILES.m115);
  check("teardown: 00115 re-applied", e === "", e);
}
console.log(failed ? "\nemployees-attendance-rls: FAILED" : "\nemployees-attendance-rls: all checks passed");
process.exit(failed);
