import { HIDDEN_MODULE_JOBS_ENABLED } from "@/lib/hidden-routes";

/**
 * Notification types produced by the hidden modules (GO.md 7.4), from the
 * migrations that insert into notification_outbox:
 *   - attendance.qr_issued   00008 issue_qr_token (re-created in 00015)
 *   - attendance.boarded     00008 scan_qr_token / manual boarding (00015)
 *   - geofence.transition    00009 ingest_gps_points (re-created in 00021)
 * Dispatch (00019) enqueues none. Any future dispatch.* / geofence.* /
 * attendance.* key is covered by the prefixes.
 * While HIDDEN_MODULE_JOBS_ENABLED is false the processor leaves these rows
 * pending and untouched (never sent, never deleted).
 */
export const HIDDEN_NOTIFICATION_TEMPLATE_KEYS = [
  "attendance.qr_issued",
  "attendance.boarded",
  "geofence.transition",
] as const;

export const HIDDEN_NOTIFICATION_PREFIXES = ["attendance.", "geofence.", "dispatch."] as const;

export function isHiddenModuleNotification(templateKey: string | null | undefined): boolean {
  if (HIDDEN_MODULE_JOBS_ENABLED || !templateKey) return false;
  return HIDDEN_NOTIFICATION_PREFIXES.some((p) => templateKey.startsWith(p));
}

/**
 * PostgREST `or` filter that keeps rows with no template key or one outside
 * the hidden prefixes; null when jobs are enabled (no filter).
 */
export function hiddenNotificationOrFilter(): string | null {
  if (HIDDEN_MODULE_JOBS_ENABLED) return null;
  const notLike = HIDDEN_NOTIFICATION_PREFIXES.map(
    // Values with dots must be double-quoted inside PostgREST logic trees.
    (p) => `template_key.not.like."${p}*"`
  );
  return `template_key.is.null,and(${notLike.join(",")})`;
}
