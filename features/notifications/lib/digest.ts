import type { ComplianceRenewalRow } from "@/services/compliance.service";
import {
  billAlerts,
  complianceAlerts,
  driverTripResultAlerts,
  incidentAlerts,
  invoiceAlerts,
  maintenanceAlerts,
  pendingTripAlerts,
  type BillAlertRow,
  type IncidentAlertRow,
  type InvoiceAlertInput,
  type MaintenanceAlertRow,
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
  /** Overdue / due-soon rows from the existing forecast (estimates, no rand). Money roles only. */
  maintenance?: MaintenanceAlertRow[];
  /** Draft workshop bills (no amounts). Money roles only. */
  bills?: BillAlertRow[];
  /** Invoices issued or paid in the last 7 days (no amounts). Money roles only. */
  invoices?: InvoiceAlertInput[];
  /** Recent incidents (slim rows, no money or injuries). */
  incidents?: (IncidentAlertRow & { driver_id?: string | null })[];
  /** Driver-submitted trips with their driver ids (own-only for drivers; approved/rejected results). */
  submissions?: (TripAlertInput & { driver_ids?: string[] })[];
  /** Driver inbox rows (assigned / changed / cancelled trips). Own-only. */
  driverInbox?: DigestInboxRow[];
  /** Office inbox rows addressed to a user (doc review / rejection, invitations). Own-only. */
  adminInbox?: DigestInboxRow[];
  /** Does the user's plan include the follow-up tier (Growth/Scale)? */
  followupModule?: boolean;
};

export type DigestInboxRow = {
  id: string;
  /** driver rows: the driver id; admin rows: the recipient user id */
  owner_id: string;
  notification_type: string;
  title: string;
  body: string;
  created_at: string;
  link_path?: string | null;
};

const RECENT_INBOX_DAYS = 14;

/** Maps an inbox row to its 00117 alert type. null = not a digest category (kept out). */
export function inboxAlertType(kind: "driver" | "admin", notificationType: string): string | null {
  const t = notificationType.toLowerCase();
  if (kind === "driver") {
    if (t === "trip_assigned") return "trip_assigned";
    if (t === "trip_updated") return "trip_changed";
    if (t === "trip_cancelled") return "trip_cancelled";
    return null;
  }
  if (t.includes("reject")) return "compliance_doc_rejected";
  if (t.includes("review")) return "compliance_doc_review";
  if (t.includes("invit")) return "user_invitation";
  return null;
}

/** Inbox rows -> digest alerts. Titles/bodies with a rand amount are dropped. */
export function inboxDigestAlerts(kind: "driver" | "admin", rows: readonly DigestInboxRow[], now: Date): Alert[] {
  const cutoff = now.getTime() - RECENT_INBOX_DAYS * 86_400_000;
  const out: Alert[] = [];
  for (const r of rows) {
    const type = inboxAlertType(kind, r.notification_type);
    if (!type || Date.parse(r.created_at) < cutoff || /\bR\s?\d/.test(`${r.title} ${r.body}`)) continue;
    out.push({
      key: `inboxd:${type}:${r.id}`,
      severity: "recent",
      tag: "New",
      title: r.title,
      body: r.body,
      href: r.link_path ?? (kind === "driver" ? "/driver" : "/compliance"),
      order: -Date.parse(r.created_at),
    });
  }
  return out;
}

const MONEY_ROLES = ["organisation_admin", "manager"];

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
  const isDriver = user.role === "driver";
  const money = !isDriver && (user.isPlatformOwner || MONEY_ROLES.includes(user.role));
  // Drivers: only their own incidents (the cron uses the service client, so RLS is replaced by this filter).
  const incidentRows = (data.incidents ?? []).filter((r) => !isDriver || (driver.driverId !== null && r.driver_id === driver.driverId));
  // Own-only: drivers see their own submissions and inbox; office users see rows addressed to them.
  const ownSubmissions = isDriver && driver.driverId ? (data.submissions ?? []).filter((t) => t.driver_ids?.includes(driver.driverId!)) : [];
  const ownDriverInbox = isDriver && driver.driverId ? (data.driverInbox ?? []).filter((r) => r.owner_id === driver.driverId) : [];
  const ownAdminInbox = !isDriver ? (data.adminInbox ?? []).filter((r) => r.owner_id === user.userId) : [];
  const all = sortAlerts([
    ...driverTripResultAlerts(ownSubmissions, now),
    ...inboxDigestAlerts("driver", ownDriverInbox, now),
    ...inboxDigestAlerts("admin", ownAdminInbox, now),
    ...complianceAlerts(complianceFor(user, data.compliance, driver), href),
    ...(isDriver ? [] : pendingTripAlerts(data.pendingTrips)),
    ...(money ? maintenanceAlerts(data.maintenance ?? []) : []),
    ...(money ? billAlerts(data.bills ?? []) : []),
    ...(money ? invoiceAlerts(data.invoices ?? [], now) : []),
    ...incidentAlerts(incidentRows, {
      now,
      role: isDriver ? "driver" : "office",
      canFollowup: money && Boolean(user.isPlatformOwner || data.followupModule),
    }),
  ]);
  const alerts = filterForDigest(all, user.role, user.prefs, orgDefaults, user.isPlatformOwner);
  if (alerts.length === 0) return { due: true, key, alerts, subject: "", body: "", skipped: "nothing_to_send" };

  const subject = `GoOps digest: ${alerts.length} item${alerts.length === 1 ? "" : "s"} need attention`;
  const body = alerts.map((a) => `- [${a.tag}] ${a.title}. ${a.body}`).join("\n");
  return { due: true, key, alerts, subject, body };
}
