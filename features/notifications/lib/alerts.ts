import type { ComplianceRenewalRow, ComplianceSubjectKind } from "@/services/compliance.service";

/**
 * Derived notifications: computed at read time from data the viewer can
 * already see (their session + existing RLS). No amounts anywhere. Keys are
 * stable and carry the date/state that makes an alert new, so a renewed
 * document or a newly overdue item is unread again.
 */
export type AlertSeverity = "overdue" | "soon" | "recent";

export type Alert = {
  key: string;
  severity: AlertSeverity;
  /** Short chip text: Expired, Within 7 days, Overdue, Due soon, ... */
  tag: string;
  title: string;
  body: string;
  href: string;
  /** Ascending sort inside a severity (days remaining, or -timestamp). */
  order: number;
  /** Existing inbox rows keep their own read_at + RPC. */
  inbox?: { kind: "admin" | "driver"; id: string; readAt: string | null };
};

const SEVERITY_RANK: Record<AlertSeverity, number> = { overdue: 0, soon: 1, recent: 2 };

export function sortAlerts(alerts: Alert[]): Alert[] {
  return [...alerts].sort(
    (a, b) =>
      SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
      a.order - b.order ||
      a.key.localeCompare(b.key)
  );
}

const DAY_MS = 86_400_000;
const day = (iso: string) => Math.floor(Date.parse(iso.slice(0, 10) + "T00:00:00Z") / DAY_MS);

function fmtDate(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return `${d} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][m - 1]} ${y}`;
}

/* ---------------- compliance ---------------- */

const KIND_LABEL: Record<ComplianceSubjectKind, string> = {
  driver_license: "Driver licence",
  driver_pdp: "PrDP",
  vehicle_permit: "Operating permit",
  vehicle_disc: "Licence disc",
  vehicle_document: "Vehicle document",
};

export const COMPLIANCE_WINDOW_DAYS = 60;

export const DEFAULT_REMINDER_LEAD_DAYS = 30;

/** `leadDays` (org_settings.reminder_lead_days, default 30) sets the middle "expiring soon" bucket of the bell. */
export function complianceAlerts(rows: readonly ComplianceRenewalRow[], href: string, leadDays: number = DEFAULT_REMINDER_LEAD_DAYS): Alert[] {
  return rows
    .filter((r) => r.days_remaining <= COMPLIANCE_WINDOW_DAYS)
    .map((r) => {
      const label =
        r.subject_kind === "vehicle_document" && r.document_label
          ? r.document_label
          : KIND_LABEL[r.subject_kind] ?? "Document";
      const who =
        r.registration_number && !r.subject_name.includes(r.registration_number)
          ? `${r.subject_name} (${r.registration_number})`
          : r.subject_name;
      const expired = r.days_remaining < 0;
      const tag = expired
        ? "Expired"
        : r.days_remaining <= 7
          ? "Within 7 days"
          : r.days_remaining <= leadDays
            ? `Within ${leadDays} days`
            : "Within 60 days";
      return {
        key: `compliance:${r.subject_kind}:${r.subject_id}:${r.expires_on}`,
        severity: expired ? "overdue" : "soon",
        tag,
        title: `${label}: ${who}`,
        body: expired ? `Expired ${fmtDate(r.expires_on)}` : `Expires ${fmtDate(r.expires_on)}`,
        href,
        order: r.days_remaining,
      } satisfies Alert;
    });
}

/* ---------------- maintenance (estimates) ---------------- */

export type MaintenanceAlertRow = {
  key: string;
  vehicle: string;
  part: string;
  status: "overdue" | "due_soon";
  dueKm: number | null;
  dueDate: string | null;
};

export function maintenanceAlerts(rows: readonly MaintenanceAlertRow[]): Alert[] {
  return rows.map((r) => {
    const when = r.dueDate
      ? `due around ${fmtDate(r.dueDate)}`
      : r.dueKm != null
        ? `due at ~${r.dueKm.toLocaleString("en-ZA")} km`
        : "";
    const overdue = r.status === "overdue";
    return {
      key: `maintenance:${r.key}:${r.status}:${r.dueDate ?? r.dueKm ?? ""}`,
      severity: overdue ? "overdue" : "soon",
      tag: overdue ? "Overdue" : "Due soon",
      title: `${r.part}: ${r.vehicle}`,
      body: `${overdue ? "Overdue" : "Due soon"}${when ? `, ${when}` : ""} (estimate)`,
      href: "/maintenance/due",
      order: r.dueDate ? day(r.dueDate) : 1e7,
    } satisfies Alert;
  });
}

export type BillAlertRow = { id: string; billDate: string; invoiceRef: string; supplier: string };

export function billAlerts(rows: readonly BillAlertRow[]): Alert[] {
  return rows.map((b) => ({
    key: `bill:${b.id}`,
    severity: "recent",
    tag: "Needs approval",
    title: "Workshop bill waiting for approval",
    body: `${b.supplier} · ${b.invoiceRef} · ${fmtDate(b.billDate)}`,
    href: `/maintenance/bills/${b.id}`,
    order: -Date.parse(b.billDate),
  }));
}

/* ---------------- trips ---------------- */

export type TripAlertInput = {
  id: string;
  planned_start: string;
  rejected_reason?: string | null;
  approved_at?: string | null;
  companies?: { name?: string | null } | null;
  trip_assignments?: Array<{ released_at: string | null; drivers?: { full_name: string | null } | null }> | null;
};

export function pendingTripAlerts(trips: readonly TripAlertInput[]): Alert[] {
  return trips
    .filter((t) => !t.rejected_reason?.trim())
    .map((t) => {
      const driver = t.trip_assignments?.find((a) => !a.released_at)?.drivers?.full_name?.trim();
      return {
        key: `trip:pending:${t.id}`,
        severity: "recent",
        tag: "Needs approval",
        title: "Driver trip waiting for approval",
        body: [driver || "A driver", fmtDate(t.planned_start), t.companies?.name].filter(Boolean).join(" · "),
        href: "/trips",
        order: -Date.parse(t.planned_start),
      } satisfies Alert;
    });
}

const RECENT_DAYS = 14;

/** A driver's own submitted trips that were approved or rejected recently. */
export function driverTripResultAlerts(trips: readonly TripAlertInput[], now: Date): Alert[] {
  const out: Alert[] = [];
  const cutoff = now.getTime() - RECENT_DAYS * DAY_MS;
  for (const t of trips) {
    const company = t.companies?.name;
    if (t.rejected_reason?.trim() && Date.parse(t.planned_start) >= cutoff) {
      out.push({
        key: `trip:${t.id}:rejected`,
        severity: "recent",
        tag: "Rejected",
        title: "Your trip was rejected",
        body: [fmtDate(t.planned_start), company, t.rejected_reason.trim()].filter(Boolean).join(" · "),
        href: "/driver/submissions",
        order: -Date.parse(t.planned_start),
      });
    } else if (t.approved_at && Date.parse(t.approved_at) >= cutoff) {
      out.push({
        key: `trip:${t.id}:approved:${t.approved_at.slice(0, 10)}`,
        severity: "recent",
        tag: "Approved",
        title: "Your trip was approved",
        body: [fmtDate(t.planned_start), company].filter(Boolean).join(" · "),
        href: "/driver/submissions",
        order: -Date.parse(t.approved_at),
      });
    }
  }
  return out;
}

/* ---------------- invoices (no amounts) ---------------- */

export type InvoiceAlertInput = {
  id: string;
  issued_at: string | null;
  paid_at: string | null;
  period_start: string;
  period_end: string;
  companies?: { name?: string | null } | null;
};

export const INVOICE_WINDOW_DAYS = 7;

export function invoiceAlerts(rows: readonly InvoiceAlertInput[], now: Date): Alert[] {
  const cutoff = now.getTime() - INVOICE_WINDOW_DAYS * DAY_MS;
  const out: Alert[] = [];
  for (const r of rows) {
    const who = r.companies?.name?.trim() || "Invoice";
    const period = `${fmtDate(r.period_start)} to ${fmtDate(r.period_end)}`;
    if (r.paid_at && Date.parse(r.paid_at) >= cutoff)
      out.push({
        key: `invoice:${r.id}:paid:${r.paid_at}`,
        severity: "recent",
        tag: "Paid",
        title: `Invoice paid: ${who}`,
        body: period,
        href: `/invoices/${r.id}`,
        order: -Date.parse(r.paid_at),
      });
    if (r.issued_at && Date.parse(r.issued_at) >= cutoff)
      out.push({
        key: `invoice:${r.id}:issued:${r.issued_at}`,
        severity: "recent",
        tag: "Issued",
        title: `Invoice issued: ${who}`,
        body: period,
        href: `/invoices/${r.id}`,
        order: -Date.parse(r.issued_at),
      });
  }
  return out;
}

/* ---------------- existing inbox rows ---------------- */

export function inboxAlerts(
  kind: "admin" | "driver",
  rows: ReadonlyArray<{
    id: string;
    title: string;
    body: string;
    created_at: string;
    read_at: string | null;
    link_path?: string | null;
  }>
): Alert[] {
  return rows.map((r) => ({
    key: `inbox:${kind}:${r.id}`,
    severity: "recent",
    tag: "New",
    title: r.title,
    body: r.body,
    href: r.link_path ?? (kind === "driver" ? "/driver" : "/compliance"),
    order: -Date.parse(r.created_at),
    inbox: { kind, id: r.id, readAt: r.read_at },
  }));
}

/* ---------------- read state (localStorage, no migration) ---------------- */

export const readStorageKey = (userId: string, orgId: string) =>
  `goops.notifications.read.v1:${userId}:${orgId}`;

export function loadRead(storageKey: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(storageKey);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === "string") : []);
  } catch {
    return new Set();
  }
}

/** Stores only keys that still exist (plus the new ones), so it cannot grow forever. */
export function saveRead(storageKey: string, read: Set<string>, liveKeys: readonly string[]) {
  const live = new Set(liveKeys);
  try {
    window.localStorage.setItem(storageKey, JSON.stringify([...read].filter((k) => live.has(k))));
  } catch {
    /* storage unavailable: read state lasts for this page view only */
  }
}

export function isUnread(alert: Alert, read: ReadonlySet<string>): boolean {
  if (alert.inbox) return !alert.inbox.readAt && !read.has(alert.key);
  return !read.has(alert.key);
}

/* ---------------- incidents ---------------- */
// Derived from public.incidents (RLS already limits drivers to their own). Titles and bodies carry only
// the reference, registration, status names and SAST deadlines: never injury notes, ID numbers or rand amounts.

export type IncidentAlertRow = {
  id: string;
  reference_code: string;
  status: string;
  police_reported: boolean;
  police_legal_deadline_at: string;
  police_nudge_deadline_at: string;
  created_at: string;
  updated_at: string;
  registration: string | null;
};

export const INCIDENT_WINDOW_DAYS = 7;
const HOUR_MS = 3_600_000;
const FOLLOWUP_STATUS_LABEL: Record<string, string> = {
  claim_lodged: "Claim lodged",
  assessed: "Assessed",
  repair_approved: "Repair approved",
  in_repair: "In repair",
  closed: "Closed",
  no_claim: "No claim",
};

function sastStamp(iso: string): string {
  const d = new Date(Date.parse(iso) + 2 * HOUR_MS).toISOString(); // SAST is UTC+2, no DST
  return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)} ${d.slice(11, 16)}`;
}

export function incidentAlerts(
  rows: readonly IncidentAlertRow[],
  opts: { now: Date; role: "driver" | "office"; canFollowup: boolean }
): Alert[] {
  const now = opts.now.getTime();
  const windowMs = INCIDENT_WINDOW_DAYS * 24 * HOUR_MS;
  const out: Alert[] = [];
  for (const r of rows) {
    if (r.status === "draft") continue;
    const ref = r.reference_code;
    const reg = r.registration ? ` (${r.registration})` : "";
    const href = opts.role === "driver" ? `/driver/incidents/${r.id}` : `/incidents/${r.id}`;
    if (opts.role === "office" && now - Date.parse(r.created_at) <= windowMs) {
      out.push({
        key: `incident:reported:${r.id}`,
        severity: "recent",
        tag: "New",
        title: `Incident ${ref} reported${reg}`,
        body: `Reported ${sastStamp(r.created_at)} SAST`,
        href,
        order: -Date.parse(r.created_at),
      });
    }
    if (!r.police_reported && r.status !== "no_claim" && r.status !== "closed") {
      const legal = Date.parse(r.police_legal_deadline_at);
      const nudge = Date.parse(r.police_nudge_deadline_at);
      if (now > legal) {
        out.push({
          key: `incident:police_overdue:${r.id}`,
          severity: "overdue",
          tag: "Overdue",
          title: `Police report overdue — ${ref}`,
          body: `Legal deadline was ${sastStamp(r.police_legal_deadline_at)} SAST`,
          href,
          order: (legal - now) / HOUR_MS,
        });
      } else if (nudge - now <= 24 * HOUR_MS || legal - now <= 24 * HOUR_MS) {
        out.push({
          key: `incident:police_soon:${r.id}`,
          severity: "soon",
          tag: "Due soon",
          title: `Police report due soon — ${ref}`,
          body: `Legal deadline ${sastStamp(r.police_legal_deadline_at)} SAST. Report within 24 hours.`,
          href,
          order: (legal - now) / HOUR_MS,
        });
      }
    }
    if (opts.role === "office" && opts.canFollowup && FOLLOWUP_STATUS_LABEL[r.status] && now - Date.parse(r.updated_at) <= windowMs) {
      out.push({
        key: `incident:followup:${r.id}:${r.status}`,
        severity: "recent",
        tag: "Updated",
        title: `Incident ${ref} follow-up: ${FOLLOWUP_STATUS_LABEL[r.status]}`,
        body: `Updated ${sastStamp(r.updated_at)} SAST`,
        href,
        order: -Date.parse(r.updated_at),
      });
    }
  }
  return out;
}
