#!/usr/bin/env bash
# =============================================================================
# GoOps v2 release: live-shaped run (GO.md step 8)
# =============================================================================
# LOCAL THROWAWAY POSTGRES ONLY. Never point this at a remote database.
#
#  1. Baseline = live today = origin/main c9d4db2 (no 00106): every file in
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
# Usage: bash scripts/local-db/run-release-live-shaped.sh
# Env:   LIVE_SHAPED_DB (default workops_live_shaped), BASELINE_REF (default origin/main)
# Exit:  0 when every check passes.
# =============================================================================
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
DB="${LIVE_SHAPED_DB:-workops_live_shaped}"
REF="${BASELINE_REF:-origin/main}"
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
)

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
git -C "$ROOT" fetch -q origin main || echo "warning: could not fetch origin/main, using the local ref" >&2
mkdir -p "$WORK/base"
while read -r f; do
  git -C "$ROOT" show "$REF:$f" > "$WORK/base/$(basename "$f")"
done < <(git -C "$ROOT" ls-tree --name-only "$REF" supabase/migrations/ | grep '\.sql$')
if [[ -f "$WORK/base/00106_driver_invoice_print_override.sql" ]]; then
  echo "Baseline $REF already has 00106; live does not. Set BASELINE_REF to c9d4db2." >&2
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
check "seed: 3 orgs / 13 profiles / 45 trips / 4 fill-ups / 4 invoices" "3/13/45/4/4" \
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

MONEY0="$(money)"
WEEK_C0="$(regen 2026-10-19 2026-10-26)"
check "baseline: week C period invoice = 15 trips x R450 + 4 legacy fill-ups" "12031.91/19" "$WEEK_C0"
WEEK_A0="$(regen 2026-10-05 2026-10-12)"
check "baseline: week A cannot be regenerated (void invoice still holds its trips)" "blocked" \
  "$([[ "$WEEK_A0" == *"duplicate key"* || "$WEEK_A0" == *"unique"* ]] && echo blocked || echo "$WEEK_A0")"
check "baseline: sync_staff_trip_invoice_line service_role only (00105)" "false/false/true" "$(sync_grants)"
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
      check "00107: the 4 legacy fill-ups are priced (legacy), money unchanged" "4" \
        "$(Q "select count(*) from fuel_fillups where price_source = 'legacy' and (unit_price is not null or total_amount is not null)")"
      ;;
    00108_*)
      check "00108: week C regenerated matches the pre-release snapshot to the cent" "$WEEK_C0" "$(regen 2026-10-19 2026-10-26)"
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
