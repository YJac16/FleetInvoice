import { describe, expect, it } from "vitest";

import { alertTypeOf } from "@/features/notifications/lib/alert-types";
import { inboxAlertType, planDigest, type DigestUser, type OrgDigestData } from "@/features/notifications/lib/digest";

const NOW = new Date("2026-12-28T05:10:00Z");
const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const base: OrgDigestData = { compliance: [], pendingTrips: [] };
const user = (role: string, extra: Partial<DigestUser> = {}): DigestUser => ({ userId: "u1", email: "u@example.com", role, prefs: [], settings: null, ...extra });
const on = (...types: string[]) => types.map((t) => ({ alert_type: t, in_app: true, email: true }));
const run = (u: DigestUser, d: OrgDigestData, driverId: string | null = null) => {
  const r = planDigest(u, [], d, { driverId, vehicleIds: [] }, NOW);
  return r.due && !r.skipped ? r.alerts : [];
};

const data: OrgDigestData = {
  ...base,
  submissions: [
    { id: "t1", planned_start: ago(1), approved_at: ago(1), driver_ids: ["d1"] },
    { id: "t2", planned_start: ago(2), rejected_reason: "Wrong date", driver_ids: ["d1"] },
    { id: "t3", planned_start: ago(1), approved_at: ago(1), driver_ids: ["other"] },
  ],
  driverInbox: [
    { id: "a", owner_id: "d1", notification_type: "trip_assigned", title: "New trip", body: "Pickup 08:00", created_at: ago(1) },
    { id: "b", owner_id: "d1", notification_type: "trip_updated", title: "Trip changed", body: "Time moved", created_at: ago(1) },
    { id: "c", owner_id: "d1", notification_type: "trip_cancelled", title: "Trip cancelled", body: "", created_at: ago(1) },
    { id: "d", owner_id: "other", notification_type: "trip_assigned", title: "Not mine", body: "", created_at: ago(1) },
    { id: "e", owner_id: "d1", notification_type: "admin_message", title: "Hello", body: "", created_at: ago(1) },
    { id: "f", owner_id: "d1", notification_type: "trip_updated", title: "Old", body: "", created_at: ago(30) },
    { id: "g", owner_id: "d1", notification_type: "trip_updated", title: "Fare R450.00", body: "", created_at: ago(1) },
  ],
  adminInbox: [
    { id: "x", owner_id: "u1", notification_type: "driver_doc_review", title: "Document to review", body: "PrDP", created_at: ago(1) },
    { id: "y", owner_id: "u1", notification_type: "doc_rejected", title: "Document rejected", body: "", created_at: ago(1) },
    { id: "z", owner_id: "someone-else", notification_type: "driver_doc_review", title: "Other user's", body: "", created_at: ago(1) },
    { id: "w", owner_id: "u1", notification_type: "invitation_accepted", title: "Invite accepted", body: "", created_at: ago(1) },
  ],
};

describe("digest: trip results and inbox categories", () => {
  it("type mapping", () => {
    expect(inboxAlertType("driver", "trip_updated")).toBe("trip_changed");
    expect(inboxAlertType("driver", "admin_message")).toBeNull();
    expect(inboxAlertType("admin", "doc_rejected")).toBe("compliance_doc_rejected");
    expect(inboxAlertType("admin", "x_review")).toBe("compliance_doc_review");
    expect(alertTypeOf({ key: "inboxd:trip_changed:b", severity: "recent" })).toBe("trip_changed");
  });

  it("driver: own approved/rejected trips and own assigned/changed/cancelled inbox only; no money, no old, no other drivers", () => {
    const u = user("driver", { prefs: on("trip_submission_approved", "trip_submission_rejected", "trip_assigned", "trip_changed", "trip_cancelled") });
    const keys = run(u, data, "d1").map((a) => a.key);
    expect(keys).toEqual(expect.arrayContaining(["trip:t1:approved:" + ago(1).slice(0, 10), "trip:t2:rejected", "inboxd:trip_assigned:a", "inboxd:trip_changed:b", "inboxd:trip_cancelled:c"]));
    expect(keys.some((k) => k.includes(":d") && k.startsWith("inboxd:trip_assigned:d"))).toBe(false);
    expect(keys).not.toContain("inboxd:trip_changed:f");
    expect(keys).not.toContain("inboxd:trip_changed:g");
    expect(keys.some((k) => k.startsWith("trip:t3"))).toBe(false);
    expect(keys.some((k) => k.endsWith(":e"))).toBe(false);
  });

  it("driver prefs gate each category", () => {
    const u = user("driver", { prefs: [{ alert_type: "trip_cancelled", in_app: true, email: false }, ...on("trip_assigned")] });
    const keys = run(u, data, "d1").map((a) => a.key);
    expect(keys).toContain("inboxd:trip_assigned:a");
    expect(keys).not.toContain("inboxd:trip_cancelled:c");
  });

  it("office user: only own doc review/rejection rows; none of the driver categories", () => {
    const u = user("manager", { prefs: on("compliance_doc_review", "compliance_doc_rejected", "user_invitation", "trip_assigned") });
    const keys = run(u, data).map((a) => a.key);
    expect(keys).toContain("inboxd:compliance_doc_review:x");
    expect(keys).toContain("inboxd:compliance_doc_rejected:y");
    expect(keys).not.toContain("inboxd:compliance_doc_review:z");
    expect(keys.some((k) => k.startsWith("inboxd:trip_") || k.startsWith("trip:t1"))).toBe(false);
  });

  it("an office user does not receive another user's inbox even with prefs on", () => {
    const u = user("dispatcher", { userId: "nobody", prefs: on("compliance_doc_review") });
    expect(run(u, data)).toEqual([]);
  });
});
