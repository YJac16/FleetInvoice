#!/usr/bin/env bash
# =============================================================================
# Jacobs 3-owner merge: LOCAL THROWAWAY POSTGRES dry run.
# =============================================================================
# Builds a fresh local database named workops_audit (the only name the 00090 /
# J0x demo guards accept besides a goops-demo project), applies every file in
# supabase/migrations except 00125, then drives 00125 and J01-J07 (+ rollbacks)
# on the 00090 + J02 synthetic data and asserts the result. The database is
# dropped at the end (and on any exit).
#
# NEVER point this at a remote database: it refuses any PG* connection
# variable, connects over the local socket as postgres and drops the DB.
#   Usage:  bash supabase/deferred/jacobs/tests/dryrun-3-owner.sh
#   Needs:  a local PostgreSQL 16 server, and either root/sudo (default
#           "sudo -u postgres psql") or JACOBS_DRYRUN_PSQL="psql -U postgres".
# Exit 0 only when every check passes.
# =============================================================================
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../../../.." && pwd)"
J="$ROOT/supabase/deferred/jacobs"
DB=workops_audit

for v in PGHOST PGPORT PGUSER PGPASSWORD PGSERVICE PGDATABASE DATABASE_URL SUPABASE_DB_URL; do
  if [[ -n "${!v:-}" ]]; then
    echo "refusing to run with $v set: this dry run is local-socket only" >&2
    exit 2
  fi
done
# How to reach the local server. Default: run as the postgres OS user (root/sudo).
# Override both for a plain local login, e.g.
#   JACOBS_DRYRUN_AS="" JACOBS_DRYRUN_PSQL="psql -U postgres"
AS=${JACOBS_DRYRUN_AS-"sudo -u postgres"}
PSQL=${JACOBS_DRYRUN_PSQL:-"psql"}

PASS=0
FAIL=0
declare -a ROWS=()
ok()   { PASS=$((PASS + 1)); ROWS+=("PASS  $1"); }
bad()  { FAIL=$((FAIL + 1)); ROWS+=("FAIL  $1  -- $2"); }
eq()   { if [[ "$2" == "$3" ]]; then ok "$1"; else bad "$1" "expected [$2] got [$3]"; fi; }
has()  { if grep -qE -- "$2" <<<"$3"; then ok "$1"; else bad "$1" "no match for /$2/ in: $(tr '\n' ' ' <<<"$3" | cut -c1-300)"; fi; }
hasnt(){ if grep -qE -- "$2" <<<"$3"; then bad "$1" "unexpected /$2/"; else ok "$1"; fi; }

# q "sql": one value, -At
q() { $AS $PSQL -d "$DB" -X -At -v ON_ERROR_STOP=1 -c "$1" 2>&1; }
# run FILE [guc string]: psql -f, output kept; returns psql status
run() {
  local f="$1" opts="${2:-}"
  OUT=$(cd "$ROOT" && $AS env PGOPTIONS="-c app.jacobs_mode=demo $opts" $PSQL -d "$DB" -X -v ON_ERROR_STOP=1 -f "$f" 2>&1)
  RC=$?
}
# must "sql": test setup that has to succeed (failure is recorded, not ignored)
must() { local o; o=$(q "$1"); if grep -qE '^ERROR' <<<"$o"; then bad "test setup: ${1:0:70}" "$o"; fi; }
# runsql "sql" [guc string]
runsql() {
  OUT=$($AS env PGOPTIONS="-c app.jacobs_mode=demo ${2:-}" $PSQL -d "$DB" -X -v ON_ERROR_STOP=1 -c "$1" 2>&1)
  RC=$?
}

drop_db() {  $AS $PSQL -d postgres -X -q -c "select pg_terminate_backend(pid) from pg_stat_activity where datname='$DB' and pid<>pg_backend_pid()" >/dev/null 2>&1
  $AS $PSQL -d postgres -X -q -c "drop database if exists $DB" >/dev/null 2>&1
}
drop_clone() { $AS $PSQL -d postgres -X -q -c "drop database if exists workops_audit_live" >/dev/null 2>&1; }
cleanup() {
  drop_clone
  if [[ -n "${JACOBS_DRYRUN_KEEP:-}" ]]; then
    echo "JACOBS_DRYRUN_KEEP set: leaving database $DB in place (drop it by hand)" >&2
    return
  fi
  drop_db
}
trap cleanup EXIT

# ---------------------------------------------------------------------------
# 0. fresh database + every migration except 00125
# ---------------------------------------------------------------------------
if command -v pg_ctlcluster >/dev/null && ! pg_isready -q 2>/dev/null; then
  pg_ctlcluster 16 main start 2>/dev/null || true
  sleep 2
fi
drop_db
$AS $PSQL -d postgres -X -q -v ON_ERROR_STOP=1 -c "create database $DB owner postgres" || { echo "cannot create $DB" >&2; exit 2; }
$AS $PSQL -d "$DB" -X -q -v ON_ERROR_STOP=1 -f "$ROOT/scripts/local-db/auth-stub.sql" >/dev/null 2>&1 || { echo "auth stub failed" >&2; exit 2; }
$AS $PSQL -d "$DB" -X -q -v ON_ERROR_STOP=1 -f "$ROOT/scripts/local-db/storage-stub.sql" >/dev/null 2>&1 || { echo "storage stub failed" >&2; exit 2; }
$AS $PSQL -d postgres -X -q -c "alter database $DB set search_path to public, extensions, storage, auth" >/dev/null
n=0
for f in $(ls "$ROOT"/supabase/migrations/*.sql | sort); do
  base=$(basename "$f")
  [[ "$base" == 00125_* ]] && continue
  if ! $AS $PSQL -d "$DB" -X -q -v ON_ERROR_STOP=1 -f "$f" >/dev/null 2>&1; then
    echo "baseline migration $base failed" >&2
    exit 2
  fi
  n=$((n + 1))
done
ok "baseline: $n migrations applied (00125 held back)"

# demo source orgs (00090) + WNS rows (J02): J01 is not applied yet, 00125 not yet
run "$J/00090_demo_jacobs_source_orgs_seed.sql"; eq "00090 demo seed applies" 0 "$RC"
run "$J/J02_demo_wns_seed.sql"; eq "J02 demo WNS seed applies" 0 "$RC"
run "$J/J02_demo_wns_seed.sql"; has "J02 is idempotent (second run skips)" "already present; seed skipped" "$OUT"
eq "J02: two WNS companies" 2 "$(q "select count(*) from companies where code='DEMO-WNS'")"
eq "J02: Yaseen/Fadia WNS names" "Demo WNS|Demo WNS Global Services SA (Pty) Ltd" \
  "$(q "select string_agg(name, '|' order by name) from companies where code='DEMO-WNS'")"

# synthetic rows for the 00098-00121 org-scoped tables (banking comes from the 00090 seed trigger)
run "$J/tests/fixtures-3-owner.sql"; eq "fixtures: 00098-00121 org-scoped rows applied" 0 "$RC"
eq "fixtures: org_invoice_banking default rows exist for both source orgs (00118 trigger)" 2 \
  "$(q "select count(*) from org_invoice_banking where organisation_id in ('5eed0000-0000-4000-8000-000000000001','5eed0000-0000-4000-8000-000000000002') and owner_tag=''")"

O_Y=5eed0000-0000-4000-8000-000000000001
O_F=5eed0000-0000-4000-8000-000000000002
U_Y=5eed0000-0000-4000-8000-000000000101
U_CLERK=5eed0000-0000-4000-8000-000000000103

# ---------------------------------------------------------------------------
# 1. 00125 owner tag mansur
# ---------------------------------------------------------------------------
runsql "update drivers set owner_tag='mansur' where id='5eed0000-0000-4000-8000-000000002102'"
has "before 00125: mansur is rejected by drivers CHECK" "drivers_owner_tag_check" "$OUT"
GEN_BEFORE=$(q "select md5(string_agg(pg_get_functiondef(p.oid), '' order by p.proname)) from pg_proc p where p.proname in ('generate_period_invoice','generate_driver_weekly_invoice') and p.pronamespace='public'::regnamespace")
SAVE_D_BEFORE=$(q "select pg_get_functiondef('public.save_driver_capture(uuid,uuid,uuid,jsonb)'::regprocedure)")
SAVE_V_BEFORE=$(q "select pg_get_functiondef('public.save_vehicle_capture(uuid,uuid,uuid,jsonb)'::regprocedure)")

run "$ROOT/supabase/migrations/00125_owner_tag_mansur.sql"; eq "00125 applies" 0 "$RC"
run "$ROOT/supabase/migrations/00125_owner_tag_mansur.sql"; eq "00125 re-applies (idempotent)" 0 "$RC"
eq "00125: generate_period_invoice + generate_driver_weekly_invoice untouched" "$GEN_BEFORE" \
  "$(q "select md5(string_agg(pg_get_functiondef(p.oid), '' order by p.proname)) from pg_proc p where p.proname in ('generate_period_invoice','generate_driver_weekly_invoice') and p.pronamespace='public'::regnamespace")"
SAVE_D_AFTER=$(q "select pg_get_functiondef('public.save_driver_capture(uuid,uuid,uuid,jsonb)'::regprocedure)")
SAVE_V_AFTER=$(q "select pg_get_functiondef('public.save_vehicle_capture(uuid,uuid,uuid,jsonb)'::regprocedure)")
eq "00125: save_driver_capture differs only by 'mansur' in the owner check" "$SAVE_D_BEFORE" "${SAVE_D_AFTER//, \'mansur\'/}"
eq "00125: save_vehicle_capture differs only by 'mansur' in the owner check" "$SAVE_V_BEFORE" "${SAVE_V_AFTER//, \'mansur\'/}"
eq "00125: constraints allow yaseen/fadia/mansur" "3" \
  "$(q "select count(*) from pg_constraint where conname in ('drivers_owner_tag_check','vehicles_owner_tag_check','invoices_owner_tag_check') and pg_get_constraintdef(oid) like '%mansur%' and pg_get_constraintdef(oid) like '%fadia%'")"
eq "00125: save_* keep service_role-only EXECUTE" "{postgres=X/postgres,service_role=X/postgres}" \
  "$(q "select proacl from pg_proc where proname='save_driver_capture'")"
runsql "select save_driver_capture('$U_Y','$O_Y',null,'{\"full_name\":\"Mansur Capture Test\",\"owner_tag\":\"mansur\"}'::jsonb)"
eq "save_driver_capture accepts mansur" 0 "$RC"
runsql "select save_vehicle_capture('$U_Y','$O_Y',null,'{\"name\":\"Mansur Test Van\",\"registration_number\":\"CA-MANSUR-T1\",\"owner_tag\":\"mansur\"}'::jsonb)"
eq "save_vehicle_capture accepts mansur" 0 "$RC"
runsql "select save_driver_capture('$U_Y','$O_Y',null,'{\"full_name\":\"Bogus Owner\",\"owner_tag\":\"bogus\"}'::jsonb)"
has "save_driver_capture still rejects an unknown owner" "invalid_owner_tag" "$OUT"
runsql "update invoices set owner_tag='mansur' where id='5eed0000-0000-4000-8000-000000001701'"
eq "invoices accepts mansur" 0 "$RC"
runsql "update invoices set owner_tag='nope' where id='5eed0000-0000-4000-8000-000000001701'"
has "invoices still rejects unknown owner" "invoices_owner_tag_check" "$OUT"

# rollback guard
run "$ROOT/supabase/rollback-00125.sql"
has "rollback-00125 refuses while mansur rows exist" "still tagged mansur" "$OUT"
eq "rollback-00125 refusal changed nothing (mansur constraint still in place)" 1 \
  "$(q "select count(*) from pg_constraint where conname='drivers_owner_tag_check' and pg_get_constraintdef(oid) like '%mansur%'")"
q "update drivers set owner_tag=null where owner_tag='mansur'; update vehicles set owner_tag=null where owner_tag='mansur'; update invoices set owner_tag=null where id='5eed0000-0000-4000-8000-000000001701'" >/dev/null
run "$ROOT/supabase/rollback-00125.sql"; eq "rollback-00125 runs once mansur rows are cleared" 0 "$RC"
runsql "update drivers set owner_tag='mansur' where id='5eed0000-0000-4000-8000-000000002102'"
has "after rollback-00125 mansur is rejected again" "drivers_owner_tag_check" "$OUT"
eq "rollback-00125 restores the 00088 save_driver_capture body" "$SAVE_D_BEFORE" \
  "$(q "select pg_get_functiondef('public.save_driver_capture(uuid,uuid,uuid,jsonb)'::regprocedure)")"
run "$ROOT/supabase/migrations/00125_owner_tag_mansur.sql"; eq "00125 re-applied after rollback" 0 "$RC"

# ---------------------------------------------------------------------------
# 2. J01 copy machinery
# ---------------------------------------------------------------------------
eq "before J01: no copy functions" 0 "$(q "select count(*) from pg_proc where proname in ('copy_orgs_to_jacobs_org','org_copy_table','org_copy_dedupe','org_copy_remap')")"
run "$J/J01_copy_machinery_reinstall.sql"; eq "J01 applies" 0 "$RC"
run "$J/J01_copy_machinery_reinstall.sql"; eq "J01 re-applies (idempotent)" 0 "$RC"
eq "J01: 5 functions (incl. org_copy_dedupe_plain) + org_copy_map" "5|true" \
  "$(q "select (select count(*) from pg_proc where proname in ('copy_orgs_to_jacobs_org','org_copy_table','org_copy_dedupe','org_copy_dedupe_plain','org_copy_remap'))||'|'||(to_regclass('public.org_copy_map') is not null)")"
eq "J01 did not touch generate_driver_weekly_invoice / generate_period_invoice" "$GEN_BEFORE" \
  "$(q "select md5(string_agg(pg_get_functiondef(p.oid), '' order by p.proname)) from pg_proc p where p.proname in ('generate_period_invoice','generate_driver_weekly_invoice') and p.pronamespace='public'::regnamespace")"
eq "J01 file = 00091 lines 50-580 verbatim + only the fenced J01-EXT blocks" "" \
  "$(diff <(sed -n 50,580p "$J/00091_jacobs_org_copy_function.sql" | sed '/^[[:space:]]*$/d') <(sed -n '/^begin;$/,/^commit;$/p' "$J/J01_copy_machinery_reinstall.sql" | sed '/J01-EXT-BEGIN/,/J01-EXT-END/d' | sed '/^[[:space:]]*$/d' | sed '1d;$d') | head -3)"
eq "J01 EXT blocks are balanced" "$(grep -c 'J01-EXT-BEGIN' "$J/J01_copy_machinery_reinstall.sql")" "$(grep -c 'J01-EXT-END' "$J/J01_copy_machinery_reinstall.sql")"
eq "J01 adds org_copy_dedupe_plain (5 functions now)" "5" \
  "$(q "select count(*) from pg_proc where proname in ('copy_orgs_to_jacobs_org','org_copy_table','org_copy_dedupe','org_copy_dedupe_plain','org_copy_remap')")"
eq "J01 file has no generate_driver_weekly_invoice DDL" 0 "$(grep -ciE 'create (or replace )?function public\.generate_' "$J/J01_copy_machinery_reinstall.sql")"
eq "org_copy_map not exposed to authenticated/anon" "" \
  "$(q "select string_agg(grantee||':'||privilege_type, ',') from information_schema.role_table_grants where table_name='org_copy_map' and grantee in ('anon','authenticated','PUBLIC')")"
eq "copy_orgs_to_jacobs_org service_role only" "true|false" \
  "$(q "select has_function_privilege('service_role','public.copy_orgs_to_jacobs_org(uuid[],text,text,uuid)','execute')||'|'||has_function_privilege('authenticated','public.copy_orgs_to_jacobs_org(uuid[],text,text,uuid)','execute')")"

# ---------------------------------------------------------------------------
# 3. J03 guards, copy + WNS merge
# ---------------------------------------------------------------------------
run "$J/J03_copy_run_wns_merge.sql" "-c app.jacobs_mode=live"
has "J03 live mode refuses without confirmation" "app.jacobs_confirm_live" "$OUT"
eq "J03 refused live run created nothing" 0 "$(q "select count(*) from organisations where slug='jacobs-org'")"
run "$J/J03_copy_run_wns_merge.sql" "-c app.jacobs_mode=bogus"
has "J03 rejects an unknown mode" "demo or live" "$OUT"

# Fingerprint of the source orgs' data (not memberships: the freeze test sets
# distinct membership states on purpose; unfreeze restores are asserted exactly).
srcfp() {
  q "select md5(string_agg(x, '|' order by x)) from (
  select 'c:'||id||':'||coalesce(name,'')||':'||coalesce(updated_at::text,'') x from companies where organisation_id in ('$O_Y','$O_F')
  union all select 't:'||id||':'||coalesce(company_id::text,'')||':'||updated_at::text from trips where organisation_id in ('$O_Y','$O_F')
  union all select 'i:'||id||':'||company_id||':'||total||':'||status||':'||updated_at::text from invoices where organisation_id in ('$O_Y','$O_F')
  union all select 'l:'||id||':'||coalesce(trip_company_id::text,'') from invoice_lines where organisation_id in ('$O_Y','$O_F')
  union all select 'r:'||id||':'||coalesce(company_id::text,'')||':'||label from route_prices where organisation_id in ('$O_Y','$O_F')
  union all select 'd:'||id||':'||coalesce(owner_tag,'-')||':'||updated_at::text from drivers where organisation_id in ('$O_Y','$O_F')
  union all select 'v:'||id||':'||coalesce(owner_tag,'-') from vehicles where organisation_id in ('$O_Y','$O_F')
  union all select 'p:'||driver_id||':'||settings::text from driver_invoice_print_overrides where organisation_id in ('$O_Y','$O_F')
  union all select 'o:'||id||':'||status||':'||settings::text from organisations where id in ('$O_Y','$O_F')) z"
}

# pre-copy snapshot of source rows for the 'sources untouched' check
SRC_FP_BEFORE=$(srcfp)
SRC_TOT=$(q "select coalesce(sum(total),0)||'|'||count(*) from invoices where organisation_id in ('$O_Y','$O_F')")
SRC_TRIPS=$(q "select count(*) from trips where organisation_id in ('$O_Y','$O_F')")

run "$J/J03_copy_run_wns_merge.sql"
eq "J03 demo copy + WNS merge runs" 0 "$RC"
has "J03 repoints the Fadia-side WNS rows" "repointed 1 WNS row\(s\) in trips.company_id" "$OUT"
has "J03 reports the merge" "WNS merged" "$OUT"
T=$(q "select id from organisations where slug='jacobs-org'")
eq "J03: target org exists, active" "active" "$(q "select status from organisations where slug='jacobs-org'")"
eq "J03: target trip count = sum of sources" "$SRC_TRIPS" "$(q "select count(*) from trips where organisation_id='$T'")"
eq "J03: target invoice total + count = sum of sources" "$SRC_TOT" "$(q "select coalesce(sum(total),0)||'|'||count(*) from invoices where organisation_id='$T'")"
eq "J03: exactly one WNS company in the target (the Yaseen-named one)" "Demo WNS Global Services SA (Pty) Ltd" \
  "$(q "select string_agg(name, '|') from companies where organisation_id='$T' and code='DEMO-WNS'")"
SURV=$(q "select id from companies where organisation_id='$T' and name='Demo WNS Global Services SA (Pty) Ltd'")
eq "J03: no company named 'Demo WNS' left in the target" 0 "$(q "select count(*) from companies where organisation_id='$T' and name='Demo WNS'")"
# every FK to companies: nothing in the target points anywhere but a target company; nothing dangling
eq "J03: no dangling company FK anywhere in the target" 0 "$(q "select (select count(*) from trips t where t.organisation_id='$T' and t.company_id is not null and not exists (select 1 from companies c where c.id=t.company_id))
 + (select count(*) from invoices t where t.organisation_id='$T' and not exists (select 1 from companies c where c.id=t.company_id))
 + (select count(*) from invoice_lines t where t.organisation_id='$T' and t.trip_company_id is not null and not exists (select 1 from companies c where c.id=t.trip_company_id))")"
for pair in "trips company_id" "invoice_lines trip_company_id" "invoices company_id" "rate_cards company_id" "route_prices company_id" "vehicles company_id" "routes company_id" "pay_rates company_id" "sites company_id" "employees company_id" "member_scopes company_id" "fuel_fillups company_id"; do
  set -- $pair
  eq "J03: $1.$2 has the Fadia-side WNS row repointed to the survivor" "t" \
    "$(q "select count(*) >= 1 from $1 where organisation_id='$T' and $2='$SURV'")"
done
eq "J03: Fadia WNS trip + invoice line now on the survivor" "$SURV|$SURV|$SURV" \
  "$(q "select (select company_id from trips where organisation_id='$T' and area_text='Airport -> Demo WNS Campus' order by created_at limit 1)||'|'||(select company_id from invoices where organisation_id='$T' and notes='Demo WNS week 1')||'|'||(select trip_company_id from invoice_lines where organisation_id='$T' and description like '%Demo WNS | 3 pax')")"
eq "J03: colliding route price renamed + inactive (history kept)" "Airport -> Demo WNS Campus (from Demo WNS)|false" \
  "$(q "select label||'|'||active from route_prices where organisation_id='$T' and label like '%(from Demo WNS)'")"
eq "J03: member_scopes collision resolved (merged clerk has one WNS scope)" 1 \
  "$(q "select count(*) from member_scopes ms join organisation_members m on m.id=ms.membership_id where ms.organisation_id='$T' and ms.company_id='$SURV' and m.user_id='$U_CLERK'")"
eq "J03: org_copy_map sends both source WNS ids to the survivor" "$SURV|$SURV" \
  "$(q "select (select new_id from org_copy_map where source_table='companies' and source_id='5eed0000-0000-4000-8000-000000004001')||'|'||(select new_id from org_copy_map where source_table='companies' and source_id='5eed0000-0000-4000-8000-000000004002')")"
eq "J03: no alias table was created" 0 "$(q "select count(*) from information_schema.tables where table_schema='public' and table_name ilike '%alias%'")"
eq "J03: source orgs untouched (rows + updated_at fingerprint)" "$SRC_FP_BEFORE" "$(srcfp)"
eq "J03: both source WNS companies still exist" 2 "$(q "select count(*) from companies where id in ('5eed0000-0000-4000-8000-000000004001','5eed0000-0000-4000-8000-000000004002')")"
# 00098-00121 tables copied by J01
eq "J01 copy: org_invoice_banking = Fadia default + Yaseen default as owner yaseen" "|DEMO-ACC-0002|yaseen|DEMO-ACC-0001" \
  "$(q "select string_agg(owner_tag||'|'||(banking->>'account_number'), '|' order by owner_tag) from org_invoice_banking where organisation_id='$T'")"
eq "J01 copy: org_vehicle_categories collapsed by name (Sedan once, Minibus)" "Minibus|Sedan" \
  "$(q "select string_agg(name,'|' order by name) from org_vehicle_categories where organisation_id='$T'")"
eq "J01 copy: vehicles.category_id remapped into target categories (no dangling, Y1+F1 share Sedan)" "0|true" \
  "$(q "select (select count(*) from vehicles v where v.organisation_id='$T' and v.category_id is not null and not exists (select 1 from org_vehicle_categories c where c.id=v.category_id and c.organisation_id='$T'))||'|'||((select category_id from vehicles where organisation_id='$T' and registration_number='CA-DEMO-Y1') = (select category_id from vehicles where organisation_id='$T' and registration_number='CA-DEMO-F1'))")"
eq "J01 copy: org_settings = Fadia's (last source preferred)" "Demo Fadia Legal|22" \
  "$(q "select company_legal_name||'|'||invoice_next_number from org_settings where organisation_id='$T'")"
eq "J01 copy: maintenance_service_types deduped (Full service once + Brake job)" "Brake job|Full service" \
  "$(q "select string_agg(name,'|' order by name) from maintenance_service_types where organisation_id='$T'")"
eq "J01 copy: org_role_modules first source wins the collision, Fadia-only key kept" "fuel:true|trips:true" \
  "$(q "select string_agg(module_key||':'||enabled,'|' order by module_key) from org_role_modules where organisation_id='$T'")"
eq "J01 copy: incidents (reference code collision suffixed), custom fields, GPS, geofence" "INC-0001|INC-0001-5eed|1|1|3|2|1" \
  "$(q "select (select string_agg(reference_code,'|' order by reference_code) from incidents where organisation_id='$T')||'|'||(select count(*) from org_custom_field_defs where organisation_id='$T')||'|'||(select count(*) from custom_field_values where organisation_id='$T')||'|'||(select count(*) from gps_points where organisation_id='$T')||'|'||(select count(*) from gps_last_positions where organisation_id='$T')||'|'||(select count(*) from geofences where organisation_id='$T')")"
eq "J01 copy: custom field value points at the TARGET driver" "t" \
  "$(q "select v.entity_id = (select m.new_id from org_copy_map m where m.source_table='drivers' and m.source_id='5eed0000-0000-4000-8000-000000001101') from custom_field_values v where v.organisation_id='$T'")"
run "$J/J03_copy_run_wns_merge.sql"; has "J03 second run skips (target already exists)" "already exists; copy \+ merge skipped" "$OUT"

# J03 is atomic: a failing merge leaves no target org
run "$J/J03_copy_run_wns_merge.sql" "-c app.jacobs_target_slug=jacobs-atomic -c app.jacobs_batch_id=5eed0000-0000-4000-8000-00000000b0aa -c app.jacobs_wns_fadia_name=No-Such-WNS"
has "J03 fails loudly when a WNS source row is missing" "source WNS company not found" "$OUT"
eq "J03 failure left no org behind" 0 "$(q "select count(*) from organisations where slug='jacobs-atomic'")"

# ---------------------------------------------------------------------------
# 4. J04 activation, J05 tags + banking
# ---------------------------------------------------------------------------
run "$J/J04_activate_memberships.sql" "-c app.jacobs_mode=live"
has "J04 live mode refuses without confirmation" "app.jacobs_confirm_live" "$OUT"
run "$J/J04_activate_memberships.sql"; eq "J04 demo activation runs" 0 "$RC"
run "$J/J04_activate_memberships.sql"; eq "J04 is idempotent" 0 "$RC"
eq "J04: Yaseen / Mansur / Faadiah = admin / admin / manager, all active" \
  "demo-jacobs-clerk@example.com:organisation_admin:active|demo-jacobs-faadiah@example.com:manager:active|demo-jacobs-yaseen@example.com:organisation_admin:active" \
  "$(q "select string_agg(u.email||':'||m.role||':'||m.status, '|' order by u.email) from organisation_members m join auth.users u on u.id=m.user_id where m.organisation_id='$T' and u.email in ('demo-jacobs-yaseen@example.com','demo-jacobs-clerk@example.com','demo-jacobs-faadiah@example.com') and m.deleted_at is null")"
eq "J04: other members untouched (drivers stay driver)" "driver|driver" \
  "$(q "select string_agg(m.role::text, '|') from organisation_members m where m.organisation_id='$T' and m.role='driver'")"
eq "J04: source memberships untouched (Yaseen Org clerk still manager)" "manager|active" \
  "$(q "select role||'|'||status from organisation_members where organisation_id='$O_Y' and user_id='$U_CLERK'")"
run "$J/J04_activate_memberships.sql" "-c app.jacobs_email_mansur=nobody@example.com"
has "J04 refuses a login that does not exist (Mansur not yet invited)" "no auth user for Mansur" "$OUT"
has "J04 failure message tells the operator to create / invite the account first" "Create / invite this account" "$OUT"
eq "J04: Faadiah is organisation_admin in her source org but manager in the target" "organisation_admin|manager" \
  "$(q "select (select m.role::text from organisation_members m join auth.users u on u.id=m.user_id where m.organisation_id='$O_F' and u.email='demo-jacobs-faadiah@example.com')||'|'||(select m.role::text from organisation_members m join auth.users u on u.id=m.user_id where m.organisation_id='$T' and u.email='demo-jacobs-faadiah@example.com')")"

YD="-c app.jacobs_yaseen_drivers=Yaseen\\ Demo,Paulin\\ Demo,Yaseen\\ Driver\\ Demo"
# --- round-2 fixtures: NULL owner tags (live shape), a banking-only override (no issuer), a deleted untagged driver
must "update drivers set owner_tag=null where organisation_id='$T' and full_name in ('Shaheed Demo','Paulin Demo','Zain Demo')"
must "update drivers set deleted_at=now() where organisation_id='$T' and full_name='Zain Demo'"
must "update vehicles set owner_tag=null where organisation_id='$T' and registration_number in ('CA-DEMO-Y2','CA-DEMO-F1')"
must "insert into driver_invoice_print_overrides (driver_id, organisation_id, settings) select id, organisation_id, '{\"banking\":{\"bank\":\"DEMO-BANK\",\"account_number\":\"DEMO-ACC-9999\"}}'::jsonb from drivers where organisation_id='$T' and full_name='Yaseen Driver Demo'"
PRE_TAGS=$(q "select md5(string_agg(x, '|' order by x)) from (select 'd:'||id||':'||coalesce(owner_tag,'-') x from drivers where organisation_id='$T' union all select 'v:'||id||':'||coalesce(owner_tag,'-') from vehicles where organisation_id='$T') z")
PRE_YDS=$(q "select p.settings::text from driver_invoice_print_overrides p join drivers d on d.id=p.driver_id where d.organisation_id='$T' and d.full_name='Yaseen Driver Demo'")
PRE_OVR_ALL=$(q "select md5(string_agg(driver_id::text||settings::text, '|' order by driver_id)) from driver_invoice_print_overrides where organisation_id='$T'")

# --- LIVE-mode assertions, rehearsed in a throwaway clone of this database (never the main run)
DB2=workops_audit_live
$AS $PSQL -d postgres -X -q -c "drop database if exists $DB2" >/dev/null 2>&1
$AS $PSQL -d postgres -X -q -c "select pg_terminate_backend(pid) from pg_stat_activity where datname='$DB' and pid<>pg_backend_pid()" >/dev/null 2>&1
if $AS $PSQL -d postgres -X -q -v ON_ERROR_STOP=1 -c "create database $DB2 template $DB" >/dev/null 2>&1; then
  LIVE="-c app.jacobs_mode=live -c app.jacobs_confirm_live=tag-live -c app.jacobs_src_yaseen=$O_Y -c app.jacobs_src_fadia=$O_F -c app.jacobs_driver_freddy=Freddy\\ Demo -c app.jacobs_mansur_vehicle=CA-DEMO-F2 $YD"
  CPRE=$(DB=$DB2 q "select md5(string_agg(x, '|' order by x)) from (select 'd:'||id||':'||coalesce(owner_tag,'-') x from drivers where organisation_id='$T' union all select 'v:'||id||':'||coalesce(owner_tag,'-') from vehicles where organisation_id='$T') z")
  # live-shaped account numbers (suffixes 0256 / 0332 / 3170)
  DB=$DB2 must "update org_invoice_banking set banking = jsonb_set(banking,'{account_number}','\"FNB-3170\"') where organisation_id='$O_Y' and owner_tag=''; update org_invoice_banking set banking = jsonb_set(banking,'{account_number}','\"ABSA-0256\"') where organisation_id='$O_F' and owner_tag=''; update driver_invoice_print_overrides p set settings = jsonb_set(settings,'{banking,account_number}','\"ABSA-0332\"') from drivers d where d.id=p.driver_id and d.organisation_id='$T' and d.full_name='Freddy Demo'; update driver_invoice_print_overrides p set settings = jsonb_set(settings,'{banking,account_number}','\"FNB-3170\"') from drivers d where d.id=p.driver_id and d.organisation_id='$T' and d.full_name in ('Yaseen Demo','Yaseen Driver Demo')"
  DB=$DB2 run "$J/J05_mansur_tags_and_banking.sql" "$LIVE"
  has "J05 LIVE: an override with a supplier but another contact name fails the issuer assertion" "override contact name is not the Yaseen source contact name" "$OUT"
  eq "J05 LIVE failure rolled everything back (no snapshot table, Freddy untouched)" "true|fadia" \
    "$(DB=$DB2 q "select (to_regclass('public.jacobs_j05_snapshot') is null)||'|'||(select owner_tag from drivers where organisation_id='$T' and full_name='Freddy Demo')")"
  DB=$DB2 must "update driver_invoice_print_overrides p set settings = settings - 'supplier' from drivers d where d.id=p.driver_id and d.organisation_id='$T' and d.full_name='Yaseen Demo'"
  DB=$DB2 run "$J/J05_mansur_tags_and_banking.sql" "$LIVE"; eq "J05 LIVE runs once the Yaseen overrides carry the Yaseen issuer" 0 "$RC"
  [[ $RC -ne 0 ]] && echo "$OUT" | tail -4
  DB=$DB2 must "update invoices set owner_tag='fadia' where organisation_id='$T' and notes='Demo untagged company invoice (Yaseen)'"
  DB=$DB2 run "$J/J05_mansur_tags_and_banking.sql" "$LIVE"
  has "J05 LIVE: a Yaseen-source company invoice with another owner tag fails (cannot be covered)" "carry an owner tag other than yaseen" "$OUT"
  DB=$DB2 must "update invoices set owner_tag=null where organisation_id='$T' and notes='Demo untagged company invoice (Yaseen)'"
  DB=$DB2 run "$J/J05_mansur_tags_and_banking.sql" "$LIVE"; eq "J05 LIVE: covered again once the tag is cleared (idempotent re-run)" 0 "$RC"
  eq "J05 LIVE: every Yaseen-Org override has contact name = the Yaseen source contact name" "Demo Yaseen Org Accounts" \
    "$(DB=$DB2 q "select string_agg(distinct p.settings->'contact'->>'name', '|') from driver_invoice_print_overrides p join drivers d on d.id=p.driver_id where d.organisation_id='$T' and d.owner_tag='yaseen' and d.deleted_at is null")"
  # demo-mode rollback-J05 outside the demo/local database is a skip that keeps the snapshot
  DB=$DB2 run "$J/rollback-J05_mansur_tags_and_banking.sql"
  has "rollback-J05 demo mode skips outside the demo / local database" "skipped" "$OUT"
  eq "rollback-J05 demo skip KEEPS the snapshot table and rows" "t" "$(DB=$DB2 q "select (to_regclass('public.jacobs_j05_snapshot') is not null) and (select count(*) from jacobs_j05_snapshot) > 0")"
  # live rollback; another target's snapshot row keeps the table alive (no blanket drop)
  DB=$DB2 must "insert into jacobs_j05_snapshot (target_org_id, kind, row_key, prior) values (gen_random_uuid(), 'driver_tag', 'other', '{}')"
  DB=$DB2 run "$J/rollback-J05_mansur_tags_and_banking.sql" "-c app.jacobs_mode=live -c app.jacobs_confirm_live=untag-live"; eq "rollback-J05 LIVE runs" 0 "$RC"
  eq "rollback-J05: table kept while another target's snapshot row remains (no CASCADE drop)" "1" "$(DB=$DB2 q "select count(*) from jacobs_j05_snapshot")"
  eq "rollback-J05 LIVE restored every owner tag exactly" "$CPRE" \
    "$(DB=$DB2 q "select md5(string_agg(x, '|' order by x)) from (select 'd:'||id||':'||coalesce(owner_tag,'-') x from drivers where organisation_id='$T' union all select 'v:'||id||':'||coalesce(owner_tag,'-') from vehicles where organisation_id='$T') z")"
  DB=$DB2 must "delete from jacobs_j05_snapshot"
  $AS $PSQL -d postgres -X -q -c "drop database if exists $DB2" >/dev/null 2>&1
else
  bad "live-mode rehearsal clone" "could not create $DB2 from template $DB"
fi

PRE_PRINT=$(q "select coalesce(settings->'invoice_print','null'::jsonb)::text from organisations where id='$T'")
PRE_FREDDY_TAG=$(q "select coalesce(owner_tag,'-') from drivers where organisation_id='$T' and full_name='Freddy Demo'")
PRE_VEH_TAG=$(q "select coalesce(owner_tag,'-') from vehicles where organisation_id='$T' and registration_number='CA-DEMO-F2'")
PRE_OVR=$(q "select count(*) from driver_invoice_print_overrides where organisation_id='$T'")
PRE_INV_TAGS=$(q "select md5(string_agg(id::text||':'||coalesce(owner_tag,'-'), '|' order by id)) from invoices where organisation_id='$T'")
PRE_YBANK=$(q "select coalesce((select banking::text from org_invoice_banking where organisation_id='$T' and owner_tag='yaseen'),'none')")
run "$J/J05_mansur_tags_and_banking.sql" "$YD"; eq "J05 demo tagging + banking runs" 0 "$RC"
run "$J/J05_mansur_tags_and_banking.sql" "$YD"; eq "J05 is idempotent" 0 "$RC"
eq "J05: Freddy + his vehicle are mansur in the target" "Freddy Demo:mansur|CA-DEMO-F2:mansur" \
  "$(q "select (select full_name||':'||owner_tag from drivers where organisation_id='$T' and owner_tag='mansur')||'|'||(select registration_number||':'||owner_tag from vehicles where organisation_id='$T' and owner_tag='mansur')")"
eq "J05: only one driver and one vehicle tagged mansur" "1|1" \
  "$(q "select (select count(*) from drivers where organisation_id='$T' and owner_tag='mansur')||'|'||(select count(*) from vehicles where organisation_id='$T' and owner_tag='mansur')")"
eq "J05: other target drivers keep their tag (Shaheed fadia, Yaseen yaseen)" "fadia|yaseen" \
  "$(q "select (select owner_tag from drivers where organisation_id='$T' and full_name='Shaheed Demo')||'|'||(select owner_tag from drivers where organisation_id='$T' and full_name='Yaseen Demo')")"
eq "J05: source Freddy NOT re-tagged (sources never written)" "fadia" "$(q "select owner_tag from drivers where id='5eed0000-0000-4000-8000-000000002102'")"
eq "J05: target settings.invoice_print = Fadia Org's (apart from the owners block 3c adds)" "t" \
  "$(q "select (select (settings->'invoice_print') - 'owners'::text from organisations where id='$T') = (select settings->'invoice_print' from organisations where id='$O_F')")"
eq "J05: org default banking stays Fadia's (Shaheed ABSA stand-in DEMO-ACC-0002)" "DEMO-ACC-0002" \
  "$(q "select banking->>'account_number' from org_invoice_banking where organisation_id='$T' and owner_tag=''")"
eq "J05: EVERY Yaseen-Org driver has an override (Yaseen own, Paulin + Yaseen Driver from the org block)" \
  "Mansur Capture Test:DEMO-ACC-0001|Paulin Demo:DEMO-ACC-0001|Yaseen Demo:DEMO-ACC-1001|Yaseen Driver Demo:DEMO-ACC-9999" \
  "$(q "select string_agg(d.full_name||':'||(p.settings->'banking'->>'account_number'), '|' order by d.full_name) from drivers d join driver_invoice_print_overrides p on p.driver_id=d.id where d.organisation_id='$T' and d.owner_tag='yaseen' and d.deleted_at is null")"
eq "J05: Freddy keeps his own override (not Shaheed's default, not Yaseen's)" "DEMO-ACC-3003" \
  "$(q "select p.settings->'banking'->>'account_number' from driver_invoice_print_overrides p join drivers d on d.id=p.driver_id where d.organisation_id='$T' and d.full_name='Freddy Demo'")"
eq "J05: no Yaseen-Org driver can fall back to the org default" 0 \
  "$(q "select count(*) from drivers d where d.organisation_id='$T' and d.deleted_at is null and d.owner_tag='yaseen' and not exists (select 1 from driver_invoice_print_overrides p where p.driver_id=d.id and jsonb_typeof(p.settings->'banking')='object')")"
eq "J05: snapshot saved the prior state (driver, vehicle, org settings, org banking, 3 new overrides: Paulin, Yaseen Driver, and the 00125 capture-test driver also copied from the Yaseen Org)" "4|4|1|1|3" \
  "$(q "select (select count(*) from jacobs_j05_snapshot where kind='driver_tag')||'|'||(select count(*) from jacobs_j05_snapshot where kind='vehicle_tag')||'|'||(select count(*) from jacobs_j05_snapshot where kind='org_settings')||'|'||(select count(*) from jacobs_j05_snapshot where kind='org_banking')||'|'||(select count(*) from jacobs_j05_snapshot where kind='override')")"
[[ -n "${JACOBS_DRYRUN_DEBUG:-}" ]] && q "select s.kind||' '||coalesce(d.full_name,s.row_key) from jacobs_j05_snapshot s left join drivers d on d.id::text=s.row_key order by 1" | sed 's/^/DEBUG j05 snapshot: /'
# 3c. company-level invoices copied from the Yaseen Org keep the Yaseen issuer + banking
eq "J05 3c: Yaseen-source company invoices (tagged + untagged) are owner yaseen in the target; the Fadia-source untagged one is NOT stamped" "yaseen|-|yaseen" \
  "$(q "select string_agg(coalesce(i.owner_tag,'-'), '|' order by i.notes) from invoices i where i.organisation_id='$T' and i.driver_id is null and i.notes in ('Demo Mountain week 1','Demo untagged company invoice (Yaseen)','Demo untagged company invoice (Fadia)')")"
eq "J05 3c: company invoices stay driver_id null, same count / totals / status as the sources" "$SRC_TOT" \
  "$(q "select coalesce(sum(total),0)||'|'||count(*) from invoices where organisation_id='$T'")"
eq "J05 3c: owners.yaseen carries company_invoices + the Yaseen contact; no other owner opts in" "true|Demo Yaseen Org Accounts|1" \
  "$(q "select (s->'owners'->'yaseen'->>'company_invoices')::boolean::text||'|'||(s->'owners'->'yaseen'->'contact'->>'name')||'|'||(select count(*) from jsonb_each(s->'owners') e where e.value->>'company_invoices'='true') from (select settings->'invoice_print' s from organisations where id='$T') z")"
eq "J05 3c: org_invoice_banking(target,'yaseen') = the Yaseen source banking; org default stays Fadia's" "true|DEMO-ACC-0002" \
  "$(q "select ((select banking from org_invoice_banking where organisation_id='$T' and owner_tag='yaseen') = (select banking from org_invoice_banking where organisation_id='$O_Y' and owner_tag=''))::text||'|'||(select banking->>'account_number' from org_invoice_banking where organisation_id='$T' and owner_tag='')")"
eq "J05 3c: snapshot holds the one untagged Yaseen-source invoice tag and the owner banking row" "1|1" \
  "$(q "select (select count(*) from jacobs_j05_snapshot where kind='invoice_tag')||'|'||(select count(*) from jacobs_j05_snapshot where kind='org_banking_owner')")"
eq "J05 3c: the Fadia source invoice and every source org row are untouched" "-" \
  "$(q "select coalesce(owner_tag,'-') from invoices where id='5eed0000-0000-4000-8000-000000005162'")"
run "$J/J05_mansur_tags_and_banking.sql" "-c app.jacobs_driver_freddy=Nobody $YD"
eq "J05 owner tags: NULL tags on copied live rows filled by source org (Shaheed fadia, Paulin yaseen, Y2 yaseen, F1 fadia)" "fadia|yaseen|yaseen|fadia" \
  "$(q "select (select owner_tag from drivers where organisation_id='$T' and full_name='Shaheed Demo')||'|'||(select owner_tag from drivers where organisation_id='$T' and full_name='Paulin Demo')||'|'||(select owner_tag from vehicles where organisation_id='$T' and registration_number='CA-DEMO-Y2')||'|'||(select owner_tag from vehicles where organisation_id='$T' and registration_number='CA-DEMO-F1')")"
eq "J05 owner tags: a deleted untagged driver is left alone" "t" "$(q "select owner_tag is null from drivers where organisation_id='$T' and full_name='Zain Demo'")"
eq "J05 owner tags: Freddy + the Mansur vehicle are mansur, not fadia" "mansur|mansur" \
  "$(q "select (select owner_tag from drivers where organisation_id='$T' and full_name='Freddy Demo')||'|'||(select owner_tag from vehicles where organisation_id='$T' and registration_number='CA-DEMO-F2')")"
eq "J05 owner tags: prior NULLs snapshotted (3 drivers: Shaheed, Paulin, capture-test; 3 vehicles incl. the capture-test van)" "3|3" \
  "$(q "select (select count(*) from jacobs_j05_snapshot where kind='driver_tag' and prior->>'owner_tag' is null)||'|'||(select count(*) from jacobs_j05_snapshot where kind='vehicle_tag' and prior->>'owner_tag' is null)")"
eq "J05 issuer: Paulin / Yaseen Driver / capture-test overrides carry the Yaseen contact" "Demo Yaseen Org Accounts|Demo Yaseen Org Accounts|Demo Yaseen Org Accounts" \
  "$(q "select string_agg(p.settings->'contact'->>'name','|' order by d.full_name) from drivers d join driver_invoice_print_overrides p on p.driver_id=d.id where d.organisation_id='$T' and d.full_name in ('Paulin Demo','Yaseen Driver Demo','Mansur Capture Test')")"
eq "J05 issuer: an existing banking-only override keeps its banking and gains the contact" "DEMO-ACC-9999|Demo Yaseen Org Accounts" \
  "$(q "select (p.settings->'banking'->>'account_number')||'|'||(p.settings->'contact'->>'name') from driver_invoice_print_overrides p join drivers d on d.id=p.driver_id where d.organisation_id='$T' and d.full_name='Yaseen Driver Demo'")"
eq "J05 issuer: an override that already has a supplier gets no contact added (Yaseen Demo)" "f" \
  "$(q "select p.settings ? 'contact' from driver_invoice_print_overrides p join drivers d on d.id=p.driver_id where d.organisation_id='$T' and d.full_name='Yaseen Demo'")"
eq "J05 issuer: Freddy's (Fadia) override is not given the Yaseen contact" "t" \
  "$(q "select coalesce(p.settings->'contact'->>'name','') <> 'Demo Yaseen Org Accounts' from driver_invoice_print_overrides p join drivers d on d.id=p.driver_id where d.organisation_id='$T' and d.full_name='Freddy Demo'")"
has "J05 fails when the driver does not match exactly one row" "must match exactly one live driver" "$OUT"
run "$J/J05_mansur_tags_and_banking.sql" "-c app.jacobs_yaseen_drivers=Yaseen\\ Jacobs"
has "J05 fails when a required Yaseen-Org driver (e.g. Yaseen Jacobs) is missing" "required Yaseen-Org driver \"Yaseen Jacobs\" not found" "$OUT"
run "$J/J05_mansur_tags_and_banking.sql" "-c app.jacobs_mode=live"
has "J05 live mode refuses without confirmation" "app.jacobs_confirm_live" "$OUT"

# ---------------------------------------------------------------------------
# 5. Gate F: Monday run order in the target (generate first, THEN sync staff lines)
# ---------------------------------------------------------------------------
gatef() { # $1 = A (generate, sync) | B (sync, generate)
  $AS $PSQL -d "$DB" -X -At -v ON_ERROR_STOP=1 2>&1 <<SQL | grep '^RESULT'
begin;
create temp table _t as select id from organisations where slug='jacobs-org';
create temp table _d as select d.id from drivers d where d.organisation_id=(select id from _t) and d.full_name='Yaseen Demo';
insert into trips (id, organisation_id, route_id, company_id, planned_start, planned_end, status, is_staff_transport, pax_count, created_by, updated_by)
select '5eed0000-0000-4000-8000-00000000ffff', (select id from _t), r.id, r.company_id, '2026-11-26 08:00+02', '2026-11-26 09:00+02', 'completed', false, 4, o.created_by, o.created_by
from routes r join organisations o on o.id=r.organisation_id where r.organisation_id=(select id from _t) and r.name='Demo Mountain Shuttle';
insert into trip_assignments (organisation_id, trip_id, driver_id, vehicle_id, assigned_by)
select (select id from _t), '5eed0000-0000-4000-8000-00000000ffff', (select id from _d), v.id, o.created_by
from vehicles v, organisations o where o.id=(select id from _t) and v.organisation_id=o.id and v.registration_number='CA-DEMO-Y1';
create function pg_temp.sync_all() returns int language plpgsql as \$f\$
declare n int := 0; r record;
begin
  perform set_config('request.jwt.claim.sub','',true);  -- service_role context: auth.uid() is null
  for r in select t.id from trips t
      where t.organisation_id=(select id from _t) and t.is_staff_transport and t.status='completed'
        and t.planned_start >= '2026-11-23' and t.planned_start < '2026-11-30'
        and not exists (select 1 from invoice_lines il where il.trip_id=t.id) loop
    perform sync_staff_trip_invoice_line(r.id); n := n+1;
  end loop; return n;
end \$f\$;
create function pg_temp.gen_route_drivers() returns int language plpgsql as \$f\$
declare n int := 0; r record;
begin
  perform set_config('request.jwt.claim.sub','$U_Y',true);  -- an organisation_admin
  for r in select distinct ta.driver_id from trips t join trip_assignments ta on ta.trip_id=t.id and ta.released_at is null
      where t.organisation_id=(select id from _t) and not t.is_staff_transport and t.status='completed'
        and t.planned_start >= '2026-11-23' and t.planned_start < '2026-11-30' loop
    perform generate_driver_weekly_invoice((select id from _t), r.driver_id, date '2026-11-23', date '2026-11-29'); n := n+1;
  end loop; return n;
end \$f\$;
$( [ "$1" = A ] && echo "select pg_temp.gen_route_drivers(); select pg_temp.sync_all();" || echo "select pg_temp.sync_all(); select pg_temp.gen_route_drivers();" )
select 'RESULT|'||d.full_name||'|'||i.total||'|'||(select count(*) from invoice_lines l where l.invoice_id=i.id)||'|'||coalesce(i.owner_tag,'-')
from invoices i join drivers d on d.id=i.driver_id where i.organisation_id=(select id from _t) and i.period_start='2026-11-23' and i.deleted_at is null order by d.full_name;
rollback;
SQL
}
A=$(gatef A); B=$(gatef B)
has "Gate F (generate THEN sync): Yaseen = 300+410+520 + route trip 450 = 1680, 4 lines" "RESULT\|Yaseen Demo\|1680.00\|4\|" "$A"
has "Gate F (generate THEN sync): Shaheed 1380.00 (3 staff lines)" "RESULT\|Shaheed Demo\|1380.00\|3\|" "$A"
has "Gate F (generate THEN sync): Freddy 300.00 (1 staff line)" "RESULT\|Freddy Demo\|300.00\|1\|" "$A"
has "Gate F (generate THEN sync): Paulin 900.00 = 2 x 450 route trips" "RESULT\|Paulin Demo\|900.00\|2\|" "$A"
has "Gate F (sync THEN generate) LOSES the route trip: Yaseen only 1230.00, 3 lines" "RESULT\|Yaseen Demo\|1230.00\|3\|" "$B"
eq "Gate F: driver-week invoices carry no owner_tag of their own (owner resolves through the driver)" 0 "$(grep -c '|[a-z]*$' <<<"$A" | head -1)"

# ---------------------------------------------------------------------------
# 6. Freeze v2 / Unfreeze v2
# ---------------------------------------------------------------------------
SNAP="-c app.jacobs_snapshot=dryrun-1"
run "$J/J06_freeze_v2.sql" "$SNAP"
has "freeze refuses without the confirmation GUC" "app.jacobs_confirm_freeze" "$OUT"
FRZ="-c app.jacobs_confirm_freeze=freeze:jacobs-org $SNAP"

# set up distinct prior membership states in the sources (exact-restore proof)
must "update organisation_members set status='invited' where organisation_id='$O_F' and user_id='$U_CLERK'; update organisation_members set status='suspended' where organisation_id='$O_F' and user_id='5eed0000-0000-4000-8000-000000000105'"
SRC_M_BEFORE=$(q "select string_agg(id||':'||status||':'||coalesce(deleted_at::text,'-'), '|' order by id) from organisation_members where organisation_id in ('$O_Y','$O_F')")
SRC_O_BEFORE=$(q "select string_agg(id||':'||status||':'||coalesce(deleted_at::text,'-'), '|' order by id) from organisations where id in ('$O_Y','$O_F')")

# negative 1: a source row created after the copy -> freeze fails, nothing changes
must "insert into trips (id, organisation_id, route_id, company_id, planned_start, status, is_staff_transport, created_by) values ('5eed0000-0000-4000-8000-00000000e001','$O_Y','5eed0000-0000-4000-8000-000000001501','5eed0000-0000-4000-8000-000000001005','2026-12-01 08:00+02','completed',false,'$U_Y')"
run "$J/J06_freeze_v2.sql" "$FRZ"
has "freeze fails on a source trip created after the copy" "source row\(s\) in trips are not mapped" "$OUT"
eq "failed freeze rolled back: sources still active" "active|active" "$(q "select string_agg(status::text,'|') from organisations where id in ('$O_Y','$O_F')")"
eq "failed freeze rolled back: no snapshot (table creation rolled back too)" "t" "$(q "select to_regclass('public.org_freeze_snapshot') is null")"
q "delete from trips where id='5eed0000-0000-4000-8000-00000000e001'" >/dev/null

# negative 2: tampered target invoice
must "update invoices set total = total + 1 where organisation_id='$T' and id=(select id from invoices where organisation_id='$T' order by created_at limit 1)"
run "$J/J06_freeze_v2.sql" "$FRZ"
has "freeze fails when a mapped target invoice differs" "invoice\(s\) differ between source and mapped target|invoices .* differs" "$OUT"
q "update invoices set total = total - 1 where organisation_id='$T' and id=(select id from invoices where organisation_id='$T' order by created_at limit 1)" >/dev/null

# negative 3: invoice map not 1:1
q "create temp table x as select 1" >/dev/null 2>&1
BAK_ROW=$(q "select source_org_id||','||source_id||','||new_id||','||batch_id from org_copy_map where source_table='invoices' order by source_id limit 1")
IFS=, read -r b_org b_src b_new b_batch <<<"$BAK_ROW"
q "delete from org_copy_map where source_table='invoices' and source_id='$b_src'" >/dev/null
run "$J/J06_freeze_v2.sql" "$FRZ"
has "freeze fails when the invoice map is not 1:1 / a source row is unmapped" "source row\(s\) in invoices are not mapped|invoice map is not 1:1" "$OUT"
q "insert into org_copy_map (batch_id, source_org_id, source_table, source_id, new_id) values ('$b_batch','$b_org','invoices','$b_src','$b_new')" >/dev/null

# negative 4: two source invoices mapped to one target (not 1:1)
SECOND=$(q "select source_id from org_copy_map where source_table='invoices' and source_id <> '$b_src' order by source_id limit 1")
SECOND_NEW=$(q "select new_id from org_copy_map where source_table='invoices' and source_id='$SECOND'")
q "update org_copy_map set new_id='$b_new' where source_table='invoices' and source_id='$SECOND'" >/dev/null
run "$J/J06_freeze_v2.sql" "$FRZ"
has "freeze fails when two source invoices share a target" "invoice map is not 1:1" "$OUT"
q "update org_copy_map set new_id='$SECOND_NEW' where source_table='invoices' and source_id='$SECOND'" >/dev/null

# negative 5: a source incident created after the copy -> unmapped (00098-00121 table)
must "insert into incidents (id, organisation_id, reference_code, vehicle_id, reported_by, description, police_legal_deadline_at, police_nudge_deadline_at) values ('5eed0000-0000-4000-8000-00000000e101','$O_Y','INC-LATE','5eed0000-0000-4000-8000-000000001201','$U_Y','late',now(),now())"
run "$J/J06_freeze_v2.sql" "$FRZ"
has "freeze fails on a source incident created after the copy" "source row\(s\) in incidents are not mapped" "$OUT"
q "delete from incidents where id='5eed0000-0000-4000-8000-00000000e101'" >/dev/null

# negative 6: target is missing Yaseen's banking block (org_invoice_banking)
BANK_BAK=$(q "select banking::text from org_invoice_banking where organisation_id='$T' and owner_tag='yaseen'")
q "delete from org_invoice_banking where organisation_id='$T' and owner_tag='yaseen'" >/dev/null
run "$J/J06_freeze_v2.sql" "$FRZ"
has "freeze fails when a source org_invoice_banking block is not in the target" "org_invoice_banking block\(s\) of the source orgs are not in the target" "$OUT"
q "insert into org_invoice_banking (organisation_id, owner_tag, banking) values ('$T','yaseen','$BANK_BAK')" >/dev/null

# negative 7: target is missing a mapped org_vehicle_categories row
CAT=$(q "select id from org_vehicle_categories where organisation_id='$T' and name='Minibus'")
q "update vehicles set category_id=null where category_id='$CAT'; delete from org_vehicle_categories where id='$CAT'" >/dev/null
run "$J/J06_freeze_v2.sql" "$FRZ"
has "freeze fails when a mapped target org_vehicle_categories row is missing" "mapped target org_vehicle_categories row\(s\) are missing" "$OUT"
q "insert into org_vehicle_categories (id, organisation_id, name, active) values ('$CAT','$T','Minibus',true); update vehicles set category_id='$CAT' where organisation_id='$T' and registration_number='CA-DEMO-F2'" >/dev/null

# negative 8: a table the freeze does not know about holds source rows -> cannot report success
q "create table public.zz_dryrun_unknown (organisation_id uuid not null); insert into public.zz_dryrun_unknown values ('$O_Y')" >/dev/null
run "$J/J06_freeze_v2.sql" "$FRZ"
has "freeze fails when an unknown org-scoped table has source rows" "table zz_dryrun_unknown has 1 source row\(s\)" "$OUT"
q "drop table public.zz_dryrun_unknown" >/dev/null

# negative 9: GPS last positions not carried over
q "delete from gps_last_positions where organisation_id='$T'" >/dev/null
run "$J/J06_freeze_v2.sql" "$FRZ"
has "freeze fails when GPS last positions were not carried over" "gps_last_positions row\(s\) are missing from the target" "$OUT"
q "insert into gps_last_positions (organisation_id, driver_id, latitude, longitude, recorded_at) select '$T', m.new_id, -33.9, 18.4, now() from org_copy_map m where m.source_table='drivers' and m.source_id in ('5eed0000-0000-4000-8000-000000001101','5eed0000-0000-4000-8000-000000002102')" >/dev/null

# positive: freeze. J05 already added a target-only override row (post-copy) -> reported, not a failure
run "$J/J06_freeze_v2.sql" "$FRZ"
eq "freeze succeeds on the verified copy" 0 "$RC"
has "freeze REPORTS target rows created after the copy without failing" "created after the copy \(reported, not a failure\)" "$OUT"
has "freeze verified the 00098-00121 config tables" "org_invoice_banking checked" "$OUT"
eq "freeze: source orgs inactive, deleted_at null" "inactive|inactive|0" \
  "$(q "select string_agg(status::text,'|' order by id)||'|'||count(deleted_at) from organisations where id in ('$O_Y','$O_F')")"
eq "freeze: every source membership suspended, deleted_at null" "suspended|0" \
  "$(q "select string_agg(distinct status::text,'|')||'|'||count(deleted_at) from organisation_members where organisation_id in ('$O_Y','$O_F')")"
eq "freeze: target org + memberships untouched (still active)" "active" "$(q "select status from organisations where id='$T'")"
eq "freeze: snapshot holds 2 orgs, all source memberships, meta + counts" "2|$(q "select count(*) from organisation_members where organisation_id in ('$O_Y','$O_F')")|1|1" \
  "$(q "select (select count(*) from org_freeze_snapshot where snapshot='dryrun-1' and kind='org')||'|'||(select count(*) from org_freeze_snapshot where snapshot='dryrun-1' and kind='membership')||'|'||(select count(*) from org_freeze_snapshot where snapshot='dryrun-1' and kind='meta')||'|'||(select count(*) from org_freeze_snapshot where snapshot='dryrun-1' and kind='counts')")"
eq "freeze: snapshot counts = live source counts" "t" \
  "$(q "select (select counts->>'trips' from org_freeze_snapshot where snapshot='dryrun-1' and kind='counts')::int = (select count(*) from trips where organisation_id in ('$O_Y','$O_F'))")"
run "$J/J06_freeze_v2.sql" "$FRZ"; has "re-freeze is refused (snapshot exists)" "snapshot dryrun-1 already exists" "$OUT"

# a member added while frozen, to prove unfreeze never blanket-activates
must "insert into auth.users (instance_id,id,aud,role,email) values ('00000000-0000-0000-0000-000000000000','5eed0000-0000-4000-8000-0000000fff01','authenticated','authenticated','late@example.com'); insert into profiles (id,email,full_name) values ('5eed0000-0000-4000-8000-0000000fff01','late@example.com','Late') on conflict (id) do update set email=excluded.email; insert into organisation_members (organisation_id,user_id,role,status) values ('$O_Y','5eed0000-0000-4000-8000-0000000fff01','driver','invited')"

run "$J/J07_unfreeze_v2.sql" "$SNAP"
has "unfreeze refuses without the confirmation GUC" "app.jacobs_confirm_unfreeze" "$OUT"
run "$J/J07_unfreeze_v2.sql" "-c app.jacobs_confirm_unfreeze=unfreeze:jacobs-org -c app.jacobs_snapshot=no-such"
has "unfreeze refuses an unknown snapshot" "snapshot no-such not found" "$OUT"
run "$J/J07_unfreeze_v2.sql" "-c app.jacobs_confirm_unfreeze=unfreeze:jacobs-org $SNAP"
eq "unfreeze runs" 0 "$RC"
has "unfreeze reports the post-freeze member it left alone" "1 membership\(s\) created after the freeze left as they are" "$OUT"
eq "unfreeze: source orgs back to their exact prior status" "$SRC_O_BEFORE" \
  "$(q "select string_agg(id||':'||status||':'||coalesce(deleted_at::text,'-'), '|' order by id) from organisations where id in ('$O_Y','$O_F')")"
eq "unfreeze: each source membership back to its EXACT prior status (invited / suspended preserved)" "$SRC_M_BEFORE" \
  "$(q "select string_agg(id||':'||status||':'||coalesce(deleted_at::text,'-'), '|' order by id) from organisation_members where organisation_id in ('$O_Y','$O_F') and user_id <> '5eed0000-0000-4000-8000-0000000fff01'")"
eq "unfreeze: not a blanket active (still has invited + suspended members)" "invited|suspended" \
  "$(q "select string_agg(distinct status::text,'|' order by status::text) filter (where status<>'active') from organisation_members where organisation_id in ('$O_Y','$O_F') and user_id <> '5eed0000-0000-4000-8000-0000000fff01'")"
eq "unfreeze: post-freeze member untouched" "invited" "$(q "select status from organisation_members where user_id='5eed0000-0000-4000-8000-0000000fff01'")"
run "$J/J07_unfreeze_v2.sql" "-c app.jacobs_confirm_unfreeze=unfreeze:jacobs-org $SNAP"
has "second unfreeze is refused (already restored)" "already restored" "$OUT"
q "delete from organisation_members where user_id='5eed0000-0000-4000-8000-0000000fff01'; delete from profiles where id='5eed0000-0000-4000-8000-0000000fff01'; delete from auth.users where id='5eed0000-0000-4000-8000-0000000fff01'" >/dev/null
# freeze again after unfreeze with a new snapshot works (and unfreeze with drop)
run "$J/J06_freeze_v2.sql" "-c app.jacobs_confirm_freeze=freeze:jacobs-org -c app.jacobs_snapshot=dryrun-2"
eq "re-freeze with a new snapshot name" 0 "$RC"
run "$J/J07_unfreeze_v2.sql" "-c app.jacobs_confirm_unfreeze=unfreeze:jacobs-org -c app.jacobs_snapshot=dryrun-2 -c app.jacobs_drop_snapshot=yes"
eq "unfreeze with snapshot drop" 0 "$RC"
eq "dropped snapshot leaves no rows" 0 "$(q "select count(*) from org_freeze_snapshot where snapshot='dryrun-2'")"

# ---------------------------------------------------------------------------
# 7. Rollbacks
# ---------------------------------------------------------------------------
# J04 invite path (opt-in): Mansur has no auth user
NOEMAIL_BEFORE=$(q "select count(*) from notification_outbox")
run "$J/J04_activate_memberships.sql" "-c app.jacobs_email_mansur=mansur-one@example.com"
has "J04 default (no invite setting) still fails fast for a missing Mansur auth user" "no auth user for Mansur" "$OUT"
run "$J/J04_activate_memberships.sql" "-c app.jacobs_email_mansur=mansur-one@example.com -c app.jacobs_mansur_invite=pending"; eq "J04 invite path runs" 0 "$RC"
has "J04 invite path reports the pending invitation" "pending invitation created" "$OUT"
run "$J/J04_activate_memberships.sql" "-c app.jacobs_email_mansur=mansur-one@example.com -c app.jacobs_mansur_invite=pending"
has "J04 invite path is idempotent (one pending invitation)" "already has a pending invitation" "$OUT"
eq "J04 invite: exactly one pending organisation_admin invitation, invited_by Yaseen, ~7 days, token set" "1|organisation_admin|pending|true|true|true" \
  "$(q "select count(*)||'|'||min(i.role::text)||'|'||min(i.status::text)||'|'||bool_and(i.invited_by=(select id from auth.users where email='demo-jacobs-yaseen@example.com'))||'|'||bool_and(i.expires_at between now()+interval '6 days 23 hours' and now()+interval '7 days 1 hour')||'|'||bool_and(i.token is not null) from invitations i where i.organisation_id='$T' and lower(i.email)='mansur-one@example.com'")"
eq "J04 invite: no Mansur membership and no e-mail enqueued" "0|0" \
  "$(q "select (select count(*) from organisation_members m join auth.users u on u.id=m.user_id where m.organisation_id='$T' and u.email='mansur-one@example.com')||'|'||((select count(*) from notification_outbox)-$NOEMAIL_BEFORE)")"
# Mansur accepts through accept_invitation (what /invite/<token> calls)
must "insert into auth.users (instance_id,id,aud,role,email) values ('00000000-0000-0000-0000-000000000000','5eed0000-0000-4000-8000-0000000fff02','authenticated','authenticated','mansur-one@example.com'); insert into profiles (id,email,full_name) values ('5eed0000-0000-4000-8000-0000000fff02','mansur-one@example.com','Mansur One') on conflict (id) do update set email=excluded.email"
TOK=$(q "select token from invitations where organisation_id='$T' and lower(email)='mansur-one@example.com'")
runsql "select accept_invitation('$TOK')" "-c request.jwt.claim.sub=5eed0000-0000-4000-8000-0000000fff02"; eq "accept_invitation accepts the J04 invitation" 0 "$RC"
eq "J04 invite: Mansur is an ACTIVE organisation_admin after accepting" "organisation_admin|active|accepted" \
  "$(q "select m.role::text||'|'||m.status::text||'|'||(select i.status::text from invitations i where i.organisation_id='$T' and lower(i.email)='mansur-one@example.com') from organisation_members m where m.organisation_id='$T' and m.user_id='5eed0000-0000-4000-8000-0000000fff02'")"
run "$J/J04_activate_memberships.sql" "-c app.jacobs_email_mansur=mansur-one@example.com -c app.jacobs_mansur_invite=pending"
eq "J04 with the invite setting but Mansur already an auth user = membership path (still admin / active)" "0|organisation_admin|active" \
  "$(echo "$RC|$(q "select m.role::text||'|'||m.status::text from organisation_members m where m.organisation_id='$T' and m.user_id='5eed0000-0000-4000-8000-0000000fff02'")")"
# rollback-J04 with Mansur only invited (no membership)
run "$J/J04_activate_memberships.sql" "-c app.jacobs_email_mansur=mansur-two@example.com -c app.jacobs_mansur_invite=pending"; eq "J04 invite path (second Mansur address) runs" 0 "$RC"
run "$J/rollback-J04_activate_memberships.sql" "-c app.jacobs_email_mansur=mansur-two@example.com"; eq "rollback-J04 copes with Mansur having no membership" 0 "$RC"
has "rollback-J04 revokes the pending invitation" "1 pending invitation\(s\) for Mansur revoked" "$OUT"
eq "rollback-J04 invite: invitation revoked, Yaseen + Faadiah suspended" "revoked|suspended" \
  "$(q "select (select i.status::text from invitations i where i.organisation_id='$T' and lower(i.email)='mansur-two@example.com')||'|'||(select string_agg(distinct m.status::text,'|') from organisation_members m join auth.users u on u.id=m.user_id where m.organisation_id='$T' and u.email in ('demo-jacobs-yaseen@example.com','demo-jacobs-faadiah@example.com'))")"
must "update organisation_members m set status='active' from auth.users u where u.id=m.user_id and m.organisation_id='$T' and u.email in ('demo-jacobs-yaseen@example.com','demo-jacobs-faadiah@example.com')"

# rollback-J05 guards: mode, live confirm, provenance, mansur invoices
run "$J/rollback-J05_mansur_tags_and_banking.sql" "-c app.jacobs_mode=live"
has "rollback-J05 live mode refuses without confirmation" "untag-live" "$OUT"
run "$J/rollback-J05_mansur_tags_and_banking.sql" "-c app.jacobs_target_slug=demo-yaseen-org"
has "rollback-J05 refuses a source org (copy provenance guard)" "was not created by copy_orgs_to_jacobs_org" "$OUT"
MIN_ID=$(q "select id from invoices where organisation_id='$T' order by created_at limit 1")
MIN_TAG=$(q "select coalesce(owner_tag,'') from invoices where id='$MIN_ID'")
must "update invoices set owner_tag='mansur' where id='$MIN_ID'"
run "$J/rollback-J05_mansur_tags_and_banking.sql"
has "rollback-J05 refuses while invoices are tagged mansur" "invoices in jacobs-org are tagged mansur" "$OUT"
must "update invoices set owner_tag=nullif('$MIN_TAG','') where id='$MIN_ID'"
eq "rollback-J05 refusals changed nothing (Freddy still mansur)" "mansur" "$(q "select owner_tag from drivers where organisation_id='$T' and full_name='Freddy Demo'")"
run "$J/rollback-J05_mansur_tags_and_banking.sql"; eq "rollback-J05 runs" 0 "$RC"
eq "rollback-J05: Freddy + vehicle back to their EXACT prior tags" "$PRE_FREDDY_TAG|$PRE_VEH_TAG" \
  "$(q "select (select coalesce(owner_tag,'-') from drivers where organisation_id='$T' and full_name='Freddy Demo')||'|'||(select coalesce(owner_tag,'-') from vehicles where organisation_id='$T' and registration_number='CA-DEMO-F2')")"
eq "rollback-J05: ALL owner tags (incl. the NULLs J05 filled) restored exactly" "$PRE_TAGS" \
  "$(q "select md5(string_agg(x, '|' order by x)) from (select 'd:'||id||':'||coalesce(owner_tag,'-') x from drivers where organisation_id='$T' union all select 'v:'||id||':'||coalesce(owner_tag,'-') from vehicles where organisation_id='$T') z")"
eq "rollback-J05: every override back to its prior settings (banking-only one too)" "$PRE_OVR_ALL" \
  "$(q "select md5(string_agg(driver_id::text||settings::text, '|' order by driver_id)) from driver_invoice_print_overrides where organisation_id='$T'")"
eq "rollback-J05: no mansur tags left in the target" 0 "$(q "select (select count(*) from drivers where organisation_id='$T' and owner_tag='mansur')+(select count(*) from vehicles where organisation_id='$T' and owner_tag='mansur')")"
eq "rollback-J05: the overrides J05 created are gone, the copied ones kept" "$PRE_OVR" "$(q "select count(*) from driver_invoice_print_overrides where organisation_id='$T'")"
eq "rollback-J05: settings.invoice_print restored to its prior value" "$PRE_PRINT" "$(q "select coalesce(settings->'invoice_print','null'::jsonb)::text from organisations where id='$T'")"
eq "rollback-J05: invoice owner tags back to their prior values (stamped NULLs restored)" "$PRE_INV_TAGS" "$(q "select md5(string_agg(id::text||':'||coalesce(owner_tag,'-'), '|' order by id)) from invoices where organisation_id='$T'")"
eq "rollback-J05: org_invoice_banking(target,'yaseen') back to its prior value" "$PRE_YBANK" "$(q "select coalesce((select banking::text from org_invoice_banking where organisation_id='$T' and owner_tag='yaseen'),'none')")"
eq "rollback-J05: no owners.yaseen company-invoice block left" "f" "$(q "select coalesce(settings->'invoice_print'->'owners'->'yaseen' ? 'company_invoices', false) from organisations where id='$T'")"
eq "rollback-J05: snapshot table dropped once no snapshot rows remain" "t" "$(q "select to_regclass('public.jacobs_j05_snapshot') is null")"
run "$J/rollback-J05_mansur_tags_and_banking.sql"
has "second rollback-J05 is refused (no snapshot)" "no J05 snapshot" "$OUT"

# rollback-J04 guards
run "$J/rollback-J04_activate_memberships.sql" "-c app.jacobs_mode=live -c app.jacobs_email_yaseen=demo-jacobs-yaseen@example.com -c app.jacobs_email_mansur=demo-jacobs-clerk@example.com -c app.jacobs_email_faadiah=demo-jacobs-faadiah@example.com"
has "rollback-J04 live mode refuses without confirmation" "deactivate-live" "$OUT"
run "$J/rollback-J04_activate_memberships.sql" "-c app.jacobs_target_slug=demo-yaseen-org"
has "rollback-J04 refuses a source org (copy provenance guard)" "was not created by copy_orgs_to_jacobs_org" "$OUT"
run "$J/rollback-J04_activate_memberships.sql" "-c app.jacobs_email_mansur=nobody@example.com"
has "rollback-J04 refuses when the e-mails do not match exactly three memberships" "exactly three memberships" "$OUT"
eq "rollback-J04 refusals changed nothing (all three still active)" "active" "$(q "select string_agg(distinct m.status::text,'|') from organisation_members m join auth.users u on u.id=m.user_id where m.organisation_id='$T' and u.email in ('demo-jacobs-yaseen@example.com','demo-jacobs-clerk@example.com','demo-jacobs-faadiah@example.com')")"
run "$J/rollback-J04_activate_memberships.sql"; eq "rollback-J04 runs" 0 "$RC"
eq "rollback-J04: the three logins suspended" "suspended" "$(q "select string_agg(distinct m.status::text,'|') from organisation_members m join auth.users u on u.id=m.user_id where m.organisation_id='$T' and u.email in ('demo-jacobs-yaseen@example.com','demo-jacobs-clerk@example.com','demo-jacobs-faadiah@example.com')")"

# J01 rollback guards (map is non-empty here)
run "$J/rollback-J01_copy_machinery.sql"
has "rollback-J01 refuses: org_copy_map non-empty and no backup" "no backup is declared" "$OUT"
eq "rollback-J01 refusal changed nothing" "5|true" \
  "$(q "select (select count(*) from pg_proc where proname in ('copy_orgs_to_jacobs_org','org_copy_table','org_copy_dedupe','org_copy_dedupe_plain','org_copy_remap'))||'|'||(to_regclass('public.org_copy_map') is not null)")"
q "create table public.org_copy_map_bak as table public.org_copy_map" >/dev/null
run "$J/rollback-J01_copy_machinery.sql" "-c app.org_copy_map_backup=org_copy_map_missing"
has "rollback-J01 refuses a backup table that does not exist" "does not exist" "$OUT"
q "insert into public.org_copy_map_bak select * from (select 'ffffffff-ffff-4fff-8fff-ffffffffffff'::uuid, source_org_id, 'x', source_id, new_id, created_at from org_copy_map limit 1) z" >/dev/null
run "$J/rollback-J01_copy_machinery.sql" "-c app.org_copy_map_backup=org_copy_map_bak"
has "rollback-J01 refuses a backup that differs" "differs from org_copy_map" "$OUT"
q "delete from public.org_copy_map_bak where source_table='x'" >/dev/null

# copy rollback (existing script) then J02 rollback, then J01 rollback with backup
[[ -n "${JACOBS_DRYRUN_DEBUG:-}" ]] && q "select source_table, count(*) from org_copy_map group by 1 order by 1" | sed 's/^/DEBUG map: /'
[[ -n "${JACOBS_DRYRUN_STOP:-}" ]] && { echo "stopping before the copy rollback (JACOBS_DRYRUN_STOP)"; exit 0; }
run "$ROOT/supabase/deferred/jacobs/rollback-jacobs-org-copy.sql"; eq "rollback-jacobs-org-copy removes the Jacobs Org" 0 "$RC"
[[ $RC -ne 0 ]] && echo "$OUT" | tail -5
eq "Jacobs Org gone after copy rollback" 0 "$(q "select count(*) from organisations where slug='jacobs-org'")"
eq "sources unchanged after copy rollback (fingerprint)" "$SRC_FP_BEFORE" "$(srcfp)"
eq "copy rollback: no 00098-00121 rows left for the target; source rows intact" "0|2|3|2|1" \
  "$(q "select (select count(*) from org_vehicle_categories where organisation_id='$T')+(select count(*) from org_invoice_banking where organisation_id='$T')+(select count(*) from incidents where organisation_id='$T')+(select count(*) from gps_points where organisation_id='$T')+(select count(*) from org_settings where organisation_id='$T')||'|'||(select count(*) from org_invoice_banking where organisation_id in ('$O_Y','$O_F'))||'|'||(select count(*) from gps_points where organisation_id in ('$O_Y','$O_F'))||'|'||(select count(*) from incidents where organisation_id in ('$O_Y','$O_F'))||'|'||(select count(*) from geofences where organisation_id in ('$O_Y','$O_F'))")"
run "$J/rollback-J02_demo_wns_seed.sql"; eq "rollback-J02 removes the fixed-ID demo WNS rows" 0 "$RC"
eq "J02 rows gone" "0|0|0" \
  "$(q "select (select count(*) from companies where code='DEMO-WNS')||'|'||(select count(*) from trips where id in ('5eed0000-0000-4000-8000-000000004401','5eed0000-0000-4000-8000-000000004402'))||'|'||(select count(*) from auth.users where id='5eed0000-0000-4000-8000-000000000106')")"
eq "rollback-J02 left the 00090 demo orgs alone" 2 "$(q "select count(*) from organisations where id in ('$O_Y','$O_F')")"
run "$J/rollback-J01_copy_machinery.sql" "-c app.org_copy_map_backup=org_copy_map_bak"; eq "rollback-J01 runs with an identical backup" 0 "$RC"
eq "rollback-J01 dropped the 5 functions (incl. org_copy_dedupe_plain) + org_copy_map; backup kept" "0|false|true" \
  "$(q "select (select count(*) from pg_proc where proname in ('copy_orgs_to_jacobs_org','org_copy_table','org_copy_dedupe','org_copy_dedupe_plain','org_copy_remap'))||'|'||(to_regclass('public.org_copy_map') is not null)||'|'||(to_regclass('public.org_copy_map_bak') is not null)")"
eq "rollback-J01 dropped org_copy_dedupe_plain specifically" 0 "$(q "select count(*) from pg_proc where proname='org_copy_dedupe_plain'")"
eq "rollback-J01 did not touch generate_driver_weekly_invoice" "$GEN_BEFORE" \
  "$(q "select md5(string_agg(pg_get_functiondef(p.oid), '' order by p.proname)) from pg_proc p where p.proname in ('generate_period_invoice','generate_driver_weekly_invoice') and p.pronamespace='public'::regnamespace")"
run "$J/J01_copy_machinery_reinstall.sql"; eq "J01 reinstalls after its rollback" 0 "$RC"
q "drop table public.org_copy_map_bak" >/dev/null
run "$ROOT/supabase/rollback-00125.sql"; eq "rollback-00125 runs clean once no mansur rows exist" 0 "$RC"

# ---------------------------------------------------------------------------
echo
echo "================ Jacobs 3-owner dry run ================"
printf '%s\n' "${ROWS[@]}"
echo "--------------------------------------------------------"
echo "passed: $PASS   failed: $FAIL"
echo "(database $DB is dropped on exit)"
[[ $FAIL -eq 0 ]]
