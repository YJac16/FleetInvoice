#!/usr/bin/env bash
# 00099 (platform-owner self-grant fix) against local Postgres only.
# Pre-state = every migration EXCEPT 00099 (equals live's schema state); the
# test then applies 00099 alone, last, after bootstrap's broad GRANT.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
export WORKOPS_SKIP_MIGRATION_PREFIX=00099
bash "$ROOT/scripts/local-db/bootstrap-native.sh" >/dev/null
node "$ROOT/tests/db/migration-00099-self-grant.test.mjs"
