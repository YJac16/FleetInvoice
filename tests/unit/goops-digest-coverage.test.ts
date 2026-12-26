import { describe, expect, it } from "vitest";

import { ALERT_TYPES, alertTypeOf } from "@/features/notifications/lib/alert-types";
import { planDigest, type DigestUser, type OrgDigestData } from "@/features/notifications/lib/digest";

const NOW = new Date("2026-12-28T05:10:00Z"); // Monday 07:10 SAST
const H = 3_600_000;
const at = (h: number) => new Date(NOW.getTime() + h * H).toISOString();
const noDriver = { driverId: null, vehicleIds: [] as string[] };
const allOn = (types: string[]) => types.map((t) => ({ alert_type: t, in_app: true, email: true }));

const inc = (o: Record<string, unknown>) => ({
  id: "i1", driver_id: "d1", reference_code: "INC-1", status: "reported", police_reported: false,
  police_legal_deadline_at: at(72), police_nudge_deadline_at: at(48), created_at: at(-2), updated_at: at(-2), registration: "CA 1", ...o,
});

const data: OrgDigestData = {
  compliance: [{
    subject_kind: "driver_pdp", subject_id: "d1", organisation_id: "o", driver_id: "d1", vehicle_id: null, subject_name: "Sipho",
    registration_number: null, document_label: null, expires_on: "2026-12-30", days_remaining: 2, status: "expiring",
  }] as never,
  pendingTrips: [{ id: "t1", planned_start: at(24) }],
  maintenance: [{ key: "m1", vehicle: "Quantum CA 1", part: "Service", status: "overdue", dueKm: 1000, dueDate: "2026-12-01" }],
  bills: [{ id: "b1", billDate: "2026-12-20", invoiceRef: "INV-9", supplier: "Cape Panel" }],
  invoices: [{ id: "v1", issued_at: at(-24), paid_at: null, period_start: "2026-12-01", period_end: "2026-12-15", companies: { name: "Acme" } }],
  incidents: [
    inc({ id: "i1", police_legal_deadline_at: at(-1), police_nudge_deadline_at: at(-30) }), // overdue (+ reported)
    inc({ id: "i2", police_legal_deadline_at: at(20), police_nudge_deadline_at: at(5), driver_id: "other" }), // soon
    inc({ id: "i3", status: "assessed", police_reported: true, updated_at: at(-3), driver_id: "other" }), // follow-up
  ],
  followupModule: true,
};
const user = (role: string, extra: Partial<DigestUser> = {}): DigestUser => ({
  userId: "u", email: "u@example.com", role, prefs: allOn(ALERT_TYPES.map((t) => t.id)), settings: null, ...extra,
});

describe("digest covers every alert type", () => {
  it("admin digest includes compliance, trips, maintenance, bills, invoices and all 4 incident types", () => {
    const r = planDigest(user("organisation_admin"), [], data, noDriver, NOW);
    if (!r.due || r.skipped) throw new Error("expected a digest");
    const types = new Set(r.alerts.map((a) => alertTypeOf(a)));
    for (const t of [
      "compliance_driver_pdp", "trip_driver_submitted", "maintenance_overdue", "workshop_bill_waiting", "invoice_issued",
      "incident_reported", "incident_police_deadline_soon", "incident_police_deadline_overdue", "incident_followup_updated",
    ]) expect(types, t).toContain(t);
  });

  it("every catalogue type that has a derived alert is reachable (no type is silently dropped)", () => {
    const r = planDigest(user("organisation_admin"), [], data, noDriver, NOW);
    if (!r.due || r.skipped) throw new Error("expected a digest");
    for (const a of r.alerts) expect(alertTypeOf(a), a.key).not.toBeNull();
  });

  it("no rand amount, injury text or ID number in any item, subject or body", () => {
    const r = planDigest(user("organisation_admin"), [], data, noDriver, NOW);
    if (!r.due || r.skipped) throw new Error("expected a digest");
    expect(`${r.subject}\n${r.body}`).not.toMatch(/\bR\s?\d|injur|fatal|id number/i);
  });

  it("driver: own incidents only, no maintenance, bills, invoices, trips or follow-up", () => {
    const r = planDigest(user("driver"), [], data, { driverId: "d1", vehicleIds: [] }, NOW);
    if (!r.due || r.skipped) throw new Error("expected a digest");
    const keys = r.alerts.map((a) => a.key);
    expect(keys).toContain("incident:police_overdue:i1");
    expect(keys.some((k) => k.endsWith(":i2") || k.endsWith(":i3") || k.includes("i3"))).toBe(false);
    expect(keys.some((k) => /^(maintenance|bill|invoice|trip):/.test(k) || k.startsWith("incident:reported") || k.startsWith("incident:followup"))).toBe(false);
  });

  it("dispatcher gets incident reported/police alerts but no follow-up, maintenance or invoices", () => {
    const r = planDigest(user("dispatcher"), [], data, noDriver, NOW);
    if (!r.due || r.skipped) throw new Error("expected a digest");
    const keys = r.alerts.map((a) => a.key);
    expect(keys).toContain("incident:reported:i1");
    expect(keys.some((k) => k.startsWith("incident:followup") || /^(maintenance|bill|invoice):/.test(k))).toBe(false);
  });

  it("follow-up alert needs the Growth/Scale module", () => {
    const r = planDigest(user("manager"), [], { ...data, followupModule: false }, noDriver, NOW);
    if (!r.due || r.skipped) throw new Error("expected a digest");
    expect(r.alerts.some((a) => a.key.startsWith("incident:followup"))).toBe(false);
  });

  it("respects user prefs and org defaults (email off drops the type)", () => {
    const prefs = allOn(ALERT_TYPES.map((t) => t.id)).map((p) => (p.alert_type === "maintenance_overdue" ? { ...p, email: false } : p));
    const r = planDigest(user("organisation_admin", { prefs }), [], data, noDriver, NOW);
    if (!r.due || r.skipped) throw new Error("expected a digest");
    expect(r.alerts.some((a) => a.key.startsWith("maintenance:"))).toBe(false);
    const orgOff = [{ alert_type: "invoice_issued", in_app: true, email: false, email_frequency: null }];
    const r2 = planDigest(user("organisation_admin", { prefs: [] }), [...orgOff, ...ALERT_TYPES.filter((t) => t.id !== "invoice_issued").map((t) => ({ alert_type: t.id, in_app: true, email: true, email_frequency: null }))], data, noDriver, NOW);
    if (!r2.due || r2.skipped) throw new Error("expected a digest");
    expect(r2.alerts.some((a) => a.key.startsWith("invoice:"))).toBe(false);
  });
});
