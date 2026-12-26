#!/usr/bin/env node
/**
 * GoOps v2 step 7.4: 00112 ingest_gps_points(org, points, p_detect_geofences).
 *  - false (what the app passes while geofences are hidden): GPS points and
 *    the last position are stored; no geofence_events, no outbox row
 *  - true / the old 2-arg call: geofence enter/exit events + alert as 00021
 *  - one function only (no overload); anon cannot execute
 *  - rollback restores the 2-arg 00021 function; re-apply is idempotent
 * Fake data only. Local throwaway Postgres only (scripts/local-db).
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (p) => readFileSync(join(root, p), "utf8");

let failed = 0;
function check(name, pass, detail = "") {
  console.log(pass ? `PASS ${name}` : `FAIL ${name} ${detail}`);
  if (!pass) failed = 1;
}
const DB = process.env.WORKOPS_AUDIT_PG_DATABASE ?? "workops_audit";
function psqlAdmin(body) {
  const res = spawnSync("sudo", ["-u", "postgres", "psql", "-q", "-d", DB, "-v", "ON_ERROR_STOP=1", "-tA", "-c", body], {
    encoding: "utf8",
  });
  if (res.status !== 0) throw new Error(res.stderr || res.stdout || "psqlAdmin failed");
  return (res.stdout ?? "").trim().split("\n").filter(Boolean).at(-1) ?? "";
}
function psqlFile(rel) {
  const res = spawnSync("sudo", ["-u", "postgres", "psql", "-q", "-d", DB, "-v", "ON_ERROR_STOP=1", "-f", "-"], {
    encoding: "utf8",
    input: read(rel),
  });
  return res.status === 0 ? "" : res.stderr || "failed";
}
function psqlAs(userId, body) {
  const res = spawnSync(
    "psql",
    ["-q", "-h", "127.0.0.1", "-U", process.env.WORKOPS_AUDIT_PG_USER ?? "audit_rls", "-d", DB, "-v", "ON_ERROR_STOP=1", "-tA", "-c",
      `BEGIN; SET LOCAL ROLE authenticated; SET LOCAL request.jwt.claim.sub = '${userId}'; ${body} COMMIT;`],
    { env: { ...process.env, PGPASSWORD: process.env.WORKOPS_AUDIT_PG_PASSWORD ?? "audit_rls_test" }, encoding: "utf8" }
  );
  return { ok: res.status === 0, out: (res.stdout ?? "").trim(), text: `${res.stderr ?? ""}` };
}

if (!process.env.WORKOPS_SKIP_BOOTSTRAP) {
  const b = spawnSync("bash", [join(root, "scripts/local-db/bootstrap-native.sh")], {
    encoding: "utf8",
    env: { ...process.env, WORKOPS_AUDIT_PG_PORT: "5432" },
  });
  if (b.status !== 0) {
    console.error("FAIL integration — bootstrap-native.sh failed");
    console.error(b.stderr || b.stdout);
    process.exit(1);
  }
}

const id = (n) => `d1120000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(1);
const driverLogin = id(11);
const DRV = id(201);
const FENCE = id(301);

psqlAdmin(`grant usage on schema auth to authenticated, anon;`);
psqlAdmin(`
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
values ('00000000-0000-0000-0000-000000000000', '${driverLogin}', 'authenticated', 'authenticated', 'driver@gps112.example.com', crypt('x', gen_salt('bf')), now(), now(), now(), '{}', '{}')
on conflict (id) do nothing;
insert into public.organisations (id, name, slug, status) values ('${ORG}', 'Gps112 Test Org', 'gps112-org', 'active') on conflict (id) do nothing;
insert into public.organisation_members (organisation_id, user_id, role, status) values ('${ORG}', '${driverLogin}', 'driver', 'active') on conflict do nothing;
insert into public.drivers (id, organisation_id, profile_id, full_name, email, status)
values ('${DRV}', '${ORG}', '${driverLogin}', 'Test Gps Driver', 'driver@gps112.example.com', 'active') on conflict (id) do nothing;
insert into public.geofences (id, organisation_id, name, center_lat, center_lng, radius_m)
values ('${FENCE}', '${ORG}', 'Example Depot', -26.0, 28.0, 200) on conflict (id) do nothing;
`);

const INSIDE = `{"lat": -26.0, "lng": 28.0}`;
const OUTSIDE = `{"lat": -26.1, "lng": 28.1}`;
const counts = () =>
  psqlAdmin(
    `select (select count(*) from public.gps_points where driver_id = '${DRV}') || '/' ||
            (select count(*) from public.geofence_events where driver_id = '${DRV}') || '/' ||
            (select count(*) from public.notification_outbox where organisation_id = '${ORG}' and template_key = 'geofence.transition');`
  );
const ingest = (pts, detect) =>
  psqlAs(
    driverLogin,
    detect === undefined
      ? `select public.ingest_gps_points('${ORG}'::uuid, '[${pts.join(",")}]'::jsonb);`
      : `select public.ingest_gps_points(p_organisation_id => '${ORG}'::uuid, p_points => '[${pts.join(",")}]'::jsonb, p_detect_geofences => ${detect});`
  );

check(
  "one ingest_gps_points function (no overload)",
  psqlAdmin(`select count(*) from pg_proc where proname = 'ingest_gps_points' and pronamespace = 'public'::regnamespace;`) === "1"
);
check(
  "anon cannot execute",
  psqlAdmin(`select has_function_privilege('anon', 'public.ingest_gps_points(uuid,jsonb,boolean)', 'execute');`) === "f"
);

let r = ingest([OUTSIDE, INSIDE, OUTSIDE, INSIDE], false);
check("false: 4 points stored", r.ok && r.out === "4", r.text);
check("false: no geofence event, no outbox row", counts() === "4/0/0", counts());
check(
  "false: last position updated",
  psqlAdmin(`select latitude from public.gps_last_positions where driver_id = '${DRV}';`) === "-26"
);

r = ingest([OUTSIDE], true);
check("true: crossing creates the exit event + alert", r.ok && counts() === "5/1/1", `${r.text} ${counts()}`);

r = ingest([INSIDE], undefined);
check("2-arg call still works (default = old behaviour)", r.ok && counts() === "6/2/2", `${r.text} ${counts()}`);

let err = psqlFile("supabase/rollback-00112.sql");
check("rollback applies", err === "", err);
check(
  "rollback: 2-arg 00021 function back, 3-arg gone",
  psqlAdmin(`select string_agg(pg_get_function_identity_arguments(oid), ';') from pg_proc where proname = 'ingest_gps_points';`) ===
    "p_organisation_id uuid, p_points jsonb"
);
r = ingest([OUTSIDE], undefined);
check("rolled back: 2-arg ingest + geofence as 00021", r.ok && counts() === "7/3/3", `${r.text} ${counts()}`);

err = psqlFile("supabase/migrations/00112_gps_ingest_geofence_switch.sql") || psqlFile("supabase/migrations/00112_gps_ingest_geofence_switch.sql");
check("re-apply twice succeeds", err === "", err);
r = ingest([INSIDE], false);
check("re-applied: false still skips geofences", r.ok && counts() === "8/3/3", `${r.text} ${counts()}`);

console.log(failed ? "\ngps-ingest-00112: FAILED" : "\ngps-ingest-00112: all checks passed");
process.exit(failed);
