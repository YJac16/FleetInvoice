import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { incidentAccess } from "@/lib/incidents/access";
import { computePoliceDeadlines, formatSastDateTime, isSaPublicHoliday, saEasterSunday } from "@/lib/incidents/deadline";
import { enrichStations, findNearestSapsStations, haversineKm, SAPS_DATASET } from "@/lib/incidents/saps-stations";
import sapsData from "@/lib/incidents/saps-stations.json";

const SAPS_STATION_COUNT = sapsData.stations.length;
import {
  BASIC_INCIDENT_STATUSES,
  DAMAGE_AREAS,
  FOLLOWUP_INCIDENT_STATUSES,
  PHOTO_TAGS,
  isFollowupStatus,
} from "@/lib/incidents/types";
import { moduleForPermission } from "@/lib/entitlements";
import { hasPermission, type Permission } from "@/lib/permissions";
import { ALERT_GROUPS, ALERT_TYPES, typesForRole } from "@/features/notifications/lib/alert-types";
import { incidentFilePath } from "@/services/incidents.service";

describe("types mirror 00120", () => {
  const sql = readFileSync("supabase/migrations/00120_incidents.sql", "utf8");
  it("statuses, damage areas and photo tags match the SQL check constraints", () => {
    for (const s of [...BASIC_INCIDENT_STATUSES, ...FOLLOWUP_INCIDENT_STATUSES]) expect(sql).toContain(`'${s}'`);
    expect([...BASIC_INCIDENT_STATUSES, ...FOLLOWUP_INCIDENT_STATUSES]).toHaveLength(9);
    expect(DAMAGE_AREAS).toHaveLength(9);
    for (const a of DAMAGE_AREAS) expect(sql).toContain(`'${a}'`);
    expect(PHOTO_TAGS).toHaveLength(14);
    for (const t of PHOTO_TAGS) expect(sql).toContain(`'${t}'`);
    expect(isFollowupStatus("claim_lodged")).toBe(true);
    expect(isFollowupStatus("police_reported")).toBe(false);
  });
});

describe("SA public holidays", () => {
  it("Easter 2026 is Sunday 5 April; Good Friday and Family Day are holidays", () => {
    expect(saEasterSunday(2026)).toBe("2026-04-05");
    expect(isSaPublicHoliday("2026-04-03")).toBe(true);
    expect(isSaPublicHoliday("2026-04-06")).toBe(true);
    expect(isSaPublicHoliday("2026-04-04")).toBe(false);
  });
  it("Christmas 2026 (Friday) and Goodwill (Saturday) are holidays; no Monday observance for Saturdays", () => {
    expect(isSaPublicHoliday("2026-12-25")).toBe(true);
    expect(isSaPublicHoliday("2026-12-26")).toBe(true);
    expect(isSaPublicHoliday("2026-12-28")).toBe(false);
  });
  it("Women's Day 2026 falls on a Sunday, so Monday 10 August is observed", () => {
    expect(isSaPublicHoliday("2026-08-09")).toBe(true);
    expect(isSaPublicHoliday("2026-08-10")).toBe(true);
    expect(isSaPublicHoliday("2026-08-11")).toBe(false);
  });
  it("covers all ten fixed days", () => {
    for (const d of ["01-01", "03-21", "04-27", "05-01", "06-16", "08-09", "09-24", "12-16", "12-25", "12-26"]) {
      expect(isSaPublicHoliday(`2027-${d}`)).toBe(true);
    }
  });
});

describe("police deadlines (NRTA s61(1)(f))", () => {
  const at = (iso: string) => new Date(iso);
  it("at the scene is satisfied and never overdue", () => {
    const r = computePoliceDeadlines({ occurredAt: at("2026-03-02T08:00:00Z"), anyInjuryOrFatality: false, reportedAtScene: true, now: at("2026-06-01T00:00:00Z") });
    expect(r.legalDeadlineAt.toISOString()).toBe("2026-03-02T08:00:00.000Z");
    expect(r.isOverdue).toBe(false);
  });
  it("injury or fatality: occurred + 24h, nudge the same", () => {
    const r = computePoliceDeadlines({ occurredAt: at("2026-03-02T08:00:00Z"), anyInjuryOrFatality: true, now: at("2026-03-02T09:00:00Z") });
    expect(r.legalDeadlineAt.toISOString()).toBe("2026-03-03T08:00:00.000Z");
    expect(r.nudgeDeadlineAt.toISOString()).toBe("2026-03-03T08:00:00.000Z");
    expect(r.isOverdue).toBe(false);
    expect(r.hoursRemaining).toBeCloseTo(23, 5);
  });
  it("damage only on a Monday: 23:59:59 SAST on Tuesday", () => {
    const r = computePoliceDeadlines({ occurredAt: at("2026-03-02T08:00:00Z"), anyInjuryOrFatality: false });
    expect(r.legalDeadlineAt.toISOString()).toBe("2026-03-03T21:59:59.000Z");
    expect(formatSastDateTime(r.legalDeadlineAt)).toBe("3 Mar 2026 · 23:59");
    expect(r.nudgeDeadlineAt.toISOString()).toBe("2026-03-03T08:00:00.000Z");
  });
  it("damage only on Friday skips the weekend; Thursday before Good Friday skips the long weekend", () => {
    const fri = computePoliceDeadlines({ occurredAt: at("2026-03-06T10:00:00Z"), anyInjuryOrFatality: false });
    expect(formatSastDateTime(fri.legalDeadlineAt)).toBe("9 Mar 2026 · 23:59");
    const thu = computePoliceDeadlines({ occurredAt: at("2026-04-02T10:00:00Z"), anyInjuryOrFatality: false });
    expect(formatSastDateTime(thu.legalDeadlineAt)).toBe("7 Apr 2026 · 23:59");
  });
  it("uses the SAST date: 23:30 UTC on Sunday is already Monday in SAST", () => {
    const r = computePoliceDeadlines({ occurredAt: at("2026-03-01T23:30:00Z"), anyInjuryOrFatality: false });
    expect(formatSastDateTime(r.legalDeadlineAt)).toBe("3 Mar 2026 · 23:59");
  });
  it("overdue and due soon", () => {
    const base = { occurredAt: at("2026-03-02T08:00:00Z"), anyInjuryOrFatality: true };
    expect(computePoliceDeadlines({ ...base, now: at("2026-03-03T10:00:00Z") }).isOverdue).toBe(true);
    expect(computePoliceDeadlines({ ...base, now: at("2026-03-03T10:00:00Z"), policeReported: true }).isOverdue).toBe(false);
    expect(computePoliceDeadlines({ ...base, now: at("2026-03-03T04:00:00Z") }).isDueSoon).toBe(true);
  });
});

describe("nearest SAPS stations", () => {
  it("ranks the 3 nearest for Cape Town CBD", () => {
    const r = findNearestSapsStations(-33.9249, 18.4241);
    expect(r).toHaveLength(3);
    expect(r[0].name).toBe("Cape Town Central");
    expect(r[0].distanceKm).toBeLessThan(2);
    expect(r.map((s) => s.distanceKm)).toEqual([...r.map((s) => s.distanceKm)].sort((a, b) => a - b));
    expect(r[0].emergencyFallback).toBe("10111");
    expect(r[0].phone).toBeNull();
    expect(r[0].directionsUrl).toBe(`https://www.google.com/maps/dir/?api=1&destination=${r[0].lat},${r[0].lon}`);
  });
  it("ranks Johannesburg stations for Johannesburg CBD", () => {
    const r = findNearestSapsStations(-26.2041, 28.0473);
    expect(r.map((s) => s.name)).toEqual(["Jeppe", "Jhb Central", "Hillbrow"]);
    expect(r.every((s) => s.distanceKm < 15)).toBe(true);
  });
  it("bundles the full SAPS GIS v1.2.5 list and matches the plan benchmark", () => {
    expect(SAPS_DATASET).toContain("1.2.5");
    expect(SAPS_STATION_COUNT).toBe(1158);
    const names = (lat: number, lon: number) => findNearestSapsStations(lat, lon).map((s) => s.name);
    expect(names(-33.9249, 18.4241)).toEqual(["Cape Town Central", "Table Bay Harbour", "Woodstock"]);
    expect(names(-33.9715, 18.6021)).toEqual(["Nyanga", "Gugulethu", "Delft"]);
    expect(names(-33.8943, 18.6294)).toEqual(["Bellville", "Bellville South", "Parow"]);
    expect(names(-26.1076, 28.0567)).toEqual(["Sandton", "Bramley", "Alexandra"]);
    expect(names(-26.1367, 28.2411)).toEqual(["OR Tambo Intern Airp", "Kempton Park", "Sebenza"]);
  });
  it("rounds to 0.1 km and haversine is sane", () => {
    expect(haversineKm(-33.9249, 18.4241, -26.2041, 28.0473)).toBeGreaterThan(1200);
    for (const s of findNearestSapsStations(-29.85, 31.02)) expect(s.distanceKm).toBe(Math.round(s.distanceKm * 10) / 10);
  });
  it("OSM enrichment only adds phone and address on a name or proximity match", () => {
    const base = findNearestSapsStations(-33.9249, 18.4241);
    const out = enrichStations(base, [
      { name: "Cape Town Central Police Station", lat: -33.9275, lon: 18.433, phone: "+27 21 467 8001", address: "Buitenkant Street" },
      { name: "Elsewhere", lat: 0, lon: 0, phone: "x", address: "y" },
    ]);
    expect(out[0].phone).toBe("+27 21 467 8001");
    expect(out[0].address).toBe("Buitenkant Street");
    expect(out[1].phone).toBeNull();
    expect(enrichStations(base, [])).toEqual(base);
  });
});

describe("permissions matrix (00120 RLS)", () => {
  const P = (role: string, p: Permission, owner = false) => hasPermission(role as never, p, owner);
  it("owner and admin have all five", () => {
    for (const p of ["incidents:view", "incidents:create", "incidents:manage", "incidents:followup", "incidents:injuries_view"] as Permission[]) {
      expect(P("organisation_admin", p)).toBe(true);
      expect(P("platform_owner", p)).toBe(true);
      expect(P("driver", "incidents:view", true)).toBe(true); // owner flag wins
      expect(P("manager", p, true)).toBe(true);
    }
  });
  it("manager: view, create, manage, followup; never injuries_view", () => {
    expect(["view", "create", "manage", "followup"].map((x) => P("manager", `incidents:${x}` as Permission))).toEqual([true, true, true, true]);
    expect(P("manager", "incidents:injuries_view")).toBe(false);
  });
  it("dispatcher: view, create, manage; no followup, no injuries_view", () => {
    expect(["view", "create", "manage"].map((x) => P("dispatcher", `incidents:${x}` as Permission))).toEqual([true, true, true]);
    expect(P("dispatcher", "incidents:followup")).toBe(false);
    expect(P("dispatcher", "incidents:injuries_view")).toBe(false);
  });
  it("supervisor: view only", () => {
    expect(P("supervisor", "incidents:view")).toBe(true);
    for (const x of ["create", "manage", "followup", "injuries_view"]) expect(P("supervisor", `incidents:${x}` as Permission)).toBe(false);
  });
  it("driver: view and create only", () => {
    expect(P("driver", "incidents:view")).toBe(true);
    expect(P("driver", "incidents:create")).toBe(true);
    for (const x of ["manage", "followup", "injuries_view"]) expect(P("driver", `incidents:${x}` as Permission)).toBe(false);
  });
  it("company manager and employee have no incident permissions", () => {
    for (const r of ["company_manager", "employee"]) for (const x of ["view", "create", "manage", "followup", "injuries_view"]) expect(P(r, `incidents:${x}` as Permission)).toBe(false);
  });
  it("module mapping: only followup needs the maintenance module", () => {
    expect(moduleForPermission("incidents:followup")).toBe("maintenance");
    for (const x of ["view", "create", "manage", "injuries_view"]) expect(moduleForPermission(`incidents:${x}` as Permission)).toBe("core");
  });
  it("incidentAccess: follow-up needs the permission and the maintenance module", () => {
    const on = () => true;
    const off = () => false;
    expect(incidentAccess("manager", false, on).followup).toBe(true);
    expect(incidentAccess("manager", false, off).followup).toBe(false);
    expect(incidentAccess("manager", false, on).injuries).toBe(false);
    expect(incidentAccess("organisation_admin", false, on).injuries).toBe(true);
    expect(incidentAccess("dispatcher", false, on).followup).toBe(false);
    expect(incidentAccess("driver", false, on)).toEqual({ view: true, create: true, manage: false, followup: false, injuries: false });
    expect(incidentAccess("supervisor", false, on).create).toBe(false);
    expect(incidentAccess("organisation_admin", true, off).followup).toBe(true); // platform owner bypasses the module
  });
});

describe("alert types", () => {
  it("adds the incidents group and 4 types with the right roles", () => {
    expect(ALERT_GROUPS.find((g) => g.id === "incidents")?.label).toBe("Accidents and incidents");
    const inc = ALERT_TYPES.filter((t) => t.group === "incidents");
    expect(inc.map((t) => t.id)).toEqual(["incident_reported", "incident_police_deadline_soon", "incident_police_deadline_overdue", "incident_followup_updated"]);
    const roles = (id: string) => ALERT_TYPES.find((t) => t.id === id)!.roles;
    expect(roles("incident_reported")).toEqual(["organisation_admin", "manager", "dispatcher"]);
    expect(roles("incident_police_deadline_soon")).toEqual(["organisation_admin", "manager", "dispatcher", "driver"]);
    expect(roles("incident_police_deadline_overdue")).toEqual(["organisation_admin", "manager", "dispatcher", "driver"]);
    expect(roles("incident_followup_updated")).toEqual(["organisation_admin", "manager"]);
  });
  it("drivers get only the deadline alerts; supervisors none; no amounts in labels", () => {
    expect(typesForRole("driver").filter((t) => t.group === "incidents").map((t) => t.id)).toEqual(["incident_police_deadline_soon", "incident_police_deadline_overdue"]);
    expect(typesForRole("supervisor").some((t) => t.group === "incidents")).toBe(false);
    expect(typesForRole("dispatcher").filter((t) => t.group === "incidents")).toHaveLength(3);
    for (const t of ALERT_TYPES.filter((t) => t.group === "incidents")) expect(t.label).not.toMatch(/\bR\s?\d|amount|claim/i);
  });
});

describe("service helpers", () => {
  it("builds <orgId>/<userId>/<file> paths and rejects unknown types", () => {
    expect(incidentFilePath("o1", "u1", "image/jpeg", "abc")).toBe("o1/u1/abc.jpg");
    expect(() => incidentFilePath("o1", "u1", "text/html", "abc")).toThrow();
  });
});
