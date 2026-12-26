#!/usr/bin/env bash
# =============================================================================
# GoOps v2 release: live-shaped run (GO.md step 8)
# =============================================================================
# LOCAL THROWAWAY POSTGRES ONLY. Never point this at a remote database.
#
#  1. Baseline = live as GO.md defines it = main c9d4db2 (no 00099, no 00106): every file in
#     main's supabase/migrations (00001-00070 as main, 00077, 00079-00081,
#     00084-00087, 00103-00105), taken with `git show origin/main:...`, plus
#     scripts/local-db/drift-invoice-one-per-driver-week.sql (live index drift).
#     Default privileges mimic hosted Supabase (new tables/functions granted to
#     anon, authenticated, service_role) so revokes behave as on live.
#  2. Seed tests/db/fixtures/live-shaped-seed.sql (fake data only).
#  3. Snapshot: money fingerprint (invoice totals, line amounts, fuel money),
#     the week-C period invoice total (generated in a rolled-back
#     transaction) and the catalog fingerprint (scripts/local-db/catalog-fingerprint.sql).
#  4. Apply the release migrations SINGLY in the LIVE ORDER, with checks after
#     each one.
#  5. Reverse chain: the rollbacks in reverse order; the catalog fingerprint
#     must equal the baseline except the intended differences listed below.
#
# Two baseline modes (BASELINE_REF):
#   c9d4db2 (default): live as GO.md first defined it, no 00099, no 00106. The live order
#       starts with 00099 and 00106 and the reverse chain rolls them back too.
#   c613792: live as of 11 Dec 2026 (main with 00099 and 00106 already applied). The live order
#       does NOT include 00099 or 00106, and the reverse chain stops before them
#       (never run rollback-00099 or rollback-00106: both are live independently of this
#       release). The reverse chain is compared with the c613792 baseline fingerprint.
#
# Usage: bash scripts/local-db/run-release-live-shaped.sh
#        BASELINE_REF=c613792 bash scripts/local-db/run-release-live-shaped.sh
# Env:   LIVE_SHAPED_DB (default workops_live_shaped), BASELINE_REF (c9d4db2 or c613792)
# Exit:  0 when every check passes.
# =============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DB="${LIVE_SHAPED_DB:-workops_live_shaped}"
# Default = the live state GO.md first named (main c9d4db2, no 00099, no 00106).
# BASELINE_REF=c613792 = live as of 11 Dec 2026 (00099 and 00106 already applied); see the
# release notes, Open question 20.
REF="${BASELINE_REF:-c9d4db2}"
case "$REF" in
  c9d4db2*) MODE=old ;;
  c613792*) MODE=today ;;
  *) echo "BASELINE_REF must be c9d4db2 or c613792" >&2; exit 2 ;;
esac
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

LIVE_ORDER=(
  00099_security_privilege_and_billing
  00106_driver_invoice_print_override
  00076a_goops_entitlements
  00088_owner_and_audit_columns
  00097_void_release_trip_ids
  00101_period_invoice_owner_stamp
  00107_fuel_slips
  00108_period_invoice_fuel_skip_unpriced
  00109_employees_select_restrict
  00110_attendance_events_restrict
  00111_invoice_sync_skip_void
  00112_gps_ingest_geofence_switch
  00115_employees_admin_manager_only
  # Maintenance (restored into release 1 in Pass B). None of these is on live
  # yet, they sort before 00103-00106 numerically but are applied AFTER the
  # rest on live. Order = dependency order: schema -> RPCs -> storage -> bill
  # delete -> locks -> intervals -> audit trigger (needs 00088) -> plan rows
  # (need 00076a + the schema).
  00073_maintenance_schema
  00074_maintenance_rpcs
  00075_maintenance_storage
  00078_delete_workshop_bill
  00082_delete_workshop_bill_supplier_audit
  00083_workshop_bill_final_lock
  00098_maintenance_intervals
  00113_maintenance_intervals_entitlement
  00114_maintenance_interval_guard_search_path
  00116_maintenance_org_entitled_member_gate
  00088b_workshop_bills_audit
  00076b_goops_entitlements_maintenance
)

if [[ "$MODE" == today ]]; then
  # 00099 and 00106 are already in the baseline (applied on live on 10 and 11 Dec).
  LIVE_ORDER=("${LIVE_ORDER[@]:2}")
fi

# Intended catalog differences after the full rollback chain. Empty: every
# rollback removes what its migration added (verified by this run). Add a
# grep -E pattern here only with an explanation in the release notes.
INTENDED_DIFF=()

P() { sudo -u postgres psql -q -d "$DB" -v ON_ERROR_STOP=1 "$@"; }
Q() { sudo -u postgres psql -q -d "$DB" -v ON_ERROR_STOP=1 -Atc "$1" | tail -n 1; }

declare -a RESULTS=()
FAILED=0
check() { # name, expected, actual
  if [[ "$2" == "$3" ]]; then
    RESULTS+=("PASS | $1")
  else
    RESULTS+=("FAIL | $1 (expected [$2], got [$3])")
    FAILED=1
  fi
}

if [[ "$DB" == *"fyx"* || "$DB" == *"afeeq"* || "$DB" == *"tggx"* || -n "${PGHOST_REMOTE:-}" ]]; then
  echo "Refusing: local throwaway database only" >&2
  exit 2
fi

# ---------------------------------------------------------------------------
# 1. Baseline
# ---------------------------------------------------------------------------
git -C "$ROOT" cat-file -e "$REF^{commit}" 2>/dev/null || git -C "$ROOT" fetch -q origin main || echo "warning: could not fetch origin/main" >&2
mkdir -p "$WORK/base"
while read -r f; do
  git -C "$ROOT" show "$REF:$f" > "$WORK/base/$(basename "$f")"
done < <(git -C "$ROOT" ls-tree --name-only "$REF" supabase/migrations/ | grep '\.sql$')
has_99_106=0
[[ -f "$WORK/base/00099_security_privilege_and_billing.sql" && -f "$WORK/base/00106_driver_invoice_print_override.sql" ]] && has_99_106=1
if [[ "$MODE" == old && -n "$(ls "$WORK"/base/00099_* "$WORK"/base/00106_* 2>/dev/null)" ]]; then
  echo "Baseline $REF already has 00099 or 00106; use BASELINE_REF=c613792 for live-as-today." >&2
  exit 2
fi
if [[ "$MODE" == today && "$has_99_106" != 1 ]]; then
  echo "Baseline $REF must contain 00099 and 00106 (live as of 11 Dec 2026)." >&2
  exit 2
fi

sudo -u postgres psql -q -v ON_ERROR_STOP=1 \
  -c "select pg_terminate_backend(pid) from pg_stat_activity where datname = '$DB' and pid <> pg_backend_pid();" \
  -c "drop database if exists $DB" -c "create database $DB" >/dev/null
P -c "alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
      alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
      alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;"
P < "$ROOT/scripts/local-db/auth-stub.sql" >/dev/null
P < "$ROOT/scripts/local-db/storage-stub.sql" >/dev/null
P -c "alter database $DB set search_path to public, extensions, storage, auth;"
n=0
for f in $(ls "$WORK"/base/*.sql | sort); do
  P < "$f" >/dev/null 2>"$WORK/err" || { echo "Baseline migration failed: $(basename "$f")"; cat "$WORK/err"; exit 1; }
  n=$((n + 1))
done
P < "$ROOT/scripts/local-db/drift-invoice-one-per-driver-week.sql" >/dev/null
check "baseline: $n migrations from $REF + live index drift" "ok" "ok"

# ---------------------------------------------------------------------------
# 2. Seed
# ---------------------------------------------------------------------------
P < "$ROOT/tests/db/fixtures/live-shaped-seed.sql" >/dev/null
check "seed: 3 orgs / 13 profiles / 45 trips / 8 fill-ups (5 priced + 3 unpriced) / 4 invoices" "3/13/45/8/4" \
  "$(Q "select (select count(*) from organisations where slug like 'example-%') || '/' || (select count(*) from profiles where email like '%@liveshaped.example.com') || '/' || (select count(*) from trips) || '/' || (select count(*) from fuel_fillups) || '/' || (select count(*) from invoices)")"

# ---------------------------------------------------------------------------
# 3. Snapshots
# ---------------------------------------------------------------------------
ORG=1e5e0000-0000-4000-8000-000000000002
CO1=1e5e0000-0000-4000-8000-000000000201
ADMIN=1e5e0000-0000-4000-8000-000000000013
INV_VOID=1e5e0000-0000-4000-8000-000000000601

money() {
  Q "select md5(
       (select string_agg(id || ':' || status || ':' || coalesce(subtotal, 0) || ':' || coalesce(total, 0), ',' order by id) from invoices) ||
       (select string_agg(id || ':' || coalesce(amount, 0) || ':' || coalesce(unit_price, 0) || ':' || coalesce(quantity, 0), ',' order by id) from invoice_lines) ||
       (select string_agg(id || ':' || coalesce(unit_price, -1) || ':' || coalesce(total_amount, -1), ',' order by id) from fuel_fillups))"
}
# Generate a company period invoice as the org admin inside a transaction
# that is rolled back; prints "total/lines" or the error.
regen() { # period_start period_end
  local out
  out="$(sudo -u postgres psql -q -d "$DB" -v ON_ERROR_STOP=1 -At 2>&1 <<SQL || true
begin;
set local request.jwt.claim.sub = '$ADMIN';
create temporary table regen_out on commit drop as
  select i.id from public.generate_period_invoice('$ORG'::uuid, '$CO1'::uuid, date '$1', date '$2') i;
select i.total || '/' || (select count(*) from invoice_lines l where l.invoice_id = i.id)
from invoices i join regen_out r on r.id = i.id;
rollback;
SQL
)"
  if grep -q '^ERROR' <<<"$out"; then grep -m1 '^ERROR' <<<"$out"; else grep -v '^\(BEGIN\|ROLLBACK\|SET\)$' <<<"$out" | tail -n 1; fi
}
sync_grants() {
  Q "select has_function_privilege('authenticated', 'public.sync_staff_trip_invoice_line(uuid, boolean)', 'execute') || '/' ||
            has_function_privilege('anon', 'public.sync_staff_trip_invoice_line(uuid, boolean)', 'execute') || '/' ||
            has_function_privilege('service_role', 'public.sync_staff_trip_invoice_line(uuid, boolean)', 'execute')"
}

LEGACY_IDS="'1e5e0000-0000-4000-8000-000000000701','1e5e0000-0000-4000-8000-000000000702','1e5e0000-0000-4000-8000-000000000703','1e5e0000-0000-4000-8000-000000000704','1e5e0000-0000-4000-8000-000000000705'"
UNPRICED_IDS="'1e5e0000-0000-4000-8000-000000000711','1e5e0000-0000-4000-8000-000000000712','1e5e0000-0000-4000-8000-000000000713'"
legacy_rows() { # every column the release does not add, for the 5 legacy priced rows
  Q "select md5(string_agg(f.id || ':' || f.vehicle_id || ':' || coalesce(f.driver_id::text, '') || ':' || coalesce(f.company_id::text, '') || ':' || f.filled_at || ':' || f.odometer_km || ':' || f.litres || ':' || coalesce(f.unit_price, -1) || ':' || coalesce(f.total_amount, -1) || ':' || coalesce(f.deleted_at::text, ''), ',' order by f.id)) from fuel_fillups f where f.id in ($LEGACY_IDS)"
}
unpriced_rows() { # the 3 pre-release unpriced rows as written before the release
  Q "select md5(string_agg(f.id || ':' || f.vehicle_id || ':' || coalesce(f.driver_id::text, '') || ':' || coalesce(f.company_id::text, '') || ':' || f.filled_at || ':' || f.odometer_km || ':' || f.litres || ':' || coalesce(f.created_by::text, ''), ',' order by f.id)) from fuel_fillups f where f.id in ($UNPRICED_IDS)"
}
# New fill-up with no photo, as driver 1 (authenticated role, own login), in a
# transaction that is rolled back; prints price_status/unit_price/total_amount/has_slip.
log_no_photo_as_driver() {
  local out
  out="$(sudo -u postgres psql -q -d "$DB" -v ON_ERROR_STOP=1 -At 2>&1 <<SQL || true
begin;
set local role authenticated;
set local request.jwt.claim.sub = '1e5e0000-0000-4000-8000-000000000021';
create temporary table nophoto_out on commit drop as
  select * from public.log_fuel_fillup('$ORG'::uuid, '1e5e0000-0000-4000-8000-000000000304'::uuid, 60000, 40, null, null,
    timestamptz '2026-12-01 08:00+02', null, 'Example Station', null, null, null);
select price_status || '/' || coalesce(unit_price::text, 'null') || '/' || coalesce(total_amount::text, 'null') || '/' || (slip_photo_path is not null)::text
from nophoto_out;
rollback;
SQL
)"
  if grep -q '^ERROR' <<<"$out"; then grep -m1 '^ERROR' <<<"$out"; else grep -v '^\(BEGIN\|ROLLBACK\|SET\)$' <<<"$out" | tail -n 1; fi
}
# Checklist as the org admin: reasons of the 3 pre-release unpriced rows.
checklist_reasons() {
  Q "begin; set local role authenticated; set local request.jwt.claim.sub = '1e5e0000-0000-4000-8000-000000000013'; select string_agg(reason, ',' order by fillup_id) from public.list_unpriced_fuel_fillups('$ORG'::uuid, null, null) where fillup_id in ($UNPRICED_IDS); rollback;"
}
stored_fuel_line() { # the one stored (non-zero) fuel invoice line seeded on the issued invoice
  Q "select md5(l.id || ':' || l.invoice_id || ':' || l.fuel_fillup_id || ':' || l.description || ':' || l.quantity || ':' || l.unit_price || ':' || l.amount) from invoice_lines l where l.id = '1e5e0000-0000-4000-8000-000000000721'"
}
fuel_r0_lines() {
  Q "select count(*) from invoice_lines where fuel_fillup_id is not null and coalesce(amount, 0) = 0"
}
maint_grants() { # anon privileges / authenticated write privileges on the 4 maintenance tables
  Q "select (select count(*) from (values ('suppliers'),('maintenance_categories'),('workshop_bills'),('workshop_bill_lines')) t(n), unnest(array['select','insert','update','delete']) p
             where has_table_privilege('anon', 'public.' || t.n, p))
          || '/' ||
          (select count(*) from (values ('suppliers'),('maintenance_categories'),('workshop_bills'),('workshop_bill_lines')) t(n), unnest(array['insert','update','delete']) p
             where has_table_privilege('authenticated', 'public.' || t.n, p))"
}
MONEY0="$(money)"
WEEK_C0="$(regen 2026-10-19 2026-10-26)"
check "baseline: week C period invoice = 15 trips x R450 + 4 legacy fill-ups" "12031.91/19" "$WEEK_C0"
WEEK_A0="$(regen 2026-10-05 2026-10-12)"
check "baseline: week A cannot be regenerated (void invoice still holds its trips)" "blocked" \
  "$([[ "$WEEK_A0" == *"duplicate key"* || "$WEEK_A0" == *"unique"* ]] && echo blocked || echo "$WEEK_A0")"
check "baseline: sync_staff_trip_invoice_line service_role only (00105)" "false/false/true" "$(sync_grants)"
LEGACY0="$(legacy_rows)"
STORED_FUEL0="$(stored_fuel_line)"
check "baseline: 1 stored fuel invoice line, non-zero (live has 4, none R0)" "1/1000.00" \
  "$(Q "select count(*) || '/' || max(amount) from invoice_lines where fuel_fillup_id is not null and amount <> 0")"
UNPRICED0="$(unpriced_rows)"
check "baseline: the 3 unpriced driver fill-ups exist (driver_id set, created by the driver, 2 with company null)" "3/3/2" \
  "$(Q "select count(*) || '/' || count(created_by) || '/' || count(*) filter (where company_id is null) from fuel_fillups where id in ($UNPRICED_IDS) and driver_id is not null")"
check "baseline: week D (Client One, unpriced fill-up only) already bills an R0 fuel line (the bug 00108 fixes)" "0.00/1" "$(regen 2026-10-26 2026-11-02)"
sudo -u postgres psql -q -d "$DB" -Atq < "$ROOT/scripts/local-db/catalog-fingerprint.sql" > "$WORK/fp-base.txt"

# ---------------------------------------------------------------------------
# 4. Live order, singly, checks after each
# ---------------------------------------------------------------------------
for m in "${LIVE_ORDER[@]}"; do
  f="$ROOT/supabase/migrations/$m.sql"
  if P < "$f" >/dev/null 2>"$WORK/err"; then
    check "apply $m" "ok" "ok"
  else
    check "apply $m" "ok" "$(grep -m1 ERROR "$WORK/err")"
    break
  fi
  check "$m: no money change (invoices, lines, fuel)" "$MONEY0" "$(money)"
  check "$m: sync_staff_trip_invoice_line still service_role only" "false/false/true" "$(sync_grants)"
  case "$m" in
    00097_*)
      check "00097: void invoice released its 15 trips" "0/15" \
        "$(Q "select count(trip_id) || '/' || count(voided_trip_id) from invoice_lines where invoice_id = '$INV_VOID'")"
      check "00097: week A regenerates to the void invoice total" "6750.00/15" "$(regen 2026-10-05 2026-10-12)"
      ;;
    00107_*)
      check "00107: the 5 legacy fill-ups are priced (legacy), money unchanged" "5" \
        "$(Q "select count(*) from fuel_fillups where price_source = 'legacy' and (unit_price is not null or total_amount is not null)")"
      check "00107: the 3 pre-release unpriced rows still exist, unchanged" "$UNPRICED0" "$(unpriced_rows)"
      check "00107: they are needs_price, no money, no photo, not reviewed" "3/3/0" \
        "$(Q "select count(*) || '/' || count(*) filter (where price_status = 'needs_price' and unit_price is null and total_amount is null and slip_photo_path is null and reviewed_at is null) || '/' || count(*) filter (where price_source is not null) from fuel_fillups where id in ($UNPRICED_IDS)")"
      check "00107: the 5 legacy priced rows are unchanged" "$LEGACY0" "$(legacy_rows)"
      check "00107: a NEW fill-up with no photo is accepted (driver, vehicle with no company)" "needs_price/null/null/false" "$(log_no_photo_as_driver)"
      ;;
    00108_*)
      check "00108: week C regenerated matches the pre-release snapshot to the cent" "$WEEK_C0" "$(regen 2026-10-19 2026-10-26)"
      ;;
    00073_*)
      check "00073: anon has no access to the maintenance tables; authenticated has no write" "0/0" "$(maint_grants)"
      ;;
    00098_*)
      check "00098: anon has no access to maintenance_intervals" "f" \
        "$(Q "select has_table_privilege('anon', 'public.maintenance_intervals', 'select')")"
      ;;
    00076b_*)
      check "00076b: maintenance on growth and scale only" "growth,scale" \
        "$(Q "select string_agg(p.code, ',' order by p.code) from public.module_entitlements e join public.plans p on p.id = e.plan_id where e.module_key = 'maintenance'")"
      ;;
    00109_*)
      check "00109: employees SELECT no longer open to drivers" "0" \
        "$(Q "begin; set local role authenticated; set local request.jwt.claim.sub = '1e5e0000-0000-4000-8000-000000000021'; select count(*) from employees; rollback;" )"
      ;;
  esac
done

check "end state: week C = pre-release snapshot" "$WEEK_C0" "$(regen 2026-10-19 2026-10-26)"
check "end state: week A regenerates (void released)" "6750.00/15" "$(regen 2026-10-05 2026-10-12)"
check "end state: no money change" "$MONEY0" "$(money)"
check "end state: the 3 pre-release unpriced fill-ups still exist, unchanged" "$UNPRICED0" "$(unpriced_rows)"
check "end state: they are needs_price with reviewed_at null" "3" \
  "$(Q "select count(*) from fuel_fillups where id in ($UNPRICED_IDS) and price_status = 'needs_price' and reviewed_at is null")"
check "end state: they are on the checklist with reason no_slip_photo" "no_slip_photo,no_slip_photo,no_slip_photo" "$(checklist_reasons)"
check "end state: week D (Client One, unpriced fill-up only) has no R0 line" "0.00/0" "$(regen 2026-10-26 2026-11-02)"
check "end state: no R0 fuel invoice line anywhere" "0" "$(fuel_r0_lines)"
check "end state: the 5 legacy priced rows are unchanged" "$LEGACY0" "$(legacy_rows)"
check "end state: the stored fuel invoice line (week B, R1000.00) is unchanged" "$STORED_FUEL0" "$(stored_fuel_line)"
check "end state: a new fill-up with no photo is accepted" "needs_price/null/null/false" "$(log_no_photo_as_driver)"

# ---------------------------------------------------------------------------
# 5. Reverse chain
# ---------------------------------------------------------------------------
for (( i=${#LIVE_ORDER[@]}-1; i>=0; i-- )); do
  num="${LIVE_ORDER[$i]%%_*}"
  rb="$ROOT/supabase/rollback-$num.sql"
  if P < "$rb" >/dev/null 2>"$WORK/err"; then
    check "rollback $num" "ok" "ok"
  else
    check "rollback $num" "ok" "$(grep -m1 ERROR "$WORK/err")"
  fi
done
sudo -u postgres psql -q -d "$DB" -Atq < "$ROOT/scripts/local-db/catalog-fingerprint.sql" > "$WORK/fp-after.txt"
diff "$WORK/fp-base.txt" "$WORK/fp-after.txt" | grep '^[<>]' > "$WORK/fp-diff.txt" || true
if (( ${#INTENDED_DIFF[@]} )); then pattern="$(IFS='|'; echo "${INTENDED_DIFF[*]}")"; else pattern='^$never^'; fi
grep -Ev "$pattern" "$WORK/fp-diff.txt" > "$WORK/fp-unexpected.txt" || true
check "reverse chain: catalog equals baseline except intended differences" "0" "$(wc -l < "$WORK/fp-unexpected.txt" | tr -d ' ')"
check "reverse chain: no money change" "$MONEY0" "$(money)"
check "reverse chain: week C still = snapshot" "$WEEK_C0" "$(regen 2026-10-19 2026-10-26)"

echo
echo "Live-shaped run (db=$DB, baseline=$REF)"
echo "| Result | Check |"
echo "|---|---|"
for r in "${RESULTS[@]}"; do echo "| ${r%% | *} | ${r#* | } |"; done
echo
echo "Catalog differences after the reverse chain: $(wc -l < "$WORK/fp-diff.txt" | tr -d ' ') line(s) (intended: ${#INTENDED_DIFF[@]} pattern(s))"
if [[ -s "$WORK/fp-unexpected.txt" ]]; then
  echo "UNEXPECTED catalog differences:"
  sed 's/^/  /' "$WORK/fp-unexpected.txt"
fi
exit "$FAILED"
