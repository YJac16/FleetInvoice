#!/usr/bin/env node
/**
 * GoOps v2 fuel (00107 + 00108): the slip amount the admin enters IS the record.
 *  - a slip photo is optional at the DB (no photo saves, needs_price, checklist
 *    reason no_slip_photo); a given path must be in the private fuel-slips bucket, under
 *    <org>/<own uid>/...; drivers read only their own slips, admins read all
 *  - a non-finance caller passing a price gets an error; a finance caller's
 *    price is ignored and written to the audit trail
 *  - drivers never get money (RPC return, list RPC, REST columns, audit table)
 *  - unpriced = no slip amount; the period invoice SKIPS unpriced fill-ups
 *    (no R0 line) and is still created; count_unpriced_fuel_fillups gives the
 *    warning count (GO.md 10.9.1); the weekly fuel invoice skips them too and
 *    creates nothing when no fill-up has an amount
 *  - generate_weekly_fuel_invoice is not executable by authenticated (10.9.2)
 *  - admin review: total-only derives price per litre; price-only derives the
 *    total; totals match to the cent; audit once per event
 *  - invoiced fill-ups are locked; re-run creates no duplicate invoice
 *  - legacy priced rows (pre-release money) bill unchanged
 * Fake data only. Local throwaway Postgres only (scripts/local-db).
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (p) => readFileSync(join(root, p), "utf8");
const m107 = read("supabase/migrations/00107_fuel_slips.sql");
const m108 = read("supabase/migrations/00108_period_invoice_fuel_skip_unpriced.sql");
const rb107 = read("supabase/rollback-00107.sql");
const rb108 = read("supabase/rollback-00108.sql");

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
  return (res.stdout ?? "").trim().split("\n").filter(Boolean).at(-1) ?? "";
}

// Superuser acting as a user (bypasses EXECUTE grants; auth.uid() = userId).
function psqlSuperAs(userId, body) {
  const res = spawnSync(
    "sudo",
    ["-u", "postgres", "psql", "-q", "-d", PG.database, "-v", "ON_ERROR_STOP=1", "-tA", "-c",
      `begin; set local request.jwt.claim.sub = '${userId}'; ${body} commit;`],
    { encoding: "utf8" }
  );
  return {
    ok: res.status === 0,
    out: (res.stdout ?? "").trim().split("\n").filter(Boolean).at(-1) ?? "",
    text: `${res.stderr ?? ""}${res.stdout ?? ""}`,
  };
}

function psqlAs(userId, body) {
  const sqlBody = `
BEGIN;
SET LOCAL ROLE authenticated;
SET LOCAL request.jwt.claim.sub = '${userId}';
${body}
COMMIT;
`;
  const res = spawnSync(
    "psql",
    ["-q", "-h", "127.0.0.1", "-U", PG.auditUser, "-d", PG.database, "-v", "ON_ERROR_STOP=1", "-tA", "-c", sqlBody],
    { env: { ...process.env, PGPASSWORD: PG.auditPassword }, encoding: "utf8" }
  );
  return {
    ok: res.status === 0,
    out: (res.stdout ?? "").trim().split("\n").filter(Boolean).at(-1) ?? "",
    text: `${res.stderr ?? ""}${res.stdout ?? ""}`,
  };
}

// ---------------------------------------------------------------------------
// Static checks
// ---------------------------------------------------------------------------
const code = (t) => t.replace(/--[^\n]*/g, "");
for (const [name, t] of [
  ["00107", m107],
  ["00108", m108],
  ["rollback-00107", rb107],
  ["rollback-00108", rb108],
]) {
  check(`${name} wrapped in begin/commit`, /^\s*begin;/.test(code(t)) && /commit;\s*$/.test(code(t)));
}
check("00107 header: not applied to any remote database", /Not applied to any remote database/.test(m107));
check("00108 header: not applied to any remote database", /Not applied to any remote database/.test(m108));
check("00107 has no fuel rate table", !/fuel_prices|resolve_fuel_unit_price|backfill_unpriced/.test(code(m107)));
check("00107 bucket is private", /'fuel-slips'[\s\S]{0,200}false/.test(code(m107)));
check(
  "every definer fn pins search_path",
  (code(m107).match(/security definer/g) ?? []).length ===
    (code(m107).match(/security definer\s+set search_path = (pg_catalog, )?public/g) ?? []).length
);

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

const id = (n) => `d1070000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = id(1);
const ORG2 = id(2);
const admin = id(11);
const manager = id(12);
const dispatcher = id(13);
const driverLogin = id(14);
const driver2Login = id(15);
const outsider = id(16);
const driver = id(201);
const driver2 = id(202);
const company = id(301);
const vehicle = id(401);
const vehicle2 = id(402);
const vehicle3 = id(403); // no company (6 of 13 live vehicles have none)

const WEEK = "2026-11-02"; // Monday
const LEGACY_WEEK = "2026-10-26";

psqlAdmin(`grant usage on schema auth to authenticated, anon;`);
// Hosted Supabase grants authenticated INSERT on storage.objects (RLS decides);
// the local stub only grants SELECT.
psqlAdmin(`grant insert on storage.objects to authenticated; alter table storage.objects enable row level security;`);
psqlAdmin(`
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data)
select '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email, crypt('x', gen_salt('bf')), now(), now(), now(), '{}', '{}'
from (values
  ('${admin}'::uuid, 'admin@fuel107.example.com'),
  ('${manager}'::uuid, 'manager@fuel107.example.com'),
  ('${dispatcher}'::uuid, 'dispatcher@fuel107.example.com'),
  ('${driverLogin}'::uuid, 'driver@fuel107.example.com'),
  ('${driver2Login}'::uuid, 'driver2@fuel107.example.com'),
  ('${outsider}'::uuid, 'outsider@fuel107.example.com')
) as u(id, email)
on conflict (id) do nothing;
insert into public.organisations (id, name, slug, status) values
  ('${ORG}', 'Fuel107 Test Org', 'fuel107-org', 'active'),
  ('${ORG2}', 'Fuel107 Other Org', 'fuel107-other', 'active')
on conflict (id) do nothing;
insert into public.organisation_members (organisation_id, user_id, role, status) values
  ('${ORG}', '${admin}', 'organisation_admin', 'active'),
  ('${ORG}', '${manager}', 'manager', 'active'),
  ('${ORG}', '${dispatcher}', 'dispatcher', 'active'),
  ('${ORG}', '${driverLogin}', 'driver', 'active'),
  ('${ORG}', '${driver2Login}', 'driver', 'active'),
  ('${ORG2}', '${outsider}', 'organisation_admin', 'active')
on conflict do nothing;
insert into public.drivers (id, organisation_id, profile_id, full_name, status) values
  ('${driver}', '${ORG}', '${driverLogin}', 'Test Driver One', 'active'),
  ('${driver2}', '${ORG}', '${driver2Login}', 'Test Driver Two', 'active')
on conflict (id) do nothing;
insert into public.companies (id, organisation_id, name, status)
values ('${company}', '${ORG}', 'Example Fuel Client', 'active') on conflict (id) do nothing;
insert into public.vehicles (id, organisation_id, company_id, name, registration_number, status, vehicle_type) values
  ('${vehicle}', '${ORG}', '${company}', 'Test Van', 'TEST 107 GP', 'active', 'other'),
  ('${vehicle2}', '${ORG}', '${company}', 'Test Bus', 'TEST 108 GP', 'active', 'other'),
  ('${vehicle3}', '${ORG}', null, 'Test Van No Company', 'TEST 109 GP', 'active', 'other')
on conflict (id) do nothing;
`);

const slip = (uid, n, org = ORG) => `${org}/${uid}/slip-${n}.jpg`;
const putSlipAs = (uid, name) =>
  psqlAs(uid, `insert into storage.objects (bucket_id, name) values ('fuel-slips', '${name}') returning name;`);
const q = (v) => (v === null || v === undefined ? "null" : typeof v === "number" ? String(v) : `'${v}'`);
const logAs = (uid, { veh = vehicle, km, litres, at, slipPath = null, price = null, fuelType = "diesel_50ppm", drv = null }) =>
  psqlAs(
    uid,
    `select row_to_json(r)::text from public.log_fuel_fillup(
       '${ORG}'::uuid, '${veh}'::uuid, ${km}, ${litres}, null, ${drv ? `'${drv}'::uuid` : "null"},
       timestamptz '${at}', ${q(price)}, 'Test Station', null, ${q(fuelType)}, ${q(slipPath)}
     ) r;`
  );
const json = (r) => {
  try {
    return JSON.parse(r.out);
  } catch {
    return {};
  }
};

// ---------------------------------------------------------------------------
// Slip photo: optional; when given, own path in the private bucket
// ---------------------------------------------------------------------------
// Product 9 Dec: the DB accepts a fill-up with no photo (driver and admin);
// the photo becomes required in the driver form only, once upload ships.
const noSlip = logAs(driverLogin, { veh: vehicle3, km: 100, litres: 40, at: "2026-09-01 08:00:00+02" });
const noSlipRow = json(noSlip);
check("no slip photo: driver log succeeds", noSlip.ok && !!noSlipRow.id, noSlip.text);
check("no slip photo: company null (vehicle has none), slip path null", noSlipRow.company_id === null && noSlipRow.slip_photo_path === null, noSlip.out);
check(
  "no slip photo: needs_price, never an R0 price, not reviewed",
  psqlAdmin(`select price_status || '/' || coalesce(unit_price::text, 'null') || '/' || coalesce(total_amount::text, 'null') || '/' || coalesce(reviewed_at::text, 'null') from public.fuel_fillups where id = '${noSlipRow.id}';`) === "needs_price/null/null/null"
);
const noSlipAdmin = logAs(admin, { veh: vehicle3, km: 140, litres: 30, at: "2026-09-02 08:00:00+02", drv: driver });
check("no slip photo: admin log succeeds", noSlipAdmin.ok && !!json(noSlipAdmin).id, noSlipAdmin.text);
check(
  "no slip photo: both on the checklist with reason no_slip_photo",
  psqlAs(admin, `select count(*) from public.list_unpriced_fuel_fillups('${ORG}'::uuid, null, null) where fillup_id in ('${noSlipRow.id}', '${json(noSlipAdmin).id}') and reason = 'no_slip_photo';`).out === "2"
);
check(
  "no database constraint or trigger requires the slip photo",
  !/A fuel slip photo is required/.test(m107) &&
    psqlAdmin(`select is_nullable from information_schema.columns where table_name = 'fuel_fillups' and column_name = 'slip_photo_path';`) === "YES"
);

const missing = logAs(driverLogin, { km: 1000, litres: 40, at: `${WEEK} 08:00:00+02`, slipPath: slip(driverLogin, "missing") });
check("slip given: path not uploaded refused", !missing.ok && /upload it first/.test(missing.text), missing.text);

const up1 = putSlipAs(driverLogin, slip(driverLogin, 1));
check("driver uploads to own folder", up1.ok, up1.text);
const upOther = putSlipAs(driverLogin, slip(driver2Login, 9));
check("driver cannot upload into another user's folder", !upOther.ok, upOther.text);
const upOrg2 = putSlipAs(driverLogin, slip(driverLogin, 9, ORG2));
check("driver cannot upload into another org", !upOrg2.ok, upOrg2.text);
const upBad = putSlipAs(driverLogin, `${ORG}/${driverLogin}/x/y.jpg`);
check("bad path shape refused", !upBad.ok, upBad.text);
check("driver2 uploads own slip", putSlipAs(driver2Login, slip(driver2Login, 1)).ok);

const otherSlip = logAs(driverLogin, { km: 1000, litres: 40, at: `${WEEK} 08:00:00+02`, slipPath: slip(driver2Login, 1) });
check("cannot log with another user's slip", !otherSlip.ok && /upload it first/.test(otherSlip.text), otherSlip.text);

const seeCount = (uid) =>
  psqlAs(uid, `select count(*)::text from storage.objects where bucket_id = 'fuel-slips' and name like '${ORG}/%';`).out;
check("driver reads only own slips", seeCount(driverLogin) === "1", seeCount(driverLogin));
check("admin reads all org slips", seeCount(admin) === "2", seeCount(admin));
check("outsider admin reads none", seeCount(outsider) === "0", seeCount(outsider));
const delSlip = psqlAs(driverLogin, `delete from storage.objects where bucket_id = 'fuel-slips' returning name;`);
check("slips cannot be deleted by clients", !delSlip.ok || delSlip.out === "", delSlip.text);
check("slip still there after delete attempt", seeCount(driverLogin) === "1");
check("bucket is private", psqlAdmin(`select public::text from storage.buckets where id = 'fuel-slips'`) === "false");

// ---------------------------------------------------------------------------
// Logging: price rules, masking, audit
// ---------------------------------------------------------------------------
const drvPrice = logAs(driverLogin, { km: 1000, litres: 40, at: `${WEEK} 08:00:00+02`, slipPath: slip(driverLogin, 1), price: 25 });
check(
  "non-finance price -> error",
  !drvPrice.ok && /Only an admin or manager can record a fuel price/.test(drvPrice.text),
  drvPrice.text
);
check("dispatcher upload own slip", putSlipAs(dispatcher, slip(dispatcher, 1)).ok);
const dispPrice = logAs(dispatcher, { km: 1000, litres: 40, at: `${WEEK} 08:00:00+02`, slipPath: slip(dispatcher, 1), price: 25, drv: driver });
check("dispatcher price -> error", !dispPrice.ok && /Only an admin or manager/.test(dispPrice.text), dispPrice.text);

const fA = logAs(driverLogin, { km: 1000, litres: 40, at: `${WEEK} 08:00:00+02`, slipPath: slip(driverLogin, 1) });
check("driver logs with own slip", fA.ok, fA.text);
const A = json(fA);
check("driver gets no money back", A.unit_price === null && A.total_amount === null && A.currency === null, fA.out);
check("driver gets no slip money back", A.slip_total == null && A.slip_price_per_litre == null, fA.out);

check("admin uploads slip", putSlipAs(admin, slip(admin, 1)).ok);
const fB = logAs(admin, { veh: vehicle2, km: 500, litres: 33.33, at: `${WEEK} 10:00:00+02`, slipPath: slip(admin, 1), price: 99.99, drv: driver2 });
check("finance price accepted as arg", fB.ok, fB.text);
const B = json(fB);
check("finance price ignored (row unpriced)", B.unit_price === null && B.total_amount === null, fB.out);
const ignored = psqlAdmin(
  `select count(*)::text || ':' || coalesce(max(details->>'ignored_unit_price'), max(details::text)) from public.fuel_fillup_price_events where fuel_fillup_id = '${B.id}' and event = 'price_arg_ignored'`
);
check("ignored finance price is audited once", /^1:.*99\.99/.test(ignored), ignored);
check(
  "logged event once per fill-up",
  psqlAdmin(`select count(*)::text from public.fuel_fillup_price_events where fuel_fillup_id in ('${A.id}','${B.id}') and event = 'logged'`) === "2"
);
check(
  "price_status needs_price for both",
  psqlAdmin(`select string_agg(price_status, ',' order by filled_at) from public.fuel_fillups where id in ('${A.id}','${B.id}')`) ===
    "needs_price,needs_price"
);

// Driver REST / RPC money
const restMoney = psqlAs(driverLogin, `select unit_price from public.fuel_fillups limit 1;`);
check("driver REST: unit_price not selectable", !restMoney.ok && /permission denied/.test(restMoney.text), restMoney.text);
const restSlip = psqlAs(driverLogin, `select slip_total from public.fuel_fillups limit 1;`);
check("driver REST: slip_total not selectable", !restSlip.ok && /permission denied/.test(restSlip.text), restSlip.text);
const drvList = psqlAs(driverLogin, `select count(*)::text from public.list_fuel_fillup_amounts('${ORG}'::uuid);`);
check("driver list_fuel_fillup_amounts -> no rows", drvList.ok && drvList.out === "0", drvList.text);
const drvAudit = psqlAs(driverLogin, `select count(*)::text from public.fuel_fillup_price_events;`);
check("driver sees no audit rows", drvAudit.ok && drvAudit.out === "0", drvAudit.text);
const drvUpd = psqlAs(driverLogin, `update public.fuel_fillups set unit_price = 1 where id = '${A.id}';`);
check(
  "driver cannot write price",
  !drvUpd.ok || psqlAdmin(`select (unit_price is null)::text from public.fuel_fillups where id = '${A.id}'`) === "true",
  drvUpd.text
);
const adminUpd = psqlAs(admin, `update public.fuel_fillups set total_amount = 1 where id = '${A.id}';`);
check("admin cannot write money directly (review RPC only)", !adminUpd.ok, adminUpd.text);
const internal = psqlAs(admin, `select count(*) from public.fuel_unpriced_items('${ORG}'::uuid, null, null, null);`);
check("fuel_unpriced_items is not client callable", !internal.ok && /permission denied/.test(internal.text), internal.text);

// ---------------------------------------------------------------------------
// Checklist
// ---------------------------------------------------------------------------
const checklist = (uid) =>
  psqlAs(
    uid,
    `select coalesce(string_agg(vehicle_registration || ':' || reason || ':' || has_slip_photo::text, ',' order by slip_date, vehicle_registration), '')
     from public.list_unpriced_fuel_fillups('${ORG}'::uuid, '${company}'::uuid, date '${WEEK}');`
  );
const cl1 = checklist(admin);
check(
  "checklist: both awaiting slip amount",
  cl1.out === "TEST 107 GP:awaiting_slip_amount:true,TEST 108 GP:awaiting_slip_amount:true",
  cl1.text
);
check("checklist: manager sees it", checklist(manager).out === cl1.out);
check("checklist: driver gets nothing", checklist(driverLogin).out === "");
check("checklist: dispatcher gets nothing", checklist(dispatcher).out === "");
check("checklist carries no money", !/unit_price|total/.test(m107.slice(m107.indexOf("list_unpriced_fuel_fillups("), m107.indexOf("language plpgsql", m107.indexOf("list_unpriced_fuel_fillups(")))));

// ---------------------------------------------------------------------------
// Admin review
// ---------------------------------------------------------------------------
const review = (uid, fid, { litres = null, fuelType = null, date = null, ppl = null, total = null, note = null } = {}) =>
  psqlAs(
    uid,
    `select row_to_json(r)::text from public.admin_review_fuel_fillup('${ORG}'::uuid, '${fid}'::uuid, ${q(litres)}, ${q(fuelType)}, ${date ? `date '${date}'` : "null"}, ${q(ppl)}, ${q(total)}, ${q(note)}) r;`
  );

check("driver cannot review", !review(driverLogin, A.id, { total: 1000 }).ok);
check("dispatcher cannot review", !review(dispatcher, A.id, { total: 1000 }).ok);
check("outsider admin cannot review", !review(outsider, A.id, { total: 1000 }).ok);

// ---------------------------------------------------------------------------
// Weekly fuel invoice: service_role only; nothing when no amount; skips unpriced
// ---------------------------------------------------------------------------
const invCount = () =>
  psqlAdmin(`select count(*)::text from public.invoices where organisation_id = '${ORG}' and company_id = '${company}' and deleted_at is null`);
const weeklyAuth = psqlAs(admin, `select public.generate_weekly_fuel_invoice('${ORG}'::uuid, '${company}'::uuid, date '${WEEK}');`);
check("weekly: authenticated cannot execute", !weeklyAuth.ok && /permission denied/.test(weeklyAuth.text), weeklyAuth.text);
check(
  "weekly: service_role keeps EXECUTE",
  psqlAdmin(`select has_function_privilege('service_role', 'public.generate_weekly_fuel_invoice(uuid, uuid, date)', 'execute')::text`) === "true"
);
check("weekly: SQL comment on driver-invoice check", /existing-invoice check does not exclude driver invoices/.test(m107));
const weekly = () =>
  psqlSuperAs(admin, `select coalesce((public.generate_weekly_fuel_invoice('${ORG}'::uuid, '${company}'::uuid, date '${WEEK}')).id::text, 'none');`);
const before = invCount();
const w0 = weekly();
check("weekly: creates nothing when no fill-up has an amount", w0.ok && w0.out === "none" && invCount() === before, w0.text);

// Confirm without an amount: reviewed, still unpriced
const rConfirm = review(admin, A.id, { fuelType: "diesel_500ppm" });
check("review without amount: ok", rConfirm.ok, rConfirm.text);
check("review without amount: still unpriced", json(rConfirm).unit_price === null && json(rConfirm).total_amount === null, rConfirm.out);

const rA = review(admin, A.id, { total: 1000, note: "Slip total read from photo" });
check("total-only review ok", rA.ok, rA.text);
const RA = json(rA);
check("total-only: price per litre derived (1000 / 40 = 25.0000)", Number(RA.unit_price) === 25 && Number(RA.total_amount) === 1000, rA.out);
check("total-only: source slip, manual", RA.price_source === "slip" && RA.slip_read_source === "manual" && RA.reviewed_by === admin, rA.out);
check("total-only: slip_* recorded", Number(RA.slip_total) === 1000 && RA.slip_price_per_litre === null && Number(RA.slip_litres) === 40, rA.out);

const reLitres = review(admin, A.id, { litres: 41 });
check("litres correction on a priced row needs the amount", !reLitres.ok && /Enter the slip amount again/.test(reLitres.text), reLitres.text);

const events = psqlAdmin(
  `select string_agg(event, ',' order by created_at, event) from public.fuel_fillup_price_events where fuel_fillup_id = '${A.id}'`
);
// The first review changed the fuel type, so it is recorded as 'corrected'.
check("audit A: logged, corrected, priced (once each)", events === "logged,corrected,priced", events);
check(
  "audit note recorded once",
  psqlAdmin(`select count(*)::text from public.fuel_fillup_price_events where fuel_fillup_id = '${A.id}' and details::text like '%Slip total read from photo%'`) === "1"
);
const appendOnly = psqlAs(admin, `delete from public.fuel_fillup_price_events where fuel_fillup_id = '${A.id}';`);
check("audit is append-only for clients", !appendOnly.ok || appendOnly.out === "", appendOnly.text);
check("audit still intact", psqlAdmin(`select count(*)::text from public.fuel_fillup_price_events where fuel_fillup_id = '${A.id}'`) === "3");

const cl2 = checklist(admin);
check("checklist: only B awaiting slip amount after A priced", cl2.out === "TEST 108 GP:awaiting_slip_amount:true", cl2.text);

const w1 = weekly();
check("weekly: generates with the priced fill-up", w1.ok && /^[0-9a-f-]{36}$/.test(w1.out), w1.text);
const winv = w1.out;
check("weekly: unpriced B skipped (1 line, no R0)", psqlAdmin(`select count(*)::text || ':' || count(*) filter (where amount = 0)::text from public.invoice_lines where invoice_id = '${winv}'`) === "1:0");
check("weekly: total 1000.00", psqlAdmin(`select total::text from public.invoices where id = '${winv}'`) === "1000.00");
check(
  "weekly: line litres x price to the cent",
  psqlAdmin(`select round(quantity, 2)::text || 'x' || round(unit_price, 4)::text || '=' || amount::text from public.invoice_lines where invoice_id = '${winv}'`) ===
    "40.00x25.0000=1000.00"
);
check("weekly: still bills the company", psqlAdmin(`select company_id::text from public.invoices where id = '${winv}'`) === company);

const rB = review(manager, B.id, { ppl: 23.4567, date: "2026-11-03" });
check("price-only review by manager ok", rB.ok, rB.text);
const RB = json(rB);
check("price-only: total = round(33.33 * 23.4567, 2) = 781.81", Number(RB.total_amount) === 781.81 && Number(RB.unit_price) === 23.4567, rB.out);
check(
  "slip date correction keeps SAST time",
  psqlAdmin(`select to_char(filled_at at time zone 'Africa/Johannesburg', 'YYYY-MM-DD HH24:MI') from public.fuel_fillups where id = '${B.id}'`) ===
    "2026-11-03 10:00"
);
const w2 = weekly();
check("weekly: re-run returns the same invoice (no duplicate)", w2.ok && w2.out === winv, w2.text);
check("weekly: one invoice for the week", psqlAdmin(`select count(*)::text from public.invoices where company_id = '${company}' and period_start = date '${WEEK}' and status <> 'void'`) === "1");
check("weekly: re-run adds no line", psqlAdmin(`select count(*)::text from public.invoice_lines where invoice_id = '${winv}'`) === "1");

const locked = review(admin, A.id, { total: 1200 });
check("invoiced fill-up cannot be re-reviewed", !locked.ok && /on an invoice/.test(locked.text), locked.text);
check("invoiced amount unchanged", psqlAdmin(`select count(*)::text from public.fuel_fillups where id = '${A.id}' and total_amount = 1000`) === "1");
const lockUpd = psqlAs(admin, `update public.fuel_fillups set litres = 50 where id = '${A.id}';`);
check("invoiced litres locked against client update", !lockUpd.ok, lockUpd.text);

// ---------------------------------------------------------------------------
// Period invoice: warning count, skips unpriced, still created
// ---------------------------------------------------------------------------
check("driver uploads Dec slips", putSlipAs(driverLogin, slip(driverLogin, 2)).ok && putSlipAs(driverLogin, slip(driverLogin, 3)).ok);
const fC = logAs(driverLogin, { km: 2000, litres: 50, at: "2026-12-07 08:00:00+02", slipPath: slip(driverLogin, 2) });
const fD = logAs(driverLogin, { veh: vehicle2, km: 900, litres: 12.5, at: "2026-12-08 08:00:00+02", slipPath: slip(driverLogin, 3) });
check("Dec fill-ups logged", fC.ok && fD.ok, fC.text + fD.text);
const C = json(fC);
check("Dec C priced by both slip amounts", review(admin, C.id, { ppl: 21.99, total: 1099.5 }).ok);

const countAs = (uid) =>
  psqlAs(uid, `select public.count_unpriced_fuel_fillups('${ORG}'::uuid, '${company}'::uuid, date '2026-12-01', date '2026-12-31');`);
check("warning count = 1 (D has no slip amount)", countAs(admin).out === "1", countAs(admin).text);
check("warning count: manager allowed", countAs(manager).out === "1");
check("warning count: driver refused", !countAs(driverLogin).ok);
check("warning count: dispatcher refused", !countAs(dispatcher).ok);
check("warning count: outsider refused", !countAs(outsider).ok);

const period = () =>
  psqlAs(admin, `select (public.generate_period_invoice('${ORG}'::uuid, '${company}'::uuid, date '2026-12-01', date '2026-12-31')).id::text;`);
const p1 = period();
check("period: created despite an unpriced fill-up", p1.ok && /^[0-9a-f-]{36}$/.test(p1.out), p1.text);
const pinv = p1.out;
check(
  "period: only C billed, no R0 line",
  psqlAdmin(`select coalesce(string_agg(fuel_fillup_id::text || '=' || amount::text, ','), '') from public.invoice_lines where invoice_id = '${pinv}' and line_type = 'fuel'`) ===
    `${C.id}=1099.50`
);
check("period: no R0 lines at all", psqlAdmin(`select count(*)::text from public.invoice_lines where invoice_id = '${pinv}' and amount = 0`) === "0");
check("period: total = 1099.50", psqlAdmin(`select total::text from public.invoices where id = '${pinv}'`) === "1099.50");
check("period: unit price = slip price per litre", psqlAdmin(`select round(unit_price, 4)::text from public.invoice_lines where invoice_id = '${pinv}' and line_type = 'fuel'`) === "21.9900");
const p2 = period();
check("period: re-run returns the same invoice", p2.ok && p2.out === pinv, p2.text);
check("D stays on the checklist", /TEST 108 GP:awaiting_slip_amount/.test(psqlAs(admin, `select string_agg(vehicle_registration || ':' || reason, ',') from public.list_unpriced_fuel_fillups('${ORG}'::uuid, '${company}'::uuid, null);`).out));
check("no fuel_unpriced refusal function left", psqlAdmin(`select (to_regprocedure('public.raise_if_fuel_unpriced(uuid, uuid, timestamptz, timestamptz, text)') is null)::text`) === "true");

// ---------------------------------------------------------------------------
// Legacy priced rows bill unchanged
// ---------------------------------------------------------------------------
psqlAdmin(`
  insert into public.fuel_fillups (organisation_id, vehicle_id, driver_id, company_id, filled_at, odometer_km, litres, unit_price, total_amount, currency, price_source)
  values ('${ORG}', '${vehicle}', '${driver}', '${company}', timestamptz '${LEGACY_WEEK} 09:00:00+02', 900, 20, 21.5, 430, 'ZAR', 'legacy');
`);
const wl = psqlSuperAs(admin, `select (public.generate_weekly_fuel_invoice('${ORG}'::uuid, '${company}'::uuid, date '${LEGACY_WEEK}')).total::text;`);
check("legacy priced row (no slip) bills its stored amount", wl.ok && wl.out === "430.00", wl.text);

// ---------------------------------------------------------------------------
// Rollback round trip (00108 then 00107), then re-apply
// ---------------------------------------------------------------------------
const applyFile = (rel) => {
  const res = spawnSync("sudo", ["-u", "postgres", "psql", "-q", "-d", PG.database, "-v", "ON_ERROR_STOP=1", "-f", join(root, rel)], {
    encoding: "utf8",
  });
  return { ok: res.status === 0, text: `${res.stderr ?? ""}${res.stdout ?? ""}` };
};
// Rollback-00107 keeps the bucket when it holds objects; clear test fixtures first.
psqlAdmin(`set session_replication_role = replica; delete from public.fuel_fillup_price_events where organisation_id = '${ORG}'; delete from public.invoice_lines where organisation_id = '${ORG}'; delete from public.invoices where organisation_id = '${ORG}'; delete from public.fuel_fillups where organisation_id = '${ORG}'; set storage.allow_object_delete = 'true'; delete from storage.objects where bucket_id = 'fuel-slips' and name like '${ORG}/%';`);
const r108 = applyFile("supabase/rollback-00108.sql");
check("rollback-00108 applies", r108.ok, r108.text);
const r107 = applyFile("supabase/rollback-00107.sql");
check("rollback-00107 applies", r107.ok, r107.text);
check(
  "rollback removed 00107 objects",
  psqlAdmin(`select (to_regprocedure('public.admin_review_fuel_fillup(uuid, uuid, numeric, text, date, numeric, numeric, text)') is null and to_regclass('public.fuel_fillup_price_events') is null)::text`) === "true"
);
const a107 = applyFile("supabase/migrations/00107_fuel_slips.sql");
check("00107 re-applies", a107.ok, a107.text);
const a108 = applyFile("supabase/migrations/00108_period_invoice_fuel_skip_unpriced.sql");
check("00108 re-applies", a108.ok, a108.text);
const again = applyFile("supabase/migrations/00107_fuel_slips.sql");
check("00107 is idempotent (second apply)", again.ok, again.text);

process.exit(failed);
