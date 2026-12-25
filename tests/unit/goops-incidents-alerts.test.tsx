import { describe, expect, it } from "vitest";

import { alertTypeOf, resolveChannels, typesForRole } from "@/features/notifications/lib/alert-types";
import { incidentAlerts, type IncidentAlertRow } from "@/features/notifications/lib/alerts";
import { resolveIncidentVehicle } from "@/features/incidents/lib/form";
import { offRoadVehicleIds, vehicleOffRoadNow } from "@/features/vehicles/lib/incident-off-road";

const NOW = new Date("2026-03-10T08:00:00Z");
const H = 3_600_000;
const at = (h: number) => new Date(NOW.getTime() + h * H).toISOString();
const row = (o: Partial<IncidentAlertRow> = {}): IncidentAlertRow => ({
  id: "i1", reference_code: "INC-2026-0001", status: "reported", police_reported: false,
  police_legal_deadline_at: at(72), police_nudge_deadline_at: at(48), created_at: at(-2), updated_at: at(-2), registration: "CA 123-456", ...o,
});
const office = { now: NOW, role: "office" as const, canFollowup: true };
const keys = (rs: IncidentAlertRow[], o = office) => incidentAlerts(rs, o).map((a) => a.key);

describe("incident alerts", () => {
  it("incident_reported: office, non-draft, last 7 days, links to /incidents", () => {
    const [a] = incidentAlerts([row()], office);
    expect(a).toMatchObject({ key: "incident:reported:i1", title: "Incident INC-2026-0001 reported (CA 123-456)", href: "/incidents/i1" });
    expect(keys([row({ status: "draft" })])).toEqual([]);
    expect(keys([row({ created_at: at(-24 * 8) })])).not.toContain("incident:reported:i1");
  });

  it("police due soon vs overdue", () => {
    expect(keys([row({ police_legal_deadline_at: at(20), police_nudge_deadline_at: at(5) })])).toContain("incident:police_soon:i1");
    expect(keys([row()])).not.toContain("incident:police_soon:i1"); // nudge 48h away, legal 72h away
    const overdue = incidentAlerts([row({ police_legal_deadline_at: at(-1), police_nudge_deadline_at: at(-20) })], office);
    expect(overdue.map((a) => a.key)).toContain("incident:police_overdue:i1");
    expect(overdue.map((a) => a.key)).not.toContain("incident:police_soon:i1");
    expect(overdue.find((a) => a.key.includes("overdue"))).toMatchObject({ severity: "overdue", title: "Police report overdue — INC-2026-0001" });
    expect(keys([row({ police_reported: true, police_legal_deadline_at: at(-1) })])).not.toContain("incident:police_overdue:i1");
  });

  it("soon alert shows the SAST legal deadline and the 24h nudge", () => {
    const a = incidentAlerts([row({ police_legal_deadline_at: "2026-03-11T08:00:00Z", police_nudge_deadline_at: at(5) })], office).find((x) => x.key.includes("soon"))!;
    expect(a.title).toBe("Police report due soon — INC-2026-0001");
    expect(a.body).toContain("11/03/2026 10:00 SAST");
    expect(a.body).toContain("Report within 24 hours");
  });

  it("driver: police alerts only, links to /driver/incidents, no reported or follow-up", () => {
    const d = { now: NOW, role: "driver" as const, canFollowup: false };
    const list = incidentAlerts([row({ police_legal_deadline_at: at(-1), status: "assessed", updated_at: at(-1) })], d);
    expect(list.map((a) => a.key)).toEqual(["incident:police_overdue:i1"]);
    expect(list[0].href).toBe("/driver/incidents/i1");
  });

  it("follow-up alert: key carries the status, needs follow-up access and a change in the last 7 days", () => {
    const r = row({ status: "assessed", police_reported: true, updated_at: at(-5) });
    expect(keys([r])).toContain("incident:followup:i1:assessed");
    expect(keys([r], { ...office, canFollowup: false })).not.toContain("incident:followup:i1:assessed");
    expect(keys([{ ...r, updated_at: at(-24 * 9) }])).not.toContain("incident:followup:i1:assessed");
    expect(keys([{ ...r, status: "closed" }])).toContain("incident:followup:i1:closed"); // new state, unread again
  });

  it("never carries rand amounts, injury text or ID numbers", () => {
    const all = incidentAlerts(
      [row({ police_legal_deadline_at: at(-1) }), row({ id: "i2", status: "repair_approved", police_reported: true, updated_at: at(-1), police_legal_deadline_at: at(-1) })],
      office
    );
    const text = all.map((a) => `${a.title} ${a.body}`).join(" ");
    expect(text).not.toMatch(/\bR\s?\d|injur|fatal|\bID\b/i);
  });

  it("00117 preferences: role catalogue, user and org defaults switch alerts off", () => {
    expect(typesForRole("driver").map((t) => t.id)).toEqual(expect.arrayContaining(["incident_police_deadline_soon", "incident_police_deadline_overdue"]));
    expect(typesForRole("driver").map((t) => t.id)).not.toContain("incident_reported");
    expect(typesForRole("supervisor").map((t) => t.id)).not.toContain("incident_reported");
    expect(typesForRole("dispatcher").map((t) => t.id)).not.toContain("incident_followup_updated");
    expect(typesForRole("manager").map((t) => t.id)).toContain("incident_followup_updated");
    const a = incidentAlerts([row({ police_legal_deadline_at: at(-1) })], office);
    const types = a.map((x) => alertTypeOf(x));
    expect(types).toEqual(["incident_reported", "incident_police_deadline_overdue"]);
    const userOff = [{ alert_type: "incident_police_deadline_overdue", in_app: false, email: false }];
    expect(resolveChannels("incident_police_deadline_overdue", userOff, []).inApp).toBe(false);
    expect(resolveChannels("incident_reported", userOff, [{ alert_type: "incident_reported", in_app: false, email: false }]).inApp).toBe(false);
    expect(resolveChannels("incident_reported", [], []).inApp).toBe(true);
  });
});

describe("vehicle off-road badge", () => {
  it("covers today: from <= today and (to null or >= today)", () => {
    expect(vehicleOffRoadNow({ off_road_from: "2026-03-01", off_road_to: null }, "2026-03-10")).toBe(true);
    expect(vehicleOffRoadNow({ off_road_from: "2026-03-01", off_road_to: "2026-03-10" }, "2026-03-10")).toBe(true);
    expect(vehicleOffRoadNow({ off_road_from: "2026-03-01", off_road_to: "2026-03-09" }, "2026-03-10")).toBe(false);
    expect(vehicleOffRoadNow({ off_road_from: "2026-03-11", off_road_to: null }, "2026-03-10")).toBe(false);
    expect(vehicleOffRoadNow({ off_road_from: null, off_road_to: null }, "2026-03-10")).toBe(false);
    expect([...offRoadVehicleIds([{ vehicle_id: "a", off_road_from: "2026-03-01", off_road_to: null }, { vehicle_id: "b", off_road_from: null, off_road_to: null }], "2026-03-10")]).toEqual(["a"]);
  });
});

describe("vehicle prefill priority is independent of query order", () => {
  it("in-progress > standing assignment > next trip today", () => {
    expect(resolveIncidentVehicle({ activeVehicleId: "A", assignedVehicleId: "S", nextTripVehicleId: "N" })).toBe("A");
    expect(resolveIncidentVehicle({ activeVehicleId: "", assignedVehicleId: "S", nextTripVehicleId: "N" })).toBe("S");
    // trips resolve first: next-trip fills in, then the assignment arrives and wins
    expect(resolveIncidentVehicle({ activeVehicleId: "", assignedVehicleId: "", nextTripVehicleId: "N" })).toBe("N");
    expect(resolveIncidentVehicle({ activeVehicleId: "", assignedVehicleId: "S", nextTripVehicleId: "N" })).toBe("S");
    expect(resolveIncidentVehicle({ activeVehicleId: "", assignedVehicleId: "", nextTripVehicleId: "" })).toBe("");
  });
});
