import {
  complianceAlerts,
  driverTripResultAlerts,
  incidentAlerts,
  invoiceAlerts,
  billAlerts,
  maintenanceAlerts,
  pendingTripAlerts,
  sortAlerts,
  type Alert,
} from "@/features/notifications/lib/alerts";
import {
  ALERT_TYPES,
  digestDue,
  inQuietHours,
  resolveChannels,
  resolveSettings,
  sastParts,
  type OrgDefaultRow,
  type PrefRow,
  type UserSettings,
} from "@/features/notifications/lib/alert-types";
import { complianceFor, inboxAlertType, type DigestInboxRow, type OrgDigestData } from "@/features/notifications/lib/digest";
import {
  allowedType,
  buildPushPayload,
  buildSummaryPayload,
  pushRole,
  safePushUrl,
  type PushFacts,
  type PushPayload,
  type PushRole,
} from "@/lib/push/payload";

/** Sentinel delivery row: marks that this user's first-run baseline has been recorded. */
export const BASELINE_KEY = "__baseline__";
/** More new instant alerts than this in one run are sent as one summary (flood guard). */
export const MAX_INSTANT_PER_RUN = 3;
export const DELIVERY_RETENTION_DAYS = 90;

export type PushUser = {
  userId: string;
  role: string;
  isPlatformOwner?: boolean;
  prefs: PrefRow[];
  settings: Partial<UserSettings> | null;
};

/* ---------------- alert building (same pure builders as the bell) ---------------- */

const COMPLIANCE_TYPES = new Set(ALERT_TYPES.filter((t) => t.id.startsWith("compliance_")).map((t) => t.id));

/** Driver inbox rows -> alert type. admin_message is allowed for drivers; compliance_expiry maps by its title. */
export function pushInboxType(kind: "driver" | "admin", notificationType: string, title = ""): string | null {
  const t = notificationType.toLowerCase();
  if (kind === "admin") return inboxAlertType("admin", t);
  if (t === "compliance_expiry") {
    if (/disc/i.test(title)) return "compliance_vehicle_disc";
    if (/pr?dp|pdp/i.test(title)) return "compliance_driver_pdp";
    if (/permit/i.test(title)) return "compliance_vehicle_permit";
    if (/licen[cs]e/i.test(title)) return "compliance_driver_license";
    return "compliance_vehicle_document";
  }
  if (t === "admin_message") return "admin_message";
  return inboxAlertType("driver", t);
}

const INBOX_DAYS = 14;

/**
 * Inbox rows -> alerts. Free text from the row is never carried (title and body are empty; the payload uses the
 * catalogue label), so a row whose text mentions money still yields a safe, generic push.
 */
export function pushInboxAlerts(kind: "driver" | "admin", rows: readonly DigestInboxRow[], now: Date): Alert[] {
  const cutoff = now.getTime() - INBOX_DAYS * 86_400_000;
  const out: Alert[] = [];
  for (const r of rows) {
    const type = pushInboxType(kind, r.notification_type, r.title);
    if (!type || Date.parse(r.created_at) < cutoff) continue;
    out.push({
      key: `inboxd:${type}:${r.id}`,
      severity: "recent",
      tag: "New",
      title: "",
      body: "",
      href: kind === "driver" ? "/driver" : (r.link_path ?? "/compliance"),
      order: -Date.parse(r.created_at),
    });
  }
  return out;
}

const MONEY_ROLES = ["organisation_admin", "manager"];

/** Everything this user could be told about right now (before push switches). Mirrors planDigest. */
export function buildPushAlerts(
  user: Pick<PushUser, "userId" | "role" | "isPlatformOwner">,
  data: OrgDigestData,
  driver: { driverId: string | null; vehicleIds: readonly string[] },
  now: Date
): Alert[] {
  const isDriver = user.role === "driver";
  const money = !isDriver && (user.isPlatformOwner || MONEY_ROLES.includes(user.role));
  const href = isDriver ? "/driver/documents" : "/compliance";
  const incidentRows = (data.incidents ?? []).filter((r) => !isDriver || (driver.driverId !== null && r.driver_id === driver.driverId));
  const ownSubmissions = isDriver && driver.driverId ? (data.submissions ?? []).filter((t) => t.driver_ids?.includes(driver.driverId!)) : [];
  const ownDriverInbox = isDriver && driver.driverId ? (data.driverInbox ?? []).filter((r) => r.owner_id === driver.driverId) : [];
  const ownAdminInbox = !isDriver ? (data.adminInbox ?? []).filter((r) => r.owner_id === user.userId) : [];
  const derivedCompliance = complianceAlerts(complianceFor({ role: user.role, userId: user.userId }, data.compliance, driver), href);
  let inbox = [...pushInboxAlerts("driver", ownDriverInbox, now), ...pushInboxAlerts("admin", ownAdminInbox, now)];
  // A compliance_expiry inbox row duplicates the derived compliance alert of the same type: keep only the derived one.
  const derivedTypes = new Set(derivedCompliance.map((a) => `compliance_${a.key.split(":")[1]}`));
  inbox = inbox.filter((a) => {
    const type = a.key.split(":")[1];
    return !(COMPLIANCE_TYPES.has(type) && derivedTypes.has(type) && !a.key.startsWith("compliance:"));
  });
  return sortAlerts([
    ...driverTripResultAlerts(ownSubmissions, now),
    ...inbox,
    ...derivedCompliance,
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
}

/* ---------------- facts for the body (registration, date) ---------------- */

export type FactLookups = {
  /** compliance alert key -> vehicle registration */
  complianceRegistration?: ReadonlyMap<string, string | null>;
  incidentRegistration?: ReadonlyMap<string, string | null>;
  tripPlannedStart?: ReadonlyMap<string, string>;
};

export function factsForAlert(alert: Alert, l: FactLookups): PushFacts {
  const parts = alert.key.split(":");
  switch (parts[0]) {
    case "compliance":
      return { registration: l.complianceRegistration?.get(alert.key) ?? null, date: parts[3] ?? null };
    case "incident":
      return { registration: l.incidentRegistration?.get(parts[2] ?? "") ?? null };
    case "trip": {
      const id = parts[1] === "pending" ? parts[2] : parts[1];
      return { date: l.tripPlannedStart?.get(id ?? "") ?? null };
    }
    default:
      return {};
  }
}

/* ---------------- the per-user plan ---------------- */

export type DeliveryState = { status: string };

export type PlannedItem = { key: string; type: string; payload: PushPayload };
export type PushPlan = {
  /** First run: record these keys as 'skipped' (plus the sentinel) and send nothing. */
  baseline: string[] | null;
  /** Each entry is one push to send to every enabled device; `keys` are recorded 'sent' once delivered. */
  sends: { payload: PushPayload; keys: string[]; kind: "instant" | "summary" }[];
  /** Quiet hours: store these as 'held' with their safe payload. */
  hold: PlannedItem[];
  /** Held items whose alert is gone or no longer wanted: mark 'skipped'. */
  skip: string[];
};

const EMPTY: PushPlan = { baseline: null, sends: [], hold: [], skip: [] };

export function planPush(input: {
  user: PushUser;
  orgDefaults: readonly OrgDefaultRow[];
  alerts: readonly Alert[];
  facts: (a: Alert) => PushFacts;
  deliveries: ReadonlyMap<string, DeliveryState>;
  now: Date;
}): PushPlan {
  const { user, orgDefaults, alerts, deliveries, now } = input;
  const role: PushRole | null = pushRole(user.role, user.isPlatformOwner);
  if (!role) return EMPTY;

  const allowed = alerts.filter((a) => allowedType(a, role));
  // First run for this user: record what exists now as 'skipped'; never send history.
  if (!deliveries.has(BASELINE_KEY)) return { ...EMPTY, baseline: [...new Set(allowed.map((a) => a.key))] };

  const settings = resolveSettings(user.settings, orgDefaults);
  if (settings.email_frequency === "off") return EMPTY;

  const eligible = new Map<string, PlannedItem>();
  for (const a of allowed) {
    const built = buildPushPayload(a, role, input.facts(a));
    if (!built || !resolveChannels(built.type, user.prefs, orgDefaults).push) continue;
    eligible.set(a.key, { key: a.key, type: built.type, payload: built.payload });
  }

  const fresh = [...eligible.values()].filter((i) => !deliveries.has(i.key));
  const heldKeys = [...deliveries.entries()].filter(([, d]) => d.status === "held").map(([k]) => k);
  const heldItems = heldKeys.map((k) => eligible.get(k)).filter((i): i is PlannedItem => Boolean(i));
  const skip = heldKeys.filter((k) => !eligible.has(k));

  const p = sastParts(now);
  const quiet = inQuietHours(p.minutes, settings.quiet_start, settings.quiet_end);
  const summaryOf = (items: PlannedItem[]) => buildSummaryPayload(items.map((i) => i.type), role);
  const asSummary = (items: PlannedItem[]): PushPlan["sends"] => {
    const payload = summaryOf(items);
    return payload ? [{ payload, keys: items.map((i) => i.key), kind: "summary" }] : [];
  };

  if (settings.email_frequency === "instant") {
    if (quiet) return { ...EMPTY, hold: fresh, skip };
    const all = [...heldItems, ...fresh];
    if (all.length === 0) return { ...EMPTY, skip };
    if (heldItems.length > 0) {
      // After quiet hours: one summary when more than one item is waiting.
      return { ...EMPTY, skip, sends: all.length > 1 ? asSummary(all) : [{ payload: all[0].payload, keys: [all[0].key], kind: "instant" }] };
    }
    if (all.length > MAX_INSTANT_PER_RUN) return { ...EMPTY, skip, sends: asSummary(all) };
    return { ...EMPTY, skip, sends: all.map((i) => ({ payload: i.payload, keys: [i.key], kind: "instant" as const })) };
  }

  // daily / weekly: one summary at digest time (weekly on the chosen day); digestDue is null in quiet hours.
  if (!digestDue({ ...settings } as UserSettings, now)) return { ...EMPTY, skip };
  const all = [...heldItems, ...fresh];
  return { ...EMPTY, skip, sends: all.length ? asSummary(all) : [] };
}

export { safePushUrl };
