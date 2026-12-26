import type { AppRole } from "@/lib/constants";

/**
 * Alert type catalogue: stable ids, who can receive each, and how preferences
 * resolve (user override, then organisation default, then app default of
 * in-app on, email off). Pure: used by the bell, the preferences UI and the digest.
 */
export type AlertGroupId = "incidents" | "maintenance" | "compliance" | "trips" | "finance" | "users" | "system";

export const ALERT_GROUPS: { id: AlertGroupId; label: string }[] = [
  { id: "incidents", label: "Accidents and incidents" },
  { id: "maintenance", label: "Maintenance" },
  { id: "compliance", label: "Compliance and documents" },
  { id: "trips", label: "Trips and dispatch" },
  { id: "finance", label: "Invoices and finance" },
  { id: "users", label: "Users and access" },
  { id: "system", label: "System" },
];

type R = "organisation_admin" | "manager" | "dispatcher" | "supervisor" | "driver";
const A: R = "organisation_admin";
const M: R = "manager";
const D: R = "dispatcher";
const S: R = "supervisor";
const DR: R = "driver";

export type AlertTypeDef = { id: string; label: string; group: AlertGroupId; roles: readonly R[] };

export const ALERT_TYPES: readonly AlertTypeDef[] = [
  { id: "incident_reported", label: "Accident or incident reported", group: "incidents", roles: [A, M, D] },
  { id: "incident_police_deadline_soon", label: "Police report due soon", group: "incidents", roles: [A, M, D, DR] },
  { id: "incident_police_deadline_overdue", label: "Police report overdue", group: "incidents", roles: [A, M, D, DR] },
  { id: "incident_followup_updated", label: "Incident follow-up updated", group: "incidents", roles: [A, M] },

  { id: "maintenance_overdue", label: "Maintenance overdue (estimate)", group: "maintenance", roles: [A, M] },
  { id: "maintenance_due_soon", label: "Maintenance due soon (estimate)", group: "maintenance", roles: [A, M] },
  { id: "workshop_bill_waiting", label: "Workshop bill waiting for approval", group: "maintenance", roles: [A, M] },
  { id: "workshop_bill_approved", label: "Workshop bill approved", group: "maintenance", roles: [A, M] },

  { id: "compliance_driver_license", label: "Driver licence expiring or expired", group: "compliance", roles: [A, M, D, S, DR] },
  { id: "compliance_driver_pdp", label: "PrDP expiring or expired", group: "compliance", roles: [A, M, D, S, DR] },
  { id: "compliance_vehicle_permit", label: "Vehicle operating permit expiring or expired", group: "compliance", roles: [A, M, D, S, DR] },
  { id: "compliance_vehicle_disc", label: "Vehicle licence disc expiring or expired", group: "compliance", roles: [A, M, D, S, DR] },
  { id: "compliance_vehicle_document", label: "Other vehicle documents expiring or expired", group: "compliance", roles: [A, M, D, S, DR] },
  { id: "compliance_expiry_missing", label: "Expiry date not captured", group: "compliance", roles: [A, M] },
  { id: "compliance_doc_review", label: "Driver document awaiting review", group: "compliance", roles: [A, M] },
  { id: "compliance_doc_rejected", label: "Driver document rejected", group: "compliance", roles: [DR, A, M] },

  { id: "trip_driver_submitted", label: "Driver trip submitted", group: "trips", roles: [A, M, D] },
  { id: "trip_assigned", label: "Trip assigned to you", group: "trips", roles: [DR] },
  { id: "trip_changed", label: "Trip changed", group: "trips", roles: [DR] },
  { id: "trip_cancelled", label: "Trip cancelled", group: "trips", roles: [DR] },
  { id: "trip_submission_approved", label: "Your submitted trip approved", group: "trips", roles: [DR] },
  { id: "trip_submission_rejected", label: "Your submitted trip rejected", group: "trips", roles: [DR] },
  { id: "trip_no_driver", label: "Trip with no driver", group: "trips", roles: [A, M, D, S] },
  { id: "trip_not_started", label: "Trip not started", group: "trips", roles: [A, M, D, S] },
  { id: "trip_changed_by_admin", label: "Trip changed by an admin", group: "trips", roles: [A, M, D, S] },

  { id: "invoice_issued", label: "Invoice issued", group: "finance", roles: [A, M] },
  { id: "invoice_paid", label: "Invoice paid", group: "finance", roles: [A, M] },
  { id: "invoice_voided", label: "Invoice voided", group: "finance", roles: [A, M] },
  { id: "invoice_draft_waiting", label: "Draft invoice waiting", group: "finance", roles: [A, M] },
  { id: "fuel_slip_review", label: "Fuel slip needs review", group: "finance", roles: [A, M] },
  { id: "fuel_price_missing", label: "Fuel price missing", group: "finance", roles: [A, M] },

  { id: "user_invitation", label: "Invitations", group: "users", roles: [A] },
  { id: "member_deactivated", label: "Member deactivated", group: "users", roles: [A] },
  { id: "admin_message", label: "Message from your office", group: "trips", roles: [DR] },
  { id: "email_failed", label: "Email delivery failed", group: "system", roles: [A] },
  { id: "subscription_ending", label: "Subscription ending", group: "system", roles: [A] },
];

export const FINANCE_GROUP: AlertGroupId = "finance";

export function roleKey(role: AppRole | string | null | undefined): R | null {
  return role === "organisation_admin" || role === "manager" || role === "dispatcher" || role === "supervisor" || role === "driver"
    ? role
    : null;
}

/** Types this role can receive, in catalogue order. Platform owners count as admin. */
export function typesForRole(role: AppRole | string | null | undefined, isPlatformOwner = false): AlertTypeDef[] {
  const r = isPlatformOwner ? A : roleKey(role);
  if (!r) return [];
  return ALERT_TYPES.filter((t) => t.roles.includes(r));
}

/** Map a bell alert (stable key + severity) to its alert_type id. Null for existing inbox rows. */
export function alertTypeOf(a: { key: string; severity: string }): string | null {
  const [head, second, third] = a.key.split(":");
  switch (head) {
    case "compliance":
      return `compliance_${second}`; // driver_license, driver_pdp, vehicle_permit, vehicle_disc, vehicle_document
    case "maintenance":
      return a.severity === "overdue" ? "maintenance_overdue" : "maintenance_due_soon";
    case "inboxd":
      return second; // digest-only inbox alerts carry their alert_type id directly
    case "incident":
      return second === "reported"
        ? "incident_reported"
        : second === "police_soon"
          ? "incident_police_deadline_soon"
          : second === "police_overdue"
            ? "incident_police_deadline_overdue"
            : "incident_followup_updated";
    case "bill":
      return "workshop_bill_waiting";
    case "trip":
      if (second === "pending") return "trip_driver_submitted";
      return third === "rejected" ? "trip_submission_rejected" : "trip_submission_approved";
    case "invoice":
      return third === "paid" ? "invoice_paid" : "invoice_issued";
    default:
      return null;
  }
}

/* ---------------- preference resolution ---------------- */

export type Channels = { inApp: boolean; email: boolean; push: boolean };
/** `push` is absent on rows read before migration 00121 (and null when never set): no override. */
export type PrefRow = { alert_type: string; in_app: boolean; email: boolean; push?: boolean | null };
export type OrgDefaultRow = PrefRow & { email_frequency: Frequency | null };
export type Frequency = "instant" | "daily" | "weekly" | "off";

export const APP_DEFAULT: Channels = { inApp: true, email: false, push: false };

/**
 * user override -> org default -> app default (in app on, email off, phone off).
 * Phone resolves on its own: a user row that never set it falls through to the org default, then off.
 */
export function resolveChannels(
  type: string,
  userRows: readonly PrefRow[],
  orgRows: readonly PrefRow[]
): Channels & { source: "user" | "org" | "app" } {
  const u = userRows.find((r) => r.alert_type === type);
  const o = orgRows.find((r) => r.alert_type === type);
  const push = u?.push ?? o?.push ?? APP_DEFAULT.push;
  if (u) return { inApp: u.in_app, email: u.email, push, source: "user" };
  if (o) return { inApp: o.in_app, email: o.email, push, source: "org" };
  return { ...APP_DEFAULT, source: "app" };
}

export type UserSettings = {
  email_frequency: Frequency;
  digest_time: string; // HH:MM or HH:MM:SS, SAST
  digest_weekday: number; // 1 = Monday
  quiet_start: string | null;
  quiet_end: string | null;
};

export const DEFAULT_SETTINGS: UserSettings = {
  email_frequency: "daily",
  digest_time: "07:00",
  digest_weekday: 1,
  quiet_start: null,
  quiet_end: null,
};

/** The user's own row wins; otherwise the organisation default frequency (if any); else daily. */
export function resolveSettings(
  own: Partial<UserSettings> | null | undefined,
  orgRows: readonly OrgDefaultRow[]
): UserSettings & { frequencyInherited: boolean } {
  const orgFreq = orgRows.find((r) => r.email_frequency)?.email_frequency ?? null;
  if (own?.email_frequency) {
    return { ...DEFAULT_SETTINGS, ...own, email_frequency: own.email_frequency, frequencyInherited: false } as UserSettings & {
      frequencyInherited: boolean;
    };
  }
  return { ...DEFAULT_SETTINGS, ...(own ?? {}), email_frequency: orgFreq ?? DEFAULT_SETTINGS.email_frequency, frequencyInherited: true } as UserSettings & {
    frequencyInherited: boolean;
  };
}

export const hhmm = (t: string | null | undefined) => (t ? t.slice(0, 5) : "");

/** Quiet hours must be both set or both empty. */
export function quietHoursValid(start: string | null | undefined, end: string | null | undefined): boolean {
  return Boolean(start) === Boolean(end);
}

/* ---------------- digest schedule (SAST) ---------------- */

const SAST_OFFSET_MS = 2 * 3600_000;

export function sastParts(now: Date) {
  const d = new Date(now.getTime() + SAST_OFFSET_MS);
  const jsDay = d.getUTCDay(); // 0 = Sunday
  return {
    date: d.toISOString().slice(0, 10),
    minutes: d.getUTCHours() * 60 + d.getUTCMinutes(),
    weekday: jsDay === 0 ? 7 : jsDay, // 1 = Monday
  };
}

const toMin = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + (m || 0);
};

export function inQuietHours(minutes: number, start: string | null, end: string | null): boolean {
  if (!start || !end) return false;
  const s = toMin(start);
  const e = toMin(end);
  if (s === e) return false;
  return s < e ? minutes >= s && minutes < e : minutes >= s || minutes < e;
}

/** How long after the chosen time a run still counts as "due" (the job may run hourly). */
export const DIGEST_WINDOW_MIN = 60;

/**
 * Is a digest due for this user at `now`? Returns a dedupe key (stable for the
 * period) when due, else null. instant: due on every run (outside quiet hours).
 */
export function digestDue(settings: UserSettings, now: Date, windowMin = DIGEST_WINDOW_MIN): string | null {
  const f = settings.email_frequency;
  if (f === "off") return null;
  const p = sastParts(now);
  if (inQuietHours(p.minutes, settings.quiet_start, settings.quiet_end)) return null;
  if (f === "instant") return `instant:${p.date}:${Math.floor(p.minutes / 60)}`;
  const at = toMin(settings.digest_time);
  if (p.minutes < at || p.minutes >= at + windowMin) return null;
  if (f === "weekly") return p.weekday === settings.digest_weekday ? `weekly:${p.date}` : null;
  return `daily:${p.date}`;
}

/* ---------------- digest filtering ---------------- */

export const MONEY_RE = /\bR\s?\d|\brand\b|\bZAR\b|\bprice|\bamount|\btotal\b/i;

export type DigestAlert = { key: string; severity: string; tag: string; title: string; body: string; href: string };

/**
 * Only types the role can receive, with email on, and never anything that
 * reads as money. Drivers additionally never get a finance-group, maintenance
 * or invoice alert, whatever their stored prefs say.
 */
export function filterForDigest<T extends DigestAlert>(
  alerts: readonly T[],
  role: AppRole | string | null | undefined,
  userRows: readonly PrefRow[],
  orgRows: readonly PrefRow[],
  isPlatformOwner = false
): T[] {
  const r = isPlatformOwner ? "organisation_admin" : roleKey(role);
  if (!r) return [];
  const allowed = new Map(typesForRole(r).map((t) => [t.id, t]));
  return alerts.filter((a) => {
    const type = alertTypeOf(a);
    if (!type) return false;
    const def = allowed.get(type);
    if (!def) return false;
    if (r === "driver" && (def.group === FINANCE_GROUP || def.group === "maintenance" || type.startsWith("invoice"))) return false;
    if (MONEY_RE.test(`${a.title} ${a.body}`)) return false;
    return resolveChannels(type, userRows, orgRows).email;
  });
}
