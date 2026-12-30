#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PORT="${WORKOPS_AUDIT_PG_PORT:-54322}"

if ! command -v psql >/dev/null; then
  echo "PostgreSQL client not found" >&2
  exit 1
fi

# Ensure cluster is running (Ubuntu package install).
if command -v pg_ctlcluster >/dev/null; then
  sudo pg_ctlcluster 16 main start 2>/dev/null || true
fi

export PGHOST=127.0.0.1
export PGPORT="$PORT"

# Dedicated database for audit/compliance tests (does not touch system DBs).
sudo -u postgres psql -v ON_ERROR_STOP=1 <<SQL
SELECT pg_terminate_backend(pid)
FROM pg_stat_activity
WHERE datname = 'workops_audit' AND pid <> pg_backend_pid();
DROP DATABASE IF EXISTS workops_audit;
CREATE DATABASE workops_audit OWNER postgres;
SQL

# Listen on custom port via unix socket + port forwarding is awkward; use default 5432
# unless PGPORT is already configured. For cloud VM we use default 5432.
if [[ "$PORT" != "5432" ]]; then
  echo "Note: native bootstrap uses port 5432 (set WORKOPS_AUDIT_PG_PORT=5432)" >&2
  PORT=5432
  export PGPORT=5432
fi

echo "Applying auth stub..."
sudo -u postgres psql -d workops_audit -v ON_ERROR_STOP=1 -f "$ROOT/scripts/local-db/auth-stub.sql"

echo "Applying storage stub..."
sudo -u postgres psql -d workops_audit -v ON_ERROR_STOP=1 -f "$ROOT/scripts/local-db/storage-stub.sql"

sudo -u postgres psql -d workops_audit -v ON_ERROR_STOP=1 -c \
  "ALTER DATABASE workops_audit SET search_path TO public, extensions, storage, auth;"

for f in $(ls "$ROOT"/supabase/migrations/*.sql | sort); do
  base=$(basename "$f")
  if [[ -n "${WORKOPS_SKIP_MIGRATION_PREFIX:-}" && "$base" == "${WORKOPS_SKIP_MIGRATION_PREFIX}"* ]]; then
    echo "Skipping $base (WORKOPS_SKIP_MIGRATION_PREFIX)..."
    continue
  fi
  if [[ -n "${WORKOPS_EXTRA_SKIP_MIGRATIONS:-}" && " ${WORKOPS_EXTRA_SKIP_MIGRATIONS} " == *" ${base} "* ]]; then
    echo "Skipping $base (WORKOPS_EXTRA_SKIP_MIGRATIONS)..."
    continue
  fi
  echo "Applying $base..."
  sudo -u postgres psql -d workops_audit -v ON_ERROR_STOP=1 -f "$f"
done

if [[ -f "$ROOT/scripts/local-db/00028_second_user_org_bootstrap.sql" ]]; then
  echo "Applying 00028..."
  sudo -u postgres psql -d workops_audit -v ON_ERROR_STOP=1 \
    -f "$ROOT/scripts/local-db/00028_second_user_org_bootstrap.sql"
fi

echo "Seeding audit fixtures..."
sudo -u postgres psql -d workops_audit -v ON_ERROR_STOP=1 -f "$ROOT/scripts/local-db/seed-audit-fixtures.sql"

if [[ -f "$ROOT/scripts/local-db/seed-compliance-test-fixtures.sql" ]]; then
  echo "Seeding compliance test fixtures..."
  sudo -u postgres psql -d workops_audit -v ON_ERROR_STOP=1 \
    -f "$ROOT/scripts/local-db/seed-compliance-test-fixtures.sql"
fi

# Record column-only SELECT ACLs (00079 trips, 00086 fuel_fillups) before the
# broad grant below re-opens those tables; restored at the end of this script.
echo "Snapshotting column-level SELECT ACLs..."
sudo -u postgres psql -d workops_audit -v ON_ERROR_STOP=1 \
  -f "$ROOT/scripts/local-db/column-acl-snapshot.sql"

sudo -u postgres psql -d workops_audit -v ON_ERROR_STOP=1 <<'SQL'
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'audit_rls') THEN
    CREATE ROLE audit_rls LOGIN PASSWORD 'audit_rls_test' NOBYPASSRLS;
    GRANT USAGE ON SCHEMA public TO audit_rls;
  END IF;
  ALTER ROLE audit_rls WITH PASSWORD 'audit_rls_test';
  GRANT authenticated TO audit_rls;
  GRANT USAGE ON SCHEMA public TO authenticated, anon, service_role;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
  GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO authenticated;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO authenticated;
  -- Service-role-only crons (migrations revoke these; bootstrap broad grant must not reopen)
  REVOKE EXECUTE ON FUNCTION public.enqueue_compliance_expiry_alerts() FROM PUBLIC, authenticated;
  REVOKE EXECUTE ON FUNCTION public.enqueue_compliance_renewals_digests(integer) FROM PUBLIC, authenticated;
  GRANT EXECUTE ON FUNCTION public.enqueue_compliance_expiry_alerts() TO service_role;
  GRANT EXECUTE ON FUNCTION public.enqueue_compliance_renewals_digests(integer) TO service_role;
  -- 00034 security definer RPCs (bootstrap broad grant must not reopen anon/public)
  REVOKE EXECUTE ON FUNCTION public.driver_serves_company(uuid, uuid, integer) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.driver_serves_company(uuid, uuid, integer) TO authenticated;
  REVOKE EXECUTE ON FUNCTION public.vehicle_in_company_scope(uuid, uuid) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.vehicle_in_company_scope(uuid, uuid) TO authenticated;
  REVOKE EXECUTE ON FUNCTION public.assign_vehicle_to_driver(uuid, uuid) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.assign_vehicle_to_driver(uuid, uuid) TO authenticated;
  REVOKE EXECUTE ON FUNCTION public.unassign_vehicle(uuid) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.unassign_vehicle(uuid) TO authenticated;
  REVOKE EXECUTE ON FUNCTION public.get_trip_driver_names(uuid[]) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.get_trip_driver_names(uuid[]) TO authenticated;
  REVOKE EXECUTE ON FUNCTION public.mark_admin_notification_read(uuid) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.mark_admin_notification_read(uuid) TO authenticated;
  REVOKE EXECUTE ON FUNCTION public.register_compliance_document(
    uuid, uuid, text, uuid, text, text, text, text, text, integer, text, text, text
  ) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.register_compliance_document(
    uuid, uuid, text, uuid, text, text, text, text, text, integer, text, text, text
  ) TO service_role;
  REVOKE EXECUTE ON FUNCTION public.soft_delete_compliance_document(uuid, uuid, text, uuid)
    FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.soft_delete_compliance_document(uuid, uuid, text, uuid)
    TO service_role;
  REVOKE EXECUTE ON FUNCTION public.consume_compliance_scan_quota(uuid, integer)
    FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.consume_compliance_scan_quota(uuid, integer) TO service_role;
  REVOKE EXECUTE ON FUNCTION public.write_audit_log(uuid, text, text, uuid, jsonb, uuid)
    FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.write_audit_log(uuid, text, text, uuid, jsonb, uuid) TO service_role;
  REVOKE EXECUTE ON FUNCTION public.save_driver_capture(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
  REVOKE EXECUTE ON FUNCTION public.save_vehicle_capture(uuid, uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.save_driver_capture(uuid, uuid, uuid, jsonb) TO service_role;
  GRANT EXECUTE ON FUNCTION public.save_vehicle_capture(uuid, uuid, uuid, jsonb) TO service_role;
  REVOKE EXECUTE ON FUNCTION public.import_drivers_capture(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
  REVOKE EXECUTE ON FUNCTION public.import_vehicles_capture(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.import_drivers_capture(uuid, uuid, jsonb) TO service_role;
  GRANT EXECUTE ON FUNCTION public.import_vehicles_capture(uuid, uuid, jsonb) TO service_role;
  REVOKE EXECUTE ON FUNCTION public.soft_delete_driver(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
  REVOKE EXECUTE ON FUNCTION public.restore_driver(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
  REVOKE EXECUTE ON FUNCTION public.soft_delete_vehicle(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
  REVOKE EXECUTE ON FUNCTION public.restore_vehicle(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.soft_delete_driver(uuid, uuid, uuid) TO service_role;
  GRANT EXECUTE ON FUNCTION public.restore_driver(uuid, uuid, uuid) TO service_role;
  GRANT EXECUTE ON FUNCTION public.soft_delete_vehicle(uuid, uuid, uuid) TO service_role;
  GRANT EXECUTE ON FUNCTION public.restore_vehicle(uuid, uuid, uuid) TO service_role;
  -- 00091 org copy is service-role only (bootstrap broad grant must not reopen it)
  IF to_regprocedure('public.copy_orgs_to_jacobs_org(uuid[], text, text, uuid)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.copy_orgs_to_jacobs_org(uuid[], text, text, uuid) FROM PUBLIC, anon, authenticated;
    REVOKE ALL ON FUNCTION public.org_copy_table(uuid, uuid[], uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
    REVOKE ALL ON FUNCTION public.org_copy_dedupe(uuid, uuid[], text, text, text) FROM PUBLIC, anon, authenticated;
    REVOKE ALL ON FUNCTION public.org_copy_remap(uuid, text, uuid) FROM PUBLIC, anon, authenticated;
    REVOKE ALL ON TABLE public.org_copy_map FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.copy_orgs_to_jacobs_org(uuid[], text, text, uuid) TO service_role;
  END IF;
  IF to_regprocedure('public.set_audit_user()') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.set_audit_user() FROM PUBLIC, anon, authenticated;
  END IF;
  -- 00057 company-portal trigger is not a client RPC (bootstrap broad grant must not reopen it)
  REVOKE ALL ON FUNCTION public.guard_company_manager_member_scope() FROM PUBLIC, anon, authenticated;
  -- 00050 PR A function hardening (bootstrap broad grant must not reopen anon/public)
  REVOKE EXECUTE ON FUNCTION public.resolve_trip_line_rate(uuid, uuid, date)
    FROM PUBLIC, anon, authenticated;
  REVOKE ALL ON FUNCTION public.sync_staff_trip_invoice_line(uuid, boolean)
    FROM PUBLIC, anon, authenticated;
  GRANT EXECUTE ON FUNCTION public.sync_staff_trip_invoice_line(uuid, boolean) TO service_role;
  IF to_regprocedure(
    'public.update_staff_trip(uuid, timestamp with time zone, uuid, staff_transport_company, text, integer, numeric, text, uuid, text)'
  ) IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.update_staff_trip(
      uuid, timestamptz, uuid, public.staff_transport_company, text, int, numeric, text, uuid, text
    ) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.update_staff_trip(
      uuid, timestamptz, uuid, public.staff_transport_company, text, int, numeric, text, uuid, text
    ) TO authenticated;
  END IF;
  IF to_regprocedure('public.set_trip_billing_override(uuid, numeric, text)') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.set_trip_billing_override(uuid, numeric, text) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.set_trip_billing_override(uuid, numeric, text) TO authenticated;
  END IF;
  IF to_regprocedure('public.clear_trip_billing_override(uuid, text)') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.clear_trip_billing_override(uuid, text) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.clear_trip_billing_override(uuid, text) TO authenticated;
  END IF;
  IF to_regprocedure('public.trip_assigned_to_current_driver(uuid)') IS NOT NULL THEN
    REVOKE EXECUTE ON FUNCTION public.trip_assigned_to_current_driver(uuid) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.trip_assigned_to_current_driver(uuid) TO authenticated;
  END IF;
  REVOKE EXECUTE ON FUNCTION public.assign_staff_trip(
    uuid, uuid, timestamptz, text, int, uuid, public.staff_transport_company, uuid
  ) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.assign_staff_trip(
    uuid, uuid, timestamptz, text, int, uuid, public.staff_transport_company, uuid
  ) TO authenticated;
  REVOKE EXECUTE ON FUNCTION public.backfill_staff_waybill(
    uuid, uuid, timestamptz, text, int, uuid, public.staff_transport_company, numeric, numeric, uuid
  ) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.backfill_staff_waybill(
    uuid, uuid, timestamptz, text, int, uuid, public.staff_transport_company, numeric, numeric, uuid
  ) TO authenticated;
  REVOKE EXECUTE ON FUNCTION public.upsert_company_with_trip_rate(
    uuid, text, uuid, text, text, text, text, text, public.entity_status, numeric, date, text, text
  ) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION public.upsert_company_with_trip_rate(
    uuid, text, uuid, text, text, text, text, text, public.entity_status, numeric, date, text, text
  ) TO authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.driver_documents TO service_role;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.compliance_orphan_objects TO service_role;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.compliance_scan_events TO service_role;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.compliance_scan_temp_objects TO service_role;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.compliance_scan_quota TO service_role;
  GRANT SELECT, INSERT, UPDATE ON public.compliance_storage_purge_queue TO service_role;
END $$;
SQL

if [[ -z "${WORKOPS_SKIP_MIGRATION_PREFIX:-}" && -f "$ROOT/supabase/migrations/00052_security_hardening_anon_rpc_quota_rls.sql" ]]; then
  echo "Re-applying 00052 after bootstrap broad grants..."
  sudo -u postgres psql -d workops_audit -v ON_ERROR_STOP=1 \
    -f "$ROOT/supabase/migrations/00052_security_hardening_anon_rpc_quota_rls.sql"
fi

# 00052's re-apply grants every SECURITY DEFINER function to authenticated
# unless it is in its own service-only list. Functions that later migrations
# made service_role only (00105/00111 sync_staff_trip_invoice_line, 00107
# generate_weekly_fuel_invoice and fuel internals) must be
# re-revoked here so local tests see the hosted end state. Local harness only.
echo "Re-asserting service_role-only functions after the 00052 re-apply..."
sudo -u postgres psql -d workops_audit -v ON_ERROR_STOP=1 <<'SQL'
REVOKE ALL ON FUNCTION public.sync_staff_trip_invoice_line(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.sync_staff_trip_invoice_line(uuid, boolean) TO service_role;
DO $$
BEGIN
  -- 00107 fuel slip internals are not client RPCs; generate_weekly_fuel_invoice
  -- is service_role only (GO.md 10.9.2)
  IF to_regprocedure('public.fuel_unpriced_items(uuid, uuid, timestamptz, timestamptz)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.fuel_unpriced_items(uuid, uuid, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
    REVOKE ALL ON FUNCTION public.fuel_fillups_audit_price_events() FROM PUBLIC, anon, authenticated;
    REVOKE ALL ON FUNCTION public.fuel_fillups_guard_slip_columns() FROM PUBLIC, anon, authenticated;
    REVOKE ALL ON FUNCTION public.fuel_fillup_price_events_append_only() FROM PUBLIC, anon, authenticated;
    REVOKE ALL ON FUNCTION public.fuel_slip_path_allowed(text, boolean) FROM PUBLIC, anon;
    REVOKE ALL ON TABLE public.fuel_fillup_price_events FROM anon;
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.fuel_fillup_price_events FROM authenticated;
    REVOKE ALL ON FUNCTION public.generate_weekly_fuel_invoice(uuid, uuid, date) FROM PUBLIC, anon, authenticated;
    GRANT EXECUTE ON FUNCTION public.generate_weekly_fuel_invoice(uuid, uuid, date) TO service_role;
  END IF;
END
$$;
SQL

# 00127 rental fleet: internal helpers are nobody's, the public check-in RPCs are service_role only.
# (The broad grants above re-open every function to authenticated; re-close them for the local harness.)
sudo -u postgres psql -d workops_audit -v ON_ERROR_STOP=1 <<'SQL'
DO $$
DECLARE f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig, p.proname
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND (p.proname LIKE 'rental\_i\_%' OR p.proname LIKE 'rental\_public\_%')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.sig);
    IF f.proname LIKE 'rental\_public\_%' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.sig);
    END IF;
  END LOOP;
END $$;
SQL

echo "Restoring column-level SELECT ACLs after bootstrap broad grants..."
sudo -u postgres psql -d workops_audit -v ON_ERROR_STOP=1 \
  -f "$ROOT/scripts/local-db/column-acl-restore.sql"

echo "Native audit DB ready: db=workops_audit host=127.0.0.1 port=${PORT}"
