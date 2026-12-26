#!/usr/bin/env bash
# =============================================================================
# GoOps v2 release: fresh-DB run (GO.md step 8)
# =============================================================================
# LOCAL THROWAWAY POSTGRES ONLY. Never point this at a remote database.
#  1. Empty DB -> auth/storage stubs -> every file in supabase/migrations in
#     numeric order with ON_ERROR_STOP (scripts/local-db/bootstrap-native.sh).
#  2. Asserts every release migration is in the folder and was applied.
#  3. Runs the release DB tests (each re-bootstraps the same fresh DB) and
#     prints a pass/fail table.
# Usage: bash scripts/local-db/run-release-fresh.sh
# Exit:  0 when the bootstrap and every listed test pass.
# =============================================================================
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
LOG="$(mktemp -d)"
export WORKOPS_AUDIT_PG_PORT=5432

RELEASE_MIGRATIONS=(00073 00074 00075 00076a 00076b 00078 00082 00083 00088 00088b 00097 00098 00099 00101 00106 00107 00108 00109 00110 00111 00112 00113 00114 00115 00116)
RELEASE_TESTS=(
  test:fuel-option-b
  test:void-regenerate-00097
  test:migration-00076a
  test:finance-00081
  test:driver-invoice-override-00106
  test:staff-waybill-billing
  test:employees-attendance-rls
  test:gps-ingest-00112
  test:driver-trip-privacy-rls
  test:company-portal-rls
  test:maintenance-rls
  test:maintenance-rpc
  test:maintenance-final-lock
  test:maintenance-attachment-rpc
  test:maintenance-intervals
  test:employees-admin-manager
)

declare -a ROWS=()
FAILED=0
row() { ROWS+=("| $1 | $2 | $3 |"); [[ "$2" == PASS ]] || FAILED=1; }

if bash "$ROOT/scripts/local-db/bootstrap-native.sh" > "$LOG/bootstrap.log" 2>&1; then
  applied=$(grep -cE '^Applying [0-9]+[a-z]?_.*\.sql\.\.\.$' "$LOG/bootstrap.log")
  total=$(ls "$ROOT"/supabase/migrations/*.sql | wc -l)
  row "fresh bootstrap (numeric order, ON_ERROR_STOP)" PASS "$applied of $total migrations applied"
  [[ "$applied" == "$total" ]] || row "every migration applied" FAIL "$applied of $total"
else
  row "fresh bootstrap (numeric order, ON_ERROR_STOP)" FAIL "see $LOG/bootstrap.log"
fi

for m in "${RELEASE_MIGRATIONS[@]}"; do
  if grep -q "^Applying ${m}_" "$LOG/bootstrap.log"; then
    row "release migration $m" PASS "applied"
  else
    row "release migration $m" FAIL "missing from the fresh run"
  fi
done

for t in "${RELEASE_TESTS[@]}"; do
  if (cd "$ROOT" && npm run -s "$t") > "$LOG/$t.log" 2>&1; then
    row "$t" PASS "$(grep -c '^PASS' "$LOG/$t.log") PASS lines"
  else
    row "$t" FAIL "$(grep -m1 -E '^FAIL|ERROR' "$LOG/$t.log" | cut -c1-120)"
  fi
done

echo
echo "Fresh-DB run (logs: $LOG)"
echo "| Check | Result | Detail |"
echo "|---|---|---|"
printf '%s\n' "${ROWS[@]}"
exit "$FAILED"
