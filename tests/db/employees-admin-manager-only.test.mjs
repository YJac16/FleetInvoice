#!/usr/bin/env node
/**
 * 00115: passenger (employees) rows are admin + manager only (+ platform
 * owner). Dispatcher and supervisor cannot select, insert, update or delete
 * them through the API; they get names only through
 * staff_passenger_directory / staff_passenger_count. Drivers gain nothing.
 * Fake data. Local throwaway Postgres only (scripts/local-db).
 * Run: npm run test:employees-admin-manager
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel) => readFileSync(join(root, rel), "utf8");
const PG = {
  database: process.env.WORKOPS_AUDIT_PG_DATABASE ?? "workops_audit",
  auditUser: process.env.WORKOPS_AUDIT_PG_USER ?? "audit_rls",
  auditPassword: process.env.WORKOPS_AUDIT_PG_PASSWORD ?? "audit_rls_test",
};
let failed = 0;
function check(name, pass, detail = "") {
  console.log(pass ? `PASS ${name}` : `FAIL ${name} ${detail}`);
  if (!pass) failed = 1;
}
if (!process.env.WORKOPS_SKIP_BOOTSTRAP) {
  const b = spawnSync("bash", [join(root, "scripts/local-db/bootstrap-native.sh")], {
    encoding: "utf8",
    env: { ...process.env, WORKOPS_AUDIT_PG_PORT: "5432" },
  });
  if (b.status !== 0) {
    console.error("FAIL bootstrap-native.sh", b.stderr || b.stdout);
    process.exit(1);
  }
}
function admin(body) {
  const r = spawnSync("sudo", ["-u", "postgres", "psql", "-q", "-d", PG.database, "-v", "ON_ERROR_STOP=1", "-tA", "-c", body], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
  return (r.stdout ?? "").trim().split("\n").filter(Boolean).at(-1) ?? "";
}
function asUser(uid, body) {
  const r = spawnSync(
    "psql",
    ["-q", "-h", "127.0.0.1", "-U", PG.auditUser, "-d", PG.database, "-v", "ON_ERROR_STOP=1", "-tA", "-c",
      `BEGIN; SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub = '${uid}'; ${body} COMMIT;`],
    { env: { ...process.env, PGPASSWORD: PG.auditPassword }, encoding: "utf8" }
  );
  if (r.status !== 0) return { ok: false, out: `ERROR ${r.stderr}` };
  return { ok: true, out: (r.stdout ?? "").trim().split("\n").filter(Boolean).filter((l) => !/^(BEGIN|SET|COMMIT)$/.test(l)).at(-1) ?? "" };
}
function file(rel) {
  const r = spawnSync("sudo", ["-u", "postgres", "psql", "-q", "-d", PG.database, "-v", "ON_ERROR_STOP=1", "-f", "-"], { encoding: "utf8", input: read(rel) });
  return r.status === 0 ? "" : r.stderr || r.stdout;
}

const id = (n) => `d1150000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(1);
const ORG2 = id(2);
const U = { admin: id(11), manager: id(12), dispatcher: id(13), supervisor: id(14), driver: id(15), outsider: id(19) };
const E1 = id(401); // passenger on the driver's trip
const E2 = id(402); // not on any trip of the driver
const T1 = id(501);
const DRV = id(201);
const CO = id(301);

admin(`grant usage on schema auth to authenticated, anon;`);
admin(`
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
select '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email, crypt('x', gen_salt('bf')), now(), now(), now(), '{}', '{}'
from (values
${Object.entries(U).map(([k, v]) => `  ('${v}'::uuid, '${k}@rls115.example.com')`).join(",\n")}
) as u(id, email) on conflict (id) do nothing;
insert into public.organisations (id, name, slug, status) values
  ('${ORG}', 'Rls115 Org', 'rls115-org', 'active'), ('${ORG2}', 'Rls115 Other', 'rls115-other', 'active')
on conflict (id) do nothing;
insert into public.organisation_members (organisation_id, user_id, role, status) values
  ('${ORG}', '${U.admin}', 'organisation_admin', 'active'),
  ('${ORG}', '${U.manager}', 'manager', 'active'),
  ('${ORG}', '${U.dispatcher}', 'dispatcher', 'active'),
  ('${ORG}', '${U.supervisor}', 'supervisor', 'active'),
  ('${ORG}', '${U.driver}', 'driver', 'active'),
  ('${ORG2}', '${U.outsider}', 'organisation_admin', 'active')
on conflict do nothing;
insert into public.companies (id, organisation_id, name, status) values ('${CO}', '${ORG}', 'Example Client', 'active') on conflict (id) do nothing;
insert into public.drivers (id, organisation_id, profile_id, full_name, status) values ('${DRV}', '${ORG}', '${U.driver}', 'Rls115 Driver', 'active') on conflict (id) do nothing;
insert into public.employees (id, organisation_id, full_name, phone, home_address) values
  ('${E1}', '${ORG}', 'Test Passenger One', '000 000 0001', '1 Example Street'),
  ('${E2}', '${ORG}', 'Test Passenger Two', '000 000 0002', '2 Example Street')
on conflict (id) do nothing;
insert into public.trips (id, organisation_id, company_id, planned_start, is_staff_transport, area_text) values ('${T1}', '${ORG}', '${CO}', '2026-11-02 07:00+02', true, 'Example Area') on conflict (id) do nothing;
insert into public.trip_assignments (organisation_id, trip_id, driver_id)
select '${ORG}', '${T1}', '${DRV}' where not exists (select 1 from public.trip_assignments where trip_id = '${T1}' and driver_id = '${DRV}');
insert into public.trip_passengers (organisation_id, trip_id, employee_id)
select '${ORG}', '${T1}', '${E1}' where not exists (select 1 from public.trip_passengers where trip_id = '${T1}' and employee_id = '${E1}');
`);

const names = { [E1]: "E1", [E2]: "E2" };
const see = (u) => {
  const r = asUser(u, `select coalesce(string_agg(id::text, ',' order by id), '') from public.employees where id in ('${E1}','${E2}');`);
  return r.ok ? r.out.split(",").filter(Boolean).map((x) => names[x] ?? x).join(",") : r.out;
};

// ---- SELECT matrix ----
const SELECT = { admin: "E1,E2", manager: "E1,E2", dispatcher: "", supervisor: "", driver: "E1", outsider: "" };
for (const [role, exp] of Object.entries(SELECT)) {
  check(`select: ${role} sees [${exp}]`, see(U[role]) === exp, `got [${see(U[role])}]`);
}

// ---- INSERT / UPDATE / DELETE ----
const newE = (n) => id(900 + n);
let n = 0;
for (const role of ["admin", "manager"]) {
  n += 1;
  const ins = asUser(U[role], `insert into public.employees (id, organisation_id, full_name) values ('${newE(n)}', '${ORG}', 'Created by ${role}');`);
  check(`insert: ${role} can create a passenger`, ins.ok, ins.out);
  const upd = asUser(U[role], `with u as (update public.employees set phone = '111' where id = '${E2}' returning 1) select count(*) from u;`);
  check(`update: ${role} can edit a passenger`, upd.ok && upd.out === "1", upd.out);
  const del = asUser(U[role], `with d as (delete from public.employees where id = '${newE(n)}' returning 1) select count(*) from d;`);
  check(`delete: ${role} can delete a passenger`, del.ok && del.out === "1", del.out);
}
for (const role of ["dispatcher", "supervisor", "driver"]) {
  n += 1;
  const ins = asUser(U[role], `insert into public.employees (id, organisation_id, full_name) values ('${newE(n)}', '${ORG}', 'Should not exist');`);
  check(`insert: ${role} denied by RLS`, !ins.ok && /row-level security/.test(ins.out), ins.out);
  const upd = asUser(U[role], `with u as (update public.employees set phone = 'hacked' where id in ('${E1}','${E2}') returning 1) select count(*) from u;`);
  check(`update: ${role} changes 0 rows`, upd.ok && upd.out === "0", upd.out);
  const del = asUser(U[role], `with d as (delete from public.employees where id in ('${E1}','${E2}') returning 1) select count(*) from d;`);
  check(`delete: ${role} removes 0 rows`, del.ok && del.out === "0", del.out);
}
check("fixtures intact after the denied writes", admin(`select count(*) from public.employees where id in ('${E1}','${E2}') and phone <> 'hacked'`) === "2");

// ---- Narrow staff directory ----
const dir = (u) => asUser(u, `select count(*) from public.staff_passenger_directory('${ORG}');`).out;
const DIR = { admin: "2", manager: "2", dispatcher: "2", supervisor: "2", driver: "0", outsider: "0" };
for (const [role, exp] of Object.entries(DIR)) {
  check(`directory: ${role} gets ${exp} names`, dir(U[role]) === exp, dir(U[role]));
}
check("directory output columns are exactly id, full_name, company_id, company_name",
  admin(`select array_to_string(proargnames[(array_length(proargnames,1) - 3):], ',') from pg_proc where proname = 'staff_passenger_directory'`) === "id,full_name,company_id,company_name");
check("count: dispatcher and admin see 2, driver 0",
  asUser(U.dispatcher, `select public.staff_passenger_count('${ORG}');`).out === "2" &&
    asUser(U.admin, `select public.staff_passenger_count('${ORG}');`).out === "2" &&
    asUser(U.driver, `select public.staff_passenger_count('${ORG}');`).out === "0");
check("directory refuses anon", /permission denied/.test(spawnSync("sudo", ["-u", "postgres", "psql", "-d", PG.database, "-tA", "-c", `set role anon; select * from public.staff_passenger_directory('${ORG}');`], { encoding: "utf8" }).stderr));

// ---- Trip manifest rows stay readable; employee embed is null for dispatcher ----
const emb = (u) => asUser(u, `select count(tp.id) || '/' || count(e.id) from public.trip_passengers tp left join public.employees e on e.id = tp.employee_id where tp.trip_id = '${T1}';`).out;
check("dispatcher: trip manifest rows visible, employee embed hidden (1/0)", emb(U.dispatcher) === "1/0", emb(U.dispatcher));
check("admin: manifest and employee embed (1/1)", emb(U.admin) === "1/1", emb(U.admin));
check("driver assigned to the trip: manifest and employee embed (1/1)", emb(U.driver) === "1/1", emb(U.driver));

// ---- Rollback round trip ----
let err = file("supabase/rollback-00115.sql");
check("rollback-00115 applies", err === "", err);
check("rolled back: dispatcher sees [E1,E2] again", see(U.dispatcher) === "E1,E2", see(U.dispatcher));
err = file("supabase/migrations/00115_employees_admin_manager_only.sql") || file("supabase/migrations/00115_employees_admin_manager_only.sql");
check("00115 re-applies (twice)", err === "", err);
check("re-applied: dispatcher sees nothing", see(U.dispatcher) === "", see(U.dispatcher));

process.exit(failed);
