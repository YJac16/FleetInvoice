#!/usr/bin/env node
/**
 * 00113/00114 — maintenance_intervals needs the maintenance plan entitlement
 * (not only the role), and its trigger function has an empty search_path.
 * Throwaway local Postgres (workops_audit) only.
 * Run: npm run test:maintenance-intervals
 */
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const PG_DB = process.env.WORKOPS_AUDIT_PG_DATABASE ?? "workops_audit";
let failures = 0;
function check(name, pass, detail = "") {
  console.log(pass ? `PASS ${name}` : `FAIL ${name} ${detail}`);
  if (!pass) failures += 1;
}
if (!process.env.WORKOPS_SKIP_BOOTSTRAP) {
  const b = spawnSync("bash", [join(root, "scripts/local-db/bootstrap-native.sh")], { encoding: "utf8" });
  if (b.status !== 0) {
    console.error("FAIL bootstrap-native.sh", b.stderr || b.stdout);
    process.exit(1);
  }
}
function psql(body) {
  const r = spawnSync("sudo", ["-u", "postgres", "psql", "-q", "-d", PG_DB, "-v", "ON_ERROR_STOP=1", "-tA", "-c", body], { encoding: "utf8" });
  return { ok: r.status === 0, out: (r.stdout ?? "").trim().split("\n").filter(Boolean).at(-1) ?? "", err: `${r.stderr ?? ""}${r.stdout ?? ""}` };
}
const admin = (b) => {
  const r = psql(b);
  if (!r.ok) throw new Error(r.err);
  return r.out;
};
const asUser = (uid, b) => psql(`BEGIN; SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub = '${uid}'; ${b} COMMIT;`);

const ORG = "a0000000-0000-4000-8000-000000000001";
const ADMIN = admin(`select user_id from public.organisation_members where organisation_id='${ORG}' and role='organisation_admin' and status='active' limit 1`);
// Always seed our own admin of ANOTHER org, so the member-gate check can never be skipped.
const OUT_ORG = "e8300000-0000-4000-8000-0000000009a1";
const OUTSIDER = "e8300000-0000-4000-8000-0000000009a2";
admin(`
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000000000', '${OUTSIDER}', 'authenticated', 'authenticated', 'outsider@rls116.example.com', crypt('x', gen_salt('bf')), now(), now(), now(), '{}', '{}')
on conflict (id) do nothing;
insert into public.organisations (id, name, slug, status) values ('${OUT_ORG}', 'Rls116 Other Org', 'rls116-other', 'active') on conflict (id) do nothing;
insert into public.organisation_members (organisation_id, user_id, role, status) values ('${OUT_ORG}', '${OUTSIDER}', 'organisation_admin', 'active') on conflict do nothing;
`);
const PLAN = "e8300000-0000-4000-8000-000000000902";
const CAT = "e8300000-0000-4000-8000-0000000009c1";
const CAT2 = "e8300000-0000-4000-8000-0000000009c2";

// Remember the org's own subscription so the finally block can put it back.
const original = admin(`select coalesce((select row_to_json(s)::text from public.subscriptions s where organisation_id='${ORG}'), '')`);
const originalSub = original ? JSON.parse(original) : null;

try {
  check("function search_path is empty (00114)",
    admin(`select (select string_agg(c, ',') from unnest(proconfig) c where c like 'search_path=%') from pg_proc where proname='guard_maintenance_interval_same_org'`).replace(/"/g, "") === "search_path=");

  admin(`insert into public.plans (id, code, name) values ('${PLAN}', 'mi-ent', 'Intervals entitlement plan') on conflict (id) do nothing;
         insert into public.module_entitlements (plan_id, module_key) values ('${PLAN}', 'core') on conflict do nothing;
         insert into public.subscriptions (organisation_id, plan_id, status) values ('${ORG}', '${PLAN}', 'active')
         on conflict (organisation_id) do update set plan_id = excluded.plan_id, status = excluded.status;
         insert into public.maintenance_categories (id, organisation_id, name) values
           ('${CAT}', '${ORG}', 'Intervals test'), ('${CAT2}', '${ORG}', 'Intervals test two') on conflict (id) do nothing;
         insert into public.module_entitlements (plan_id, module_key) values ('${PLAN}', 'maintenance') on conflict do nothing;
         delete from public.maintenance_intervals where organisation_id='${ORG}';`);

  const ins = asUser(ADMIN, `insert into public.maintenance_intervals (organisation_id, category_id, interval_km) values ('${ORG}', '${CAT}', 10000);`);
  check("entitled org admin can insert", ins.ok, ins.err);
  check("entitled org admin can read", asUser(ADMIN, `select count(*) from public.maintenance_intervals;`).out === "1");

  // 00116: the helper answers only for members of the org.
  check("maintenance_org_entitled: member of an entitled org -> true",
    asUser(ADMIN, `select public.maintenance_org_entitled('${ORG}');`).out === "t");
  check("maintenance_org_entitled: non-member cannot probe another org (00116) -> false",
    asUser(OUTSIDER, `select public.maintenance_org_entitled('${ORG}');`).out === "f");

  admin(`delete from public.module_entitlements where plan_id='${PLAN}' and module_key='maintenance'`);
  check("not entitled: read returns nothing", asUser(ADMIN, `select count(*) from public.maintenance_intervals;`).out === "0");
  asUser(ADMIN, `update public.maintenance_intervals set interval_km = 5 where organisation_id='${ORG}';`);
  check("not entitled: update affects no rows", admin(`select interval_km::text from public.maintenance_intervals where organisation_id='${ORG}'`) === "10000");
  // A different category, so a unique-key clash can never be the reason for the denial.
  const ins2 = asUser(ADMIN, `insert into public.maintenance_intervals (organisation_id, category_id, interval_months) values ('${ORG}', '${CAT2}', 6);`);
  check("not entitled: insert denied by RLS", !ins2.ok && /row-level security/.test(ins2.err ?? ins2.out) && !/duplicate key/.test(ins2.err ?? ins2.out), ins2.err ?? ins2.out);
} finally {
  admin(`delete from public.maintenance_intervals where organisation_id='${ORG}';
         delete from public.maintenance_categories where id in ('${CAT}', '${CAT2}');
         delete from public.subscriptions where organisation_id='${ORG}';
         delete from public.module_entitlements where plan_id='${PLAN}';
         delete from public.plans where id='${PLAN}';
         delete from public.organisation_members where organisation_id='${OUT_ORG}';
         delete from public.organisations where id='${OUT_ORG}';
         delete from auth.users where id='${OUTSIDER}';`);
  if (originalSub) {
    admin(`insert into public.subscriptions select * from json_populate_record(null::public.subscriptions, '${JSON.stringify(originalSub).replace(/'/g, "''")}'::json)`);
  }
}
process.exit(failures ? 1 : 0);
