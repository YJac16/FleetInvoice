import { describe, expect, it } from "vitest";

import type { OrgDefaultRow } from "@/features/notifications/lib/alert-types";
import type { Alert } from "@/features/notifications/lib/alerts";
import { MONEY_RE } from "@/features/notifications/lib/alert-types";
import {
  BASELINE_KEY,
  MAX_INSTANT_PER_RUN,
  buildPushAlerts,
  factsForAlert,
  planPush,
  pushInboxAlerts,
  pushInboxType,
  type DeliveryState,
  type PushUser,
} from "@/lib/push/plan";

const alert = (type: string, id = "1"): Alert => ({ key: `inboxd:${type}:${id}`, severity: "recent", tag: "New", title: "", body: "", href: "/driver", order: 0 });
const ON = (...types: string[]) => types.map((t) => ({ alert_type: t, in_app: true, email: false, push: true }));
const user = (over: Partial<PushUser> = {}): PushUser => ({
  userId: "u1",
  role: "driver",
  prefs: ON("trip_assigned", "trip_changed", "trip_cancelled", "compliance_driver_pdp"),
  settings: { email_frequency: "instant" },
  ...over,
});
const done = (extra: Record<string, string> = {}) =>
  new Map<string, DeliveryState>([[BASELINE_KEY, { status: "skipped" }], ...Object.entries(extra).map(([k, s]) => [k, { status: s }] as const)]);
// 2026-12-28 is a Monday. SAST = UTC+2.
const at = (sast: string) => new Date(`2026-12-28T${sast}:00+02:00`);
const base = { orgDefaults: [] as OrgDefaultRow[], facts: () => ({}) };

describe("first-run baseline", () => {
  it("records current keys as skipped and sends nothing", () => {
    const plan = planPush({ ...base, user: user(), alerts: [alert("trip_assigned", "a"), alert("trip_changed", "b")], deliveries: new Map(), now: at("10:00") });
    expect(plan.baseline).toEqual(["inboxd:trip_assigned:a", "inboxd:trip_changed:b"]);
    expect(plan.sends).toEqual([]);
    expect(plan.hold).toEqual([]);
  });
  it("baselines even with no alerts, so a later alert is not swallowed", () => {
    expect(planPush({ ...base, user: user(), alerts: [], deliveries: new Map(), now: at("10:00") }).baseline).toEqual([]);
    const next = planPush({ ...base, user: user(), alerts: [alert("trip_assigned")], deliveries: done(), now: at("10:00") });
    expect(next.baseline).toBeNull();
    expect(next.sends).toHaveLength(1);
  });
  it("does not baseline alert types the role cannot receive", () => {
    const plan = planPush({ ...base, user: user(), alerts: [alert("invoice_paid")], deliveries: new Map(), now: at("10:00") });
    expect(plan.baseline).toEqual([]);
  });
});

describe("instant mode", () => {
  it("sends each new alert once and dedupes against push_deliveries", () => {
    const alerts = [alert("trip_assigned", "a"), alert("trip_changed", "b")];
    const first = planPush({ ...base, user: user(), alerts, deliveries: done(), now: at("10:00") });
    expect(first.sends.map((s) => s.keys)).toEqual([["inboxd:trip_assigned:a"], ["inboxd:trip_changed:b"]]);
    const again = planPush({ ...base, user: user(), alerts, deliveries: done({ "inboxd:trip_assigned:a": "sent", "inboxd:trip_changed:b": "sent" }), now: at("10:05") });
    expect(again.sends).toEqual([]);
  });
  it("skips types whose Phone switch is off and types the role may not have", () => {
    const plan = planPush({ ...base, user: user({ prefs: [] }), alerts: [alert("trip_assigned")], deliveries: done(), now: at("10:00") });
    expect(plan.sends).toEqual([]);
    const money = planPush({ ...base, user: user({ prefs: ON("invoice_paid") }), alerts: [alert("invoice_paid")], deliveries: done(), now: at("10:00") });
    expect(money.sends).toEqual([]);
  });
  it("org default turns phone on when the user has no override", () => {
    const org: OrgDefaultRow[] = [{ alert_type: "trip_assigned", in_app: true, email: false, push: true, email_frequency: null }];
    const plan = planPush({ ...base, orgDefaults: org, user: user({ prefs: [] }), alerts: [alert("trip_assigned")], deliveries: done(), now: at("10:00") });
    expect(plan.sends).toHaveLength(1);
  });
  it("sends one summary instead of a flood", () => {
    const alerts = Array.from({ length: MAX_INSTANT_PER_RUN + 1 }, (_, i) => alert("trip_assigned", String(i)));
    const plan = planPush({ ...base, user: user(), alerts, deliveries: done(), now: at("10:00") });
    expect(plan.sends).toHaveLength(1);
    expect(plan.sends[0].kind).toBe("summary");
    expect(plan.sends[0].keys).toHaveLength(MAX_INSTANT_PER_RUN + 1);
  });
  it("frequency off sends nothing", () => {
    const plan = planPush({ ...base, user: user({ settings: { email_frequency: "off" } }), alerts: [alert("trip_assigned")], deliveries: done(), now: at("10:00") });
    expect(plan).toMatchObject({ sends: [], hold: [] });
  });
});

describe("quiet hours", () => {
  const quiet = { email_frequency: "instant" as const, quiet_start: "22:00:00", quiet_end: "06:00:00" };
  it("holds new alerts with their safe payload, overnight window, before and after midnight", () => {
    for (const t of ["23:30", "02:00"]) {
      const plan = planPush({ ...base, user: user({ settings: quiet }), alerts: [alert("trip_assigned")], deliveries: done(), now: at(t) });
      expect(plan.sends).toEqual([]);
      expect(plan.hold).toHaveLength(1);
      expect(plan.hold[0].payload).toMatchObject({ title: "Trip assigned to you", body: "", url: "/driver" });
    }
  });
  it("sends normally just outside the window (06:00 and 21:59)", () => {
    for (const t of ["06:00", "21:59"]) {
      const plan = planPush({ ...base, user: user({ settings: quiet }), alerts: [alert("trip_assigned")], deliveries: done(), now: at(t) });
      expect(plan.hold).toEqual([]);
      expect(plan.sends).toHaveLength(1);
    }
  });
  it("after quiet hours releases a single held item as itself", () => {
    const plan = planPush({ ...base, user: user({ settings: quiet }), alerts: [alert("trip_assigned", "a")], deliveries: done({ "inboxd:trip_assigned:a": "held" }), now: at("06:05") });
    expect(plan.sends).toHaveLength(1);
    expect(plan.sends[0]).toMatchObject({ kind: "instant", keys: ["inboxd:trip_assigned:a"] });
    expect(plan.sends[0].payload.title).toBe("Trip assigned to you");
  });
  it("releases several held items (and new ones) as one summary", () => {
    const alerts = [alert("trip_assigned", "a"), alert("trip_changed", "b"), alert("trip_cancelled", "c")];
    const plan = planPush({ ...base, user: user({ settings: quiet }), alerts, deliveries: done({ "inboxd:trip_assigned:a": "held", "inboxd:trip_changed:b": "held" }), now: at("07:00") });
    expect(plan.sends).toHaveLength(1);
    expect(plan.sends[0].kind).toBe("summary");
    expect(plan.sends[0].keys.sort()).toEqual(["inboxd:trip_assigned:a", "inboxd:trip_cancelled:c", "inboxd:trip_changed:b"]);
    expect(plan.sends[0].payload.body).toBe("Trips and dispatch: 3");
  });
  it("marks held items whose alert is gone as skipped instead of sending stale news", () => {
    const plan = planPush({ ...base, user: user({ settings: quiet }), alerts: [], deliveries: done({ "inboxd:trip_assigned:a": "held" }), now: at("07:00") });
    expect(plan.skip).toEqual(["inboxd:trip_assigned:a"]);
    expect(plan.sends).toEqual([]);
  });
  it("non-overnight quiet window works too", () => {
    const s = { email_frequency: "instant" as const, quiet_start: "12:00", quiet_end: "13:00" };
    expect(planPush({ ...base, user: user({ settings: s }), alerts: [alert("trip_assigned")], deliveries: done(), now: at("12:30") }).hold).toHaveLength(1);
    expect(planPush({ ...base, user: user({ settings: s }), alerts: [alert("trip_assigned")], deliveries: done(), now: at("13:00") }).sends).toHaveLength(1);
  });
});

describe("daily and weekly summaries", () => {
  const alerts = [alert("trip_assigned", "a"), alert("trip_changed", "b")];
  it("daily: nothing before digest time, one summary at it, then nothing once recorded", () => {
    const s = { email_frequency: "daily" as const, digest_time: "07:00" };
    expect(planPush({ ...base, user: user({ settings: s }), alerts, deliveries: done(), now: at("06:30") }).sends).toEqual([]);
    const plan = planPush({ ...base, user: user({ settings: s }), alerts, deliveries: done(), now: at("07:10") });
    expect(plan.sends).toHaveLength(1);
    expect(plan.sends[0]).toMatchObject({ kind: "summary", payload: { title: "GoOps: 2 new alerts", body: "Trips and dispatch: 2", url: "/driver" } });
    expect(planPush({ ...base, user: user({ settings: s }), alerts, deliveries: done({ "inboxd:trip_assigned:a": "sent", "inboxd:trip_changed:b": "sent" }), now: at("07:20") }).sends).toEqual([]);
  });
  it("weekly: only on the chosen weekday (Monday = 1)", () => {
    const mon = { email_frequency: "weekly" as const, digest_time: "07:00", digest_weekday: 1 };
    expect(planPush({ ...base, user: user({ settings: mon }), alerts, deliveries: done(), now: at("07:10") }).sends).toHaveLength(1);
    const tue = { ...mon, digest_weekday: 2 };
    expect(planPush({ ...base, user: user({ settings: tue }), alerts, deliveries: done(), now: at("07:10") }).sends).toEqual([]);
  });
  it("digest time inside quiet hours sends nothing", () => {
    const s = { email_frequency: "daily" as const, digest_time: "07:00", quiet_start: "22:00", quiet_end: "08:00" };
    expect(planPush({ ...base, user: user({ settings: s }), alerts, deliveries: done(), now: at("07:10") }).sends).toEqual([]);
  });
  it("inherits the organisation default frequency", () => {
    const org: OrgDefaultRow[] = [{ alert_type: "trip_assigned", in_app: true, email: false, push: null, email_frequency: "off" }];
    expect(planPush({ ...base, orgDefaults: org, user: user({ settings: null }), alerts, deliveries: done(), now: at("10:00") }).sends).toEqual([]);
  });
});

describe("facts for the body", () => {
  it("takes the date from the compliance key and the registration from the lookup, never from alert text", () => {
    const a: Alert = { key: "compliance:vehicle_disc:v1:2027-01-07", severity: "soon", tag: "", title: "Licence disc: Truck (R500)", body: "Expires", href: "/compliance", order: 1 };
    expect(factsForAlert(a, { complianceRegistration: new Map([[a.key, "CA 123-456"]]) })).toEqual({ registration: "CA 123-456", date: "2027-01-07" });
  });
  it("incident registration and trip date come from lookups", () => {
    const inc: Alert = { key: "incident:police_overdue:in1", severity: "overdue", tag: "", title: "", body: "", href: "/", order: 0 };
    expect(factsForAlert(inc, { incidentRegistration: new Map([["in1", "CA 1"]]) })).toEqual({ registration: "CA 1" });
    const t1: Alert = { ...inc, key: "trip:pending:t9" };
    const t2: Alert = { ...inc, key: "trip:t9:rejected" };
    const l = { tripPlannedStart: new Map([["t9", "2027-01-02T08:00:00Z"]]) };
    expect(factsForAlert(t1, l)).toEqual({ date: "2027-01-02T08:00:00Z" });
    expect(factsForAlert(t2, l)).toEqual({ date: "2027-01-02T08:00:00Z" });
  });
});

describe("alert building for drivers", () => {
  const now = at("10:00");
  const data = {
    compliance: [
      { subject_kind: "driver_pdp", subject_id: "d1", organisation_id: "o", driver_id: "d1", vehicle_id: null, subject_name: "Me", registration_number: null, document_label: null, expires_on: "2027-01-05", days_remaining: 8, status: "expiring" },
      { subject_kind: "driver_pdp", subject_id: "d2", organisation_id: "o", driver_id: "d2", vehicle_id: null, subject_name: "Other", registration_number: null, document_label: null, expires_on: "2027-01-06", days_remaining: 9, status: "expiring" },
      { subject_kind: "vehicle_disc", subject_id: "v1", organisation_id: "o", driver_id: null, vehicle_id: "v1", subject_name: "Truck", registration_number: "CA 123-456", document_label: null, expires_on: "2027-01-07", days_remaining: 10, status: "expiring" },
      { subject_kind: "vehicle_disc", subject_id: "v2", organisation_id: "o", driver_id: null, vehicle_id: "v2", subject_name: "Other truck", registration_number: "CA 999", document_label: null, expires_on: "2027-01-07", days_remaining: 10, status: "expiring" },
    ],
    pendingTrips: [{ id: "t9", planned_start: "2027-01-02T08:00:00Z" }],
    maintenance: [{ key: "m", vehicle: "Truck", part: "Brakes", status: "overdue" as const, dueKm: 1, dueDate: null }],
    bills: [{ id: "b", billDate: "2026-12-20", invoiceRef: "INV", supplier: "S" }],
    invoices: [{ id: "i", issued_at: "2026-12-27T10:00:00Z", paid_at: null, period_start: "2026-12-01", period_end: "2026-12-15" }],
    incidents: [
      { id: "in1", driver_id: "d1", reference_code: "INC-1", status: "open", police_reported: false, police_legal_deadline_at: "2026-12-20T00:00:00Z", police_nudge_deadline_at: "2026-12-19T00:00:00Z", created_at: "2026-12-27T00:00:00Z", updated_at: "2026-12-27T00:00:00Z", registration: "CA 123-456" },
      { id: "in2", driver_id: "d2", reference_code: "INC-2", status: "open", police_reported: false, police_legal_deadline_at: "2026-12-20T00:00:00Z", police_nudge_deadline_at: "2026-12-19T00:00:00Z", created_at: "2026-12-27T00:00:00Z", updated_at: "2026-12-27T00:00:00Z", registration: "CA 999" },
    ],
    driverInbox: [
      { id: "x1", owner_id: "d1", notification_type: "trip_assigned", title: "Trip to R500 depot", body: "paid R500", created_at: "2026-12-27T10:00:00Z" },
      { id: "x2", owner_id: "d1", notification_type: "trip_updated", title: "Changed", body: "time moved", created_at: "2026-12-27T10:00:00Z" },
      { id: "x3", owner_id: "d1", notification_type: "trip_cancelled", title: "Cancelled", body: "", created_at: "2026-12-27T10:00:00Z" },
      { id: "x4", owner_id: "d1", notification_type: "admin_message", title: "Hello", body: "see me", created_at: "2026-12-27T10:00:00Z" },
      { id: "x5", owner_id: "d1", notification_type: "compliance_expiry", title: "Your PrDP expires", body: "", created_at: "2026-12-27T10:00:00Z" },
      { id: "x6", owner_id: "d2", notification_type: "trip_assigned", title: "Not mine", body: "", created_at: "2026-12-27T10:00:00Z" },
    ],
    submissions: [],
    followupModule: true,
  };
  const types = (as: Alert[]) => as.map((a) => a.key.split(":").slice(0, 2).join(":")).sort();

  it("keeps only the driver's own rows and never finance, maintenance, invoice or office alerts", () => {
    const out = buildPushAlerts({ userId: "u1", role: "driver" }, data as never, { driverId: "d1", vehicleIds: ["v1"] }, now);
    expect(types(out)).toEqual(
      ["compliance:driver_pdp", "compliance:vehicle_disc", "incident:police_overdue", "inboxd:admin_message", "inboxd:trip_assigned", "inboxd:trip_cancelled", "inboxd:trip_changed"].sort()
    );
    // The compliance_expiry inbox row duplicates the derived PrDP alert, so it is not pushed twice.
    expect(out.some((a) => a.key === "inboxd:compliance_driver_pdp:x5")).toBe(false);
    expect(out.every((a) => !a.key.includes(":d2") && !a.key.includes(":v2") && !a.key.endsWith(":in2") && !a.key.endsWith(":x6"))).toBe(true);
  });
  it("the planned pushes for a driver contain no money, no other driver's data and stay under /driver", () => {
    const alerts = buildPushAlerts({ userId: "u1", role: "driver" }, data as never, { driverId: "d1", vehicleIds: ["v1"] }, now);
    const prefs = ["trip_assigned", "trip_changed", "trip_cancelled", "admin_message", "compliance_driver_pdp", "compliance_vehicle_disc", "incident_police_deadline_overdue", "invoice_issued", "maintenance_overdue"].map((t) => ({ alert_type: t, in_app: true, email: false, push: true }));
    const plan = planPush({ ...base, user: user({ prefs, settings: { email_frequency: "instant" } }), alerts, facts: (a) => factsForAlert(a, { complianceRegistration: new Map([["compliance:vehicle_disc:v1:2027-01-07", "CA 123-456"]]), incidentRegistration: new Map([["in1", "CA 123-456"]]) }), deliveries: done(), now });
    expect(plan.sends.length).toBeGreaterThan(0);
    for (const s of plan.sends) {
      const text = `${s.payload.title} ${s.payload.body}`;
      expect(text).not.toMatch(MONEY_RE);
      expect(text).not.toMatch(/R500|Not mine|Other/);
      expect(s.payload.url.startsWith("/driver")).toBe(true);
    }
  });
  it("office roles see the money types, drivers do not", () => {
    const office = buildPushAlerts({ userId: "u2", role: "manager" }, data as never, { driverId: null, vehicleIds: [] }, now);
    expect(types(office)).toEqual(expect.arrayContaining(["maintenance:m", "bill:b", "trip:pending", "incident:reported"]));
    expect(types(office).some((t) => t.startsWith("invoice"))).toBe(true);
  });
  it("inbox mapping", () => {
    expect(pushInboxType("driver", "trip_updated")).toBe("trip_changed");
    expect(pushInboxType("driver", "admin_message")).toBe("admin_message");
    expect(pushInboxType("driver", "compliance_expiry", "Licence disc expires")).toBe("compliance_vehicle_disc");
    expect(pushInboxType("driver", "compliance_expiry", "Driver licence expires")).toBe("compliance_driver_license");
    expect(pushInboxType("driver", "whatever")).toBeNull();
  });
  it("inbox alerts never carry the row's free text", () => {
    const [a] = pushInboxAlerts("driver", [{ id: "1", owner_id: "d", notification_type: "admin_message", title: "Secret title", body: "Secret body", created_at: "2026-12-27T00:00:00Z" }], now);
    expect(JSON.stringify(a)).not.toMatch(/Secret/);
    const [m] = pushInboxAlerts("driver", [{ id: "1", owner_id: "d", notification_type: "trip_assigned", title: "Pay R500", body: "", created_at: "2026-12-27T00:00:00Z" }], now);
    expect(JSON.stringify(m)).not.toMatch(/R500/);
  });
});
