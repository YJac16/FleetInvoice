import type { ComplianceRenewalRow } from "@/services/compliance.service";
import {
  complianceAlerts,
  pendingTripAlerts,
  sortAlerts,
  type Alert,
  type TripAlertInput,
} from "@/features/notifications/lib/alerts";
import {
  digestDue,
  filterForDigest,
  resolveSettings,
  type OrgDefaultRow,
  type PrefRow,
  type UserSettings,
} from "@/features/notifications/lib/alert-types";

export const DIGEST_TEMPLATE_KEY = "notification_digest";
export const DIGEST_LOG_ERROR = "log only: digest not sent";

export type DigestUser = {
  userId: string;
  email: string;
  role: string;
  isPlatformOwner?: boolean;
  prefs: PrefRow[];
  settings: Partial<UserSettings> | null;
};

export type OrgDigestData = {
  /** Every compliance row in the org (within 60 days or expired). */
  compliance: ComplianceRenewalRow[];
  pendingTrips: TripAlertInput[];
};

/** Rows a given user may see: office roles all; a driver only their own papers + assigned vehicle's. */
export function complianceFor(
  user: { role: string; userId: string },
  rows: readonly ComplianceRenewalRow[],
  driver: { driverId: string | null; vehicleIds: readonly string[] }
): ComplianceRenewalRow[] {
  if (user.role !== "driver") return [...rows];
  return rows.filter((r) =>
    r.subject_kind === "driver_license" || r.subject_kind === "driver_pdp"
      ? r.driver_id !== null && r.driver_id === driver.driverId
      : r.vehicle_id !== null && driver.vehicleIds.includes(r.vehicle_id)
  );
}

export type DigestResult =
  | { due: false; reason: "off" | "not_due" }
  | { due: true; key: string; alerts: Alert[]; subject: string; body: string; skipped?: "nothing_to_send" };

/**
 * Pure: should this user get a digest now, and what is in it. Built from the
 * same derived alerts as the bell, restricted to types with email on for the
 * user's role. Drivers never get price, amount or invoice alerts.
 */
export function planDigest(
  user: DigestUser,
  orgDefaults: readonly OrgDefaultRow[],
  data: OrgDigestData,
  driver: { driverId: string | null; vehicleIds: readonly string[] },
  now: Date
): DigestResult {
  const settings = resolveSettings(user.settings, orgDefaults);
  if (settings.email_frequency === "off") return { due: false, reason: "off" };
  const key = digestDue(settings, now);
  if (!key) return { due: false, reason: "not_due" };

  const href = user.role === "driver" ? "/driver/documents" : "/compliance";
  const all = sortAlerts([
    ...complianceAlerts(complianceFor(user, data.compliance, driver), href),
    ...(user.role === "driver" ? [] : pendingTripAlerts(data.pendingTrips)),
  ]);
  const alerts = filterForDigest(all, user.role, user.prefs, orgDefaults, user.isPlatformOwner);
  if (alerts.length === 0) return { due: true, key, alerts, subject: "", body: "", skipped: "nothing_to_send" };

  const subject = `GoOps digest: ${alerts.length} item${alerts.length === 1 ? "" : "s"} need attention`;
  const body = alerts.map((a) => `- [${a.tag}] ${a.title}. ${a.body}`).join("\n");
  return { due: true, key, alerts, subject, body };
}
