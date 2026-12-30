import { describe, expect, it } from "vitest";

import { dateSA, inputToIso, inputToIsoDateTime, isoToInput, sortStatementDesc, statementTag, zar } from "@/features/rental/lib/format";
import {
  canChargeFine, driverStanding, fineDeadlineText, isAllOk, setAllOk, toggleIssue, vehicleBadge, vehicleShortReason,
} from "@/lib/rental/logic";

const N = "\u00A0";

describe("rand and date formatting", () => {
  it("formats Rand with one consistent pattern", () => {
    expect(zar(12500)).toBe(`R${N}12${N}500,00`);
    expect(zar(0)).toBe(`R${N}0,00`);
    expect(zar(-4600)).toBe(`-R${N}4${N}600,00`);
    expect(zar(2500.5)).toBe(`R${N}2${N}500,50`);
    expect(zar(null)).toBe(`R${N}0,00`);
  });
  it("shows South African dates and parses DD/MM/YYYY", () => {
    expect(dateSA("2026-12-31")).toBe("31 Dec 2026");
    expect(dateSA("2026-12-31T22:30:00Z")).toBe("1 Jan 2027"); // SAST
    expect(isoToInput("2026-12-31")).toBe("31/12/2026");
    expect(inputToIso("31/12/2026")).toBe("2026-12-31");
    expect(inputToIso("12/31/2026")).toBeNull();
    expect(inputToIsoDateTime("31/12/2026 18:30")).toBe("2026-12-31T16:30:00.000Z");
  });
});

describe("statement", () => {
  const rows = [
    { id: "a", due_date: "2027-01-02", created_at: "2026-12-30T08:00:00Z" },
    { id: "b", due_date: null, created_at: "2025-12-28T08:00:00Z" },
    { id: "c", due_date: "2025-12-14", created_at: "2026-12-30T08:00:00Z" },
    { id: "d", due_date: "2027-01-09", created_at: "2026-12-30T08:00:00Z" },
  ];
  it("sorts strictly newest first by effective date", () => {
    expect(sortStatementDesc(rows).map((r) => r.id)).toEqual(["d", "a", "b", "c"]);
  });
  it("tags deposit and scheduled rows apart from rent", () => {
    const today = "2026-12-30";
    expect(statementTag({ entry_type: "deposit_in", bucket: "deposit" }, today)).toBe("deposit");
    expect(statementTag({ label: "Deposit top-up", due_date: "2026-12-01" }, today)).toBe("deposit");
    expect(statementTag({ entry_type: "rent", due_date: "2027-01-04" }, today)).toBe("scheduled");
    expect(statementTag({ entry_type: "rent", due_date: "2026-12-21" }, today)).toBeNull();
    expect(statementTag({ entry_type: "payment", due_date: "2027-01-04" }, today)).toBeNull();
  });
});

describe("badges", () => {
  const base = { endType: null, agreementStatus: "active", driverStatus: "approved", closedDebtOpen: 0, closedDebtWrittenOff: 0, overCap: false, overdue: 0 };
  it("an absconded or written-off driver is never Paid up", () => {
    expect(driverStanding({ ...base, endType: "absconding", agreementStatus: "ended", closedDebtOpen: 5400 })).toEqual({ label: "Absconded", tone: "bad" });
    expect(driverStanding({ ...base, endType: "normal", agreementStatus: "ended", closedDebtWrittenOff: 100 }).label).toBe("Written off");
    expect(driverStanding({ ...base, agreementStatus: "ended", closedDebtOpen: 10 }).label).toBe("Closed debt");
    expect(driverStanding(base).label).toBe("Paid up");
    expect(driverStanding({ ...base, overdue: 5 }).label).toBe("Overdue");
  });
  it("an off-road car is never Worth running", () => {
    expect(vehicleBadge("missing", "worth_running")).toEqual({ label: "Missing", tone: "bad" });
    expect(vehicleBadge("impounded", "worth_running").label).toBe("Impounded");
    expect(vehicleBadge("workshop", "worth_running")).toEqual({ label: "Off road", tone: "warn" });
    expect(vehicleBadge("rented", "worth_running").label).toBe("Worth running");
    expect(vehicleBadge("rented", "watch").tone).toBe("warn");
  });
  it("short reasons", () => {
    const r = { openAlerts: 0, overdueArrears: 0, netCash: 10, upkeepPct: 5, downtimeDays: 0, verdict: "worth_running" };
    expect(vehicleShortReason({ ...r, status: "missing" })).toBe("Vehicle unrecovered");
    expect(vehicleShortReason({ ...r, openAlerts: 1 })).toBe("1 open alert");
    expect(vehicleShortReason(r)).toBe("On time");
  });
});

describe("check-in toggles and fines", () => {
  it("All OK and defects are mutually exclusive", () => {
    let issues = toggleIssue([], "brakes", true);
    expect(isAllOk(issues)).toBe(false);
    issues = toggleIssue(issues, "tyres", true);
    expect(issues).toEqual(["brakes", "tyres"]);
    expect(isAllOk(setAllOk())).toBe(true);
    expect(toggleIssue(issues, "brakes", false)).toEqual(["tyres"]);
    expect(isAllOk(toggleIssue(toggleIssue(issues, "brakes", false), "tyres", false))).toBe(true);
  });
  it("transferred / resolved fines cannot be charged; the deadline line matches the status", () => {
    expect(canChargeFine({ status: "transferred" })).toBe(false);
    expect(canChargeFine({ status: "accepted" })).toBe(false);
    expect(canChargeFine({ status: "nominated", charged_at: "2026-12-01" })).toBe(false);
    expect(canChargeFine({ status: "received" })).toBe(true);
    const f = (status: string, d: string) => fineDeadlineText({ status, nominationDeadline: d }, "2026-12-30", dateSA);
    expect(f("transferred", "2026-12-27")).toBe("Nomination deadline 27 Dec 2026 · resolved (transferred)");
    expect(f("received", "2026-12-27")).toBe("Nomination deadline 27 Dec 2026 · 3 days overdue");
    expect(f("received", "2027-01-04")).toBe("Nomination deadline 4 Jan 2027 · in 5 days");
  });
});

import { daysLabel } from "@/features/rental/lib/format";
import { evaluateRentalVehicles } from "@/lib/rental/logic";

describe("round 3 polish", () => {
  it("pluralises days", () => {
    expect([0, 1, 8].map(daysLabel)).toEqual(["0 days", "1 day", "8 days"]);
  });
  it("a rental driver with no car is 'No car', not 'Paid up'", () => {
    const base = { endType: null, agreementStatus: null, driverStatus: "approved", closedDebtOpen: 0, closedDebtWrittenOff: 0, overCap: false, overdue: 0 };
    expect(driverStanding({ ...base, hasActiveAgreement: false })).toEqual({ label: "No car", tone: "muted" });
    expect(driverStanding({ ...base, agreementStatus: "active", hasActiveAgreement: true }).label).toBe("Paid up");
    expect(driverStanding({ ...base, hasActiveAgreement: false, overdue: 50 }).label).toBe("Overdue");
  });
  it("a missing car shows no weekly km, real off-road days and its closed debt", () => {
    const range = { from: "2026-12-01", to: "2026-12-31" };
    const raw = (id: string, extra = {}) => ({
      vehicleId: id, vehicleName: id, registration: null, rentCharged: 0, rentCollected: 4000, overdueArrears: 0,
      maintenanceCost: 0, maintenanceRecords: 0, impoundDays: 0, workshopDays: 0, ...extra,
    });
    const { rows } = evaluateRentalVehicles({
      vehicles: [raw("A"), raw("E", { missingDays: 12, closedDebt: 5400 })],
      items: [], incidents: [], range,
      signals: new Map([
        ["A", { status: "rented", latestOdometer: 40000, weeklyKm: 840, openAlerts: 0 }],
        ["E", { status: "missing", latestOdometer: 40700, weeklyKm: 700, openAlerts: 0 }],
      ]),
    });
    const e = rows.find((r) => r.vehicleId === "E")!;
    expect(e.weeklyKm).toBeNull();
    expect(e.downtimeDays).toBe(12);
    expect(e.closedDebt).toBe(5400);
    expect(e.reasons).toContain("Closed-rental debt outstanding");
    expect(vehicleBadge(e.status, e.verdict).label).toBe("Missing");
    expect(rows.find((r) => r.vehicleId === "A")!.weeklyKm).toBe(840);
  });
});
