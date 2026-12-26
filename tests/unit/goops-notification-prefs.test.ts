import { describe, expect, it } from "vitest";

import {
  alertTypeOf,
  digestDue,
  filterForDigest,
  resolveChannels,
  resolveSettings,
  typesForRole,
  DEFAULT_SETTINGS,
  ALERT_TYPES,
} from "@/features/notifications/lib/alert-types";
import { complianceFor, planDigest, type DigestUser } from "@/features/notifications/lib/digest";
import { complianceAlerts, invoiceAlerts, maintenanceAlerts } from "@/features/notifications/lib/alerts";
import { isPublicBearerApiPath } from "@/lib/auth/cron-public-paths";
import type { ComplianceRenewalRow } from "@/services/compliance.service";

const row = (o: Partial<ComplianceRenewalRow>): ComplianceRenewalRow => ({
  subject_kind: "driver_pdp", subject_id: "d1", organisation_id: "o", driver_id: "d1", vehicle_id: null,
  subject_name: "Sipho", registration_number: null, document_label: null, expires_on: "2026-12-30", days_remaining: 5, status: "x", ...o,
});

describe("preference resolution: user override, then org default, then app default", () => {
  const org = [{ alert_type: "compliance_driver_pdp", in_app: false, email: true }];
  it("app default is in-app on, email off", () => {
    expect(resolveChannels("trip_no_driver", [], [])).toMatchObject({ inApp: true, email: false, source: "app" });
  });
  it("org default beats app default", () => {
    expect(resolveChannels("compliance_driver_pdp", [], org)).toMatchObject({ inApp: false, email: true, source: "org" });
  });
  it("user row beats org default", () => {
    const u = [{ alert_type: "compliance_driver_pdp", in_app: true, email: false }];
    expect(resolveChannels("compliance_driver_pdp", u, org)).toMatchObject({ inApp: true, email: false, source: "user" });
  });
  it("frequency: own row, else org default, else daily", () => {
    expect(resolveSettings(null, []).email_frequency).toBe("daily");
    expect(resolveSettings(null, [{ alert_type: "x", in_app: true, email: false, email_frequency: "weekly" }])).toMatchObject({ email_frequency: "weekly", frequencyInherited: true });
    expect(resolveSettings({ email_frequency: "off" }, [{ alert_type: "x", in_app: true, email: false, email_frequency: "weekly" }])).toMatchObject({ email_frequency: "off", frequencyInherited: false });
  });
});

describe("types per role", () => {
  const ids = (r: string) => typesForRole(r).map((t) => t.id);
  it("drivers get only their own types: no invoice, finance, maintenance or admin types", () => {
    const d = typesForRole("driver");
    expect(d.every((t) => !["finance", "maintenance", "users", "system"].includes(t.group))).toBe(true);
    expect(ids("driver")).toContain("trip_assigned");
    expect(ids("driver")).toContain("compliance_driver_pdp");
    expect(ids("driver").some((i) => i.startsWith("invoice") || i.startsWith("fuel") || i.startsWith("maintenance"))).toBe(false);
  });
  it("dispatcher and supervisor see compliance and trips but not finance or maintenance", () => {
    for (const r of ["dispatcher", "supervisor"]) expect(typesForRole(r).some((t) => ["finance", "maintenance"].includes(t.group))).toBe(false);
    expect(ids("dispatcher")).toContain("trip_driver_submitted");
    expect(ids("supervisor")).not.toContain("trip_driver_submitted");
  });
  it("admin gets everything admin-allowed incl. users and system; manager does not get invitations", () => {
    expect(ids("organisation_admin")).toContain("user_invitation");
    expect(ids("manager")).not.toContain("user_invitation");
    expect(new Set(ALERT_TYPES.map((t) => t.id)).size).toBe(ALERT_TYPES.length);
  });
  it("bell keys map to alert types by prefix", () => {
    expect(alertTypeOf({ key: "compliance:driver_pdp:d1:2026-12-30", severity: "soon" })).toBe("compliance_driver_pdp");
    expect(alertTypeOf({ key: "maintenance:a:overdue:1", severity: "overdue" })).toBe("maintenance_overdue");
    expect(alertTypeOf({ key: "invoice:i1:paid:x", severity: "recent" })).toBe("invoice_paid");
    expect(alertTypeOf({ key: "trip:t:rejected", severity: "recent" })).toBe("trip_submission_rejected");
    expect(alertTypeOf({ key: "inbox:admin:1", severity: "recent" })).toBeNull();
  });
});

describe("digest schedule (SAST)", () => {
  // 2026-12-28 is a Monday. 05:10 UTC = 07:10 SAST.
  const mon = new Date("2026-12-28T05:10:00Z");
  it("daily at 07:00 is due within the hour, once per day key", () => {
    expect(digestDue({ ...DEFAULT_SETTINGS }, mon)).toBe("daily:2026-12-28");
    expect(digestDue({ ...DEFAULT_SETTINGS }, new Date("2026-12-28T07:10:00Z"))).toBeNull();
  });
  it("weekly needs the weekday; off never; quiet hours block", () => {
    expect(digestDue({ ...DEFAULT_SETTINGS, email_frequency: "weekly", digest_weekday: 1 }, mon)).toBe("weekly:2026-12-28");
    expect(digestDue({ ...DEFAULT_SETTINGS, email_frequency: "weekly", digest_weekday: 2 }, mon)).toBeNull();
    expect(digestDue({ ...DEFAULT_SETTINGS, email_frequency: "off" }, mon)).toBeNull();
    expect(digestDue({ ...DEFAULT_SETTINGS, quiet_start: "22:00", quiet_end: "08:00" }, mon)).toBeNull();
  });
});

describe("digest filtering", () => {
  const emailOn = (types: string[]) => types.map((t) => ({ alert_type: t, in_app: true, email: true }));
  const data = { compliance: [row({ days_remaining: -1 }), row({ subject_id: "d2", driver_id: "d2", subject_name: "Other", days_remaining: 3 })], pendingTrips: [] };
  const user = (role: string, types: string[]): DigestUser => ({ userId: "u", email: "u@example.com", role, prefs: emailOn(types), settings: null });
  const now = new Date("2026-12-28T05:10:00Z");

  it("includes only types with email on", () => {
    const p = planDigest(user("organisation_admin", []), [], data, { driverId: null, vehicleIds: [] }, now);
    expect(p).toMatchObject({ due: true, skipped: "nothing_to_send" });
    const q = planDigest(user("organisation_admin", ["compliance_driver_pdp"]), [], data, { driverId: null, vehicleIds: [] }, now);
    expect(q.due && !q.skipped && q.alerts).toHaveLength(2);
  });
  it("a driver only gets their own papers", () => {
    const p = planDigest(user("driver", ["compliance_driver_pdp"]), [], data, { driverId: "d1", vehicleIds: [] }, now);
    expect(p.due && !p.skipped && p.alerts.map((a) => a.title)).toEqual(["PrDP: Sipho"]);
    expect(complianceFor({ role: "driver", userId: "u" }, data.compliance, { driverId: null, vehicleIds: [] })).toHaveLength(0);
  });
  it("drivers never get invoice, maintenance or money alerts even with prefs on", () => {
    const money = [
      ...invoiceAlerts([{ id: "i", issued_at: "2026-12-27T00:00:00Z", paid_at: null, period_start: "2026-12-01", period_end: "2026-12-15" }], new Date("2026-12-28T00:00:00Z")),
      ...maintenanceAlerts([{ key: "k", vehicle: "V", part: "Service", status: "overdue", dueKm: 1, dueDate: null }]),
      ...complianceAlerts([row({ days_remaining: 4 })], "/driver/documents"),
      { key: "compliance:driver_pdp:x:1", severity: "soon", tag: "t", title: "Pay R 1 200 now", body: "", href: "/" },
    ];
    const prefs = emailOn(["invoice_issued", "maintenance_overdue", "compliance_driver_pdp"]);
    const out = filterForDigest(money, "driver", prefs, []);
    expect(out.map((a) => a.key.split(":")[0])).toEqual(["compliance"]);
    expect(JSON.stringify(out)).not.toMatch(/R\s?\d/);
  });
  it("a role cannot receive a type outside its list", () => {
    const out = filterForDigest(maintenanceAlerts([{ key: "k", vehicle: "V", part: "S", status: "overdue", dueKm: 1, dueDate: null }]), "dispatcher", emailOn(["maintenance_overdue"]), []);
    expect(out).toHaveLength(0);
  });
});

describe("cron route registration", () => {
  it("is a public bearer path", () => {
    expect(isPublicBearerApiPath("/api/cron/notification-digest")).toBe(true);
  });
});
