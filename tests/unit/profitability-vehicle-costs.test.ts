import { describe, expect, it } from "vitest";

import {
  accidentCost,
  monthToDateRange,
  costItemAmount,
  driverPayByVehicle,
  evaluateProfitability,
  evaluateVehicles,
  flatPeriodFactor,
  type CostItem,
  type IncidentRow,
  type RawCombination,
  type RawVehicle,
} from "@/lib/profitability/engine";

const DEC = { from: "2026-12-01", to: "2026-12-31" };
const JAN = { from: "2027-01-01", to: "2027-01-31" };

const item = (over: Partial<CostItem> = {}): CostItem => ({
  id: "c1",
  vehicleId: "v1",
  kind: "finance",
  name: "Vehicle finance",
  frequency: "monthly",
  amount: 5_000,
  startDate: "2025-01-01",
  endDate: null,
  ...over,
});

const incident = (over: Partial<IncidentRow> = {}): IncidentRow => ({
  incidentId: "i1",
  referenceCode: "INC-2026-0001",
  vehicleId: "v1",
  driverId: "d1",
  driverName: "Driver One",
  occurredOn: "2026-12-10",
  excessAmount: 4_500,
  excessPaid: true,
  costDate: "2026-12-12",
  driverAtFault: "unknown",
  linkedBillCounted: false,
  ...over,
});

const vehicle = (over: Partial<RawVehicle> = {}): RawVehicle => ({
  vehicleId: "v1",
  vehicleName: "Van 1",
  vehicleRegistration: "DEMO 001 GP",
  trips: 10,
  revenue: 30_000,
  fuelCost: 6_000,
  fuelRecords: 4,
  fuelUnpriced: 0,
  maintenanceCost: 2_000,
  maintenanceRecords: 1,
  ...over,
});

const combo = (over: Partial<RawCombination> = {}): RawCombination => ({
  driverId: "d1",
  driverName: "Driver One",
  vehicleId: "v1",
  vehicleName: "Van 1",
  vehicleRegistration: "DEMO 001 GP",
  trips: 10,
  revenue: 30_000,
  fuelCost: 6_000,
  fuelRecords: 4,
  fuelUnpriced: 0,
  maintenanceCost: 2_000,
  maintenanceRecords: 1,
  ...over,
});

const evalVehicles = (v: RawVehicle[], items: CostItem[] = [], incidents: IncidentRow[] = [], range = DEC) =>
  evaluateVehicles({ vehicles: v, items, incidents, driverPay: new Map(), range });

describe("proration of monthly costs (flatPeriodFactor)", () => {
  it("a whole calendar month is exactly one month", () => {
    expect(costItemAmount(item(), DEC)).toBe(5_000);
    expect(costItemAmount(item(), JAN)).toBe(5_000);
  });
  it("a part month is prorated by days / 30.4375 using flatPeriodFactor", () => {
    const week = { from: "2026-12-01", to: "2026-12-07" };
    expect(costItemAmount(item(), week)).toBe(Math.round(5_000 * flatPeriodFactor(week.from, week.to) * 100) / 100);
    expect(costItemAmount(item(), week)).toBe(1_150); // 7 / 30.4375 = 0.23 of a month
  });
  it("starting part-way through the period counts only the active days", () => {
    const c = item({ startDate: "2026-12-16" }); // 16 days of 31
    expect(costItemAmount(c, DEC)).toBe(2_628.5); // 16 / 30.4375 = 0.5257 of a month
  });
  it("once-off costs count in full inside the range and not outside it", () => {
    const o = item({ kind: "custom", frequency: "once_off", amount: 900, startDate: "2026-12-20", endDate: null });
    expect(costItemAmount(o, DEC)).toBe(900);
    expect(costItemAmount(o, JAN)).toBe(0);
    expect(costItemAmount(o, { from: "2026-12-01", to: "2026-12-07" })).toBe(0);
  });
  it("insurance without dates is always active", () => {
    const ins = item({ kind: "insurance", startDate: null, amount: 1_800 });
    expect(costItemAmount(ins, DEC)).toBe(1_800);
  });
});

describe("paid-off finance", () => {
  const financed = item({ startDate: "2024-01-01", endDate: "2026-11-30" });
  it("stops counting after the last instalment", () => {
    expect(costItemAmount(financed, DEC)).toBe(0);
    expect(costItemAmount(financed, JAN)).toBe(0);
  });
  it("counts up to the end date inside a range that spans it", () => {
    expect(costItemAmount(financed, { from: "2026-10-01", to: "2026-12-31" })).toBe(10_000); // Oct + Nov
  });
  it("is zero before it starts", () => {
    expect(costItemAmount(item({ startDate: "2027-03-01" }), DEC)).toBe(0);
  });
  it("a paid-off vehicle carries no finance line in the vehicle view", () => {
    const r = evalVehicles([vehicle()], [financed]).rows[0];
    expect(r.financeCost).toBe(0);
    expect(r.hasFinance).toBe(true);
  });
});

describe("accidents", () => {
  it("count the excess once it is paid, dated by the paid date", () => {
    expect(accidentCost(incident(), DEC)).toBe(4_500);
    expect(accidentCost(incident(), JAN)).toBe(0);
    expect(accidentCost(incident({ excessPaid: false }), DEC)).toBe(0);
  });
  it("never double-count a linked workshop bill that is already maintenance", () => {
    const linked = incident({ linkedBillCounted: true });
    expect(accidentCost(linked, DEC)).toBe(0);
    const r = evalVehicles([vehicle({ maintenanceCost: 12_000 })], [], [linked]).rows[0];
    expect(r.accidentCost).toBe(0);
    expect(r.maintenanceCost).toBe(12_000);
    expect(r.totalCosts).toBe(6_000 + 12_000);
  });
  it("a linked bill outside the period does not hide the paid excess", () => {
    expect(accidentCost(incident({ linkedBillCounted: false }), DEC)).toBe(4_500);
  });
  it("always count against the vehicle, whoever was at fault", () => {
    for (const f of ["yes", "no", "unknown"] as const) {
      expect(evalVehicles([vehicle()], [], [incident({ driverAtFault: f })]).rows[0].accidentCost).toBe(4_500);
    }
  });
});

describe("not-at-fault driver in the Driver-Vehicle view", () => {
  const run = (fault: IncidentRow["driverAtFault"]) =>
    evaluateProfitability({
      rows: [combo()],
      range: DEC,
      incidents: [incident({ driverAtFault: fault })],
      payOverrides: {},
      orgDefault: null,
    }).rows[0];
  it("not at fault and unknown do not mark the driver down", () => {
    for (const f of ["no", "unknown"] as const) {
      const r = run(f);
      expect(r.accidentCost).toBe(0);
      expect(r.netContribution).toBe(30_000 - 6_000 - 2_000);
    }
  });
  it("at fault counts against that driver only", () => {
    const r = run("yes");
    expect(r.accidentCost).toBe(4_500);
    expect(r.netContribution).toBe(30_000 - 6_000 - 2_000 - 4_500);
    const other = evaluateProfitability({
      rows: [combo({ driverId: "d2", driverName: "Other" })],
      range: DEC,
      incidents: [incident({ driverAtFault: "yes" })],
      payOverrides: {},
      orgDefault: null,
    }).rows[0];
    expect(other.accidentCost).toBe(0);
  });
});

describe("fuel without a driver", () => {
  it("counts against the vehicle in the vehicle view", () => {
    // RPC total already includes driverless fill-ups
    const r = evalVehicles([vehicle({ fuelCost: 6_000 + 1_500, fuelRecords: 5 })]).rows[0];
    expect(r.fuelCost).toBe(7_500);
  });
  it("a Driver-Vehicle row carrying its trip share of driverless fuel is priced, not missing", () => {
    const r = evaluateProfitability({
      rows: [combo({ fuelCost: 750, fuelRecords: 1 })], // only an allocated share, no own fill-ups
      range: DEC,
      payOverrides: {},
      orgDefault: null,
    }).rows[0];
    expect(r.fuelMissing).toBe(false);
    expect(r.fuelCost).toBe(750);
  });
});

describe("no workshop bill", () => {
  it("is R0 maintenance and the vehicle can still be rated", () => {
    const r = evalVehicles([vehicle({ maintenanceCost: null, maintenanceRecords: 0 })]).rows[0];
    expect(r.maintenanceCost).toBe(0);
    expect(r.rating).toBe("rated");
  });
});

describe("vehicles with no trips", () => {
  const idle = vehicle({ vehicleId: "v2", vehicleName: "Idle van", trips: 0, revenue: 0, fuelCost: null, fuelRecords: 0, maintenanceCost: 0, maintenanceRecords: 0 });
  it("are listed with their costs and a loss", () => {
    const items = [item({ vehicleId: "v2" }), item({ id: "c2", vehicleId: "v2", kind: "insurance", startDate: null, amount: 1_800 })];
    const res = evalVehicles([vehicle(), idle], items);
    expect(res.rows).toHaveLength(2);
    const r = res.rows.find((x) => x.vehicleId === "v2")!;
    expect(r.revenue).toBe(0);
    expect(r.fuelCost).toBe(0); // idle: no fuel, no trips -> a known zero, not missing
    expect(r.fuelMissing).toBe(false);
    expect(r.totalCosts).toBe(6_800);
    expect(r.profit).toBe(-6_800);
    expect(r.marginPct).toBeNull();
    expect(r.rating).toBe("unrated");
  });
  it("a vehicle that drove but logged no fuel stays provisional with a dash", () => {
    const r = evalVehicles([vehicle({ fuelCost: null, fuelRecords: 0 })]).rows[0];
    expect(r.fuelCost).toBeNull();
    expect(r.provisional).toBe(true);
    expect(r.rating).toBe("unrated");
  });
});

describe("vehicle profit and custom lines", () => {
  it("profit = revenue - fuel - maintenance - driver pay - finance - insurance - accidents - custom", () => {
    const items = [
      item(),
      item({ id: "i", kind: "insurance", startDate: null, amount: 1_800 }),
      item({ id: "t", kind: "custom", name: "Tracker", amount: 250, startDate: "2026-01-01" }),
      item({ id: "o", kind: "custom", name: "Licence", frequency: "once_off", amount: 700, startDate: "2026-12-05", endDate: null }),
    ];
    const res = evaluateVehicles({
      vehicles: [vehicle()],
      items,
      incidents: [incident()],
      driverPay: new Map([["v1", 3_000]]),
      range: DEC,
    });
    const r = res.rows[0];
    expect(r.customCost).toBe(950);
    expect(r.customLines.map((l) => l.name).sort()).toEqual(["Licence", "Tracker"]);
    expect(r.totalCosts).toBe(6_000 + 2_000 + 3_000 + 5_000 + 1_800 + 4_500 + 950);
    expect(r.profit).toBe(30_000 - r.totalCosts);
    expect(res.summary.profit).toBe(r.profit);
    expect(res.view).toBe("rated");
  });
  it("driver pay per vehicle is summed from the Driver-Vehicle rows", () => {
    const ev = evaluateProfitability({
      rows: [combo(), combo({ driverId: "d2", driverName: "Two" })],
      range: DEC,
      payOverrides: { d1: { mode: "per_trip", perTripAmount: 100 }, d2: { mode: "per_trip", perTripAmount: 50 } },
      orgDefault: null,
    });
    expect(driverPayByVehicle(ev.rows).get("v1")).toBe(1_500);
  });
  it("short ranges show raw numbers only", () => {
    const r = evalVehicles([vehicle()], [], [], { from: "2026-12-01", to: "2026-12-07" });
    expect(r.view).toBe("raw");
    expect(r.rows[0].rating).toBe("raw");
    expect(r.rows[0].marginPct).toBeNull();
  });
});

describe("month-to-date range (dashboard card)", () => {
  it("runs from the 1st of the month through today", () => {
    expect(monthToDateRange("2026-12-29")).toEqual({ from: "2026-12-01", to: "2026-12-29" });
    expect(monthToDateRange("2027-01-03")).toEqual({ from: "2027-01-01", to: "2027-01-03" });
    expect(monthToDateRange("2027-01-01")).toEqual({ from: "2027-01-01", to: "2027-01-01" });
  });
  it("prorates monthly costs only up to today", () => {
    const mtd = monthToDateRange("2026-12-15"); // 15 days
    expect(costItemAmount(item(), mtd)).toBe(Math.round(5_000 * flatPeriodFactor(mtd.from, mtd.to) * 100) / 100);
    expect(costItemAmount(item(), mtd)).toBeLessThan(5_000);
    // finance that ends mid-month stops there
    expect(costItemAmount(item({ endDate: "2026-12-09" }), mtd)).toBe(
      Math.round(5_000 * flatPeriodFactor("2026-12-01", "2026-12-09") * 100) / 100
    );
  });
  it("a once-off dated after today is not counted yet", () => {
    const o = item({ kind: "custom", frequency: "once_off", amount: 900, startDate: "2026-12-20", endDate: null });
    expect(costItemAmount(o, monthToDateRange("2026-12-15"))).toBe(0);
    expect(costItemAmount(o, monthToDateRange("2026-12-29"))).toBe(900);
  });
});
