import { describe, expect, it } from "vitest";

import {
  addDays,
  bandForScore,
  computeFlatPay,
  computeVariablePay,
  evaluateProfitability,
  flatPeriodFactor,
  isRatingRange,
  marginPct,
  marginScore,
  rangeDays,
  resolvePayConfig,
  resolveRange,
  type PayConfig,
  type RawCombination,
} from "@/lib/profitability/engine";
import { payConfigInputSchema } from "@/lib/profitability/pay-schema";

const row = (over: Partial<RawCombination> = {}): RawCombination => ({
  driverId: "d1",
  driverName: "Driver One",
  vehicleId: "v1",
  vehicleName: "Van 1",
  vehicleRegistration: "DEMO 001 GP",
  trips: 20,
  revenue: 40_000,
  fuelCost: 8_000,
  fuelRecords: 6,
  fuelUnpriced: 0,
  maintenanceCost: 4_000,
  maintenanceRecords: 2,
  ...over,
});

const MONTH = { from: "2026-12-01", to: "2026-12-30" }; // 30 days
const WEEK = { from: "2026-12-22", to: "2026-12-28" }; // 7 days

const evalOne = (
  r: RawCombination,
  cfg: PayConfig = { mode: "none" },
  range = MONTH
) => evaluateProfitability({ rows: [r], range, payOverrides: { [r.driverId]: cfg }, orgDefault: null });

describe("driver pay modes", () => {
  it("none pays nothing", () => {
    expect(computeVariablePay({ mode: "none" }, { trips: 10, revenue: 5000 })).toBe(0);
    expect(computeFlatPay({ mode: "none" }, 1)).toBe(0);
  });
  it("per_trip = fixed amount x trips", () => {
    expect(computeVariablePay({ mode: "per_trip", perTripAmount: 450 }, { trips: 20, revenue: 40_000 })).toBe(9000);
  });
  it("percent_revenue = % of trip revenue", () => {
    expect(computeVariablePay({ mode: "percent_revenue", percentRevenue: 18 }, { trips: 20, revenue: 40_000 })).toBe(7200);
  });
  it("clamps nonsense inputs instead of paying negatives or >100%", () => {
    expect(computeVariablePay({ mode: "per_trip", perTripAmount: -5 }, { trips: 3, revenue: 0 })).toBe(0);
    expect(computeVariablePay({ mode: "percent_revenue", percentRevenue: 250 }, { trips: 1, revenue: 100 })).toBe(100);
  });
  it("flat_period is monthly and prorated by days", () => {
    expect(computeFlatPay({ mode: "flat_period", flatPeriodAmount: 9000 }, 1)).toBe(9000);
    expect(flatPeriodFactor("2026-12-01", "2026-12-31")).toBe(1);
    expect(flatPeriodFactor("2026-11-01", "2026-12-31")).toBe(2);
    expect(flatPeriodFactor("2026-12-01", "2026-12-07")).toBeCloseTo(7 / 30.4375, 3);
  });
  it("uses the driver override, then the organisation default, then none", () => {
    const ovr = { d1: { mode: "per_trip", perTripAmount: 10 } as PayConfig };
    const def: PayConfig = { mode: "percent_revenue", percentRevenue: 5 };
    expect(resolvePayConfig("d1", ovr, def).mode).toBe("per_trip");
    expect(resolvePayConfig("d2", ovr, def).mode).toBe("percent_revenue");
    expect(resolvePayConfig("d2", ovr, null).mode).toBe("none");
    expect(resolvePayConfig("d1", new Map([["d1", def]]), null).mode).toBe("percent_revenue");
  });
  it("splits a driver's flat pay across their vehicles by trip share (no double pay)", () => {
    const rows = [row({ vehicleId: "v1", trips: 15, revenue: 30_000 }), row({ vehicleId: "v2", trips: 5, revenue: 10_000 })];
    const res = evaluateProfitability({
      rows,
      range: { from: "2026-12-01", to: "2026-12-31" },
      payOverrides: { d1: { mode: "flat_period", flatPeriodAmount: 8000 } },
      orgDefault: null,
    });
    expect(res.rows.map((r) => r.driverPay)).toEqual([6000, 2000]);
    expect(res.summary.driverPay).toBe(8000);
  });
});

describe("net contribution and margin", () => {
  it("net = revenue - fuel - maintenance - driver pay", () => {
    const r = evalOne(row(), { mode: "per_trip", perTripAmount: 450 }).rows[0];
    expect(r.driverPay).toBe(9000);
    expect(r.netContribution).toBe(40_000 - 8_000 - 4_000 - 9_000);
    expect(r.marginPct).toBe(47.5);
  });
  it("margin is null when there is no revenue", () => {
    expect(marginPct(-100, 0)).toBeNull();
    const r = evalOne(row({ revenue: 0, trips: 0 })).rows[0];
    expect(r.marginPct).toBeNull();
    expect(r.rating).toBe("unrated");
  });
});

describe("non-overlapping margin scoring", () => {
  it("the score depends on net margin only, not on the fuel / maintenance split", () => {
    // Same 12,000 total cost, split two different ways: identical score and band.
    const a = evalOne(row({ fuelCost: 11_000, maintenanceCost: 1_000 })).rows[0];
    const b = evalOne(row({ fuelCost: 1_000, maintenanceCost: 11_000 })).rows[0];
    expect(a.netContribution).toBe(b.netContribution);
    expect(a.score).toBe(b.score);
    expect(a.band).toBe(b.band);
    // ...while the diagnostics differ.
    expect(a.fuelRatioPct).not.toBe(b.fuelRatioPct);
  });
  it("scores 0-100 and bands Green / Amber / Red", () => {
    expect(marginScore(-30)).toBe(0);
    expect(marginScore(25)).toBe(50);
    expect(marginScore(80)).toBe(100);
    expect(bandForScore(60)).toBe("green");
    expect(bandForScore(59)).toBe("amber");
    expect(bandForScore(20)).toBe("amber");
    expect(bandForScore(19)).toBe("red");
  });
  it("assigns bands from the margin", () => {
    const green = evalOne(row({ fuelCost: 4_000, maintenanceCost: 2_000 })).rows[0]; // 85%
    const amber = evalOne(row({ fuelCost: 18_000, maintenanceCost: 12_000 })).rows[0]; // 25%
    const red = evalOne(row({ fuelCost: 25_000, maintenanceCost: 12_000 })).rows[0]; // 7.5%
    expect([green.band, amber.band, red.band]).toEqual(["green", "amber", "red"]);
  });
  it("shows fuel and maintenance ratios as diagnostics beside a rating", () => {
    const r = evalOne(row()).rows[0];
    expect(r.fuelRatioPct).toBe(20);
    expect(r.maintenanceRatioPct).toBe(10);
    expect(r.rating).toBe("rated");
  });
});

describe("Unrated / Provisional handling (never 0)", () => {
  it("no fuel records -> fuel is null, provisional, unrated, no band", () => {
    const r = evalOne(row({ fuelCost: null, fuelRecords: 0 })).rows[0];
    expect(r.fuelCost).toBeNull();
    expect(r.fuelMissing).toBe(true);
    expect(r.provisional).toBe(true);
    expect(r.rating).toBe("unrated");
    expect(r.band).toBeNull();
    expect(r.score).toBeNull();
  });
  it("no workshop bill in the period is R0 maintenance and does not block the rating", () => {
    const r = evalOne(row({ maintenanceCost: null, maintenanceRecords: 0 })).rows[0];
    expect(r.maintenanceCost).toBe(0);
    expect(r.maintenanceMissing).toBe(false);
    expect(r.provisional).toBe(false);
    expect(r.rating).toBe("rated");
    expect(r.band).not.toBeNull();
  });
  it("a zero-cost value with records is real data, not missing", () => {
    const r = evalOne(row({ maintenanceCost: 0, maintenanceRecords: 1 })).rows[0];
    expect(r.maintenanceMissing).toBe(false);
    expect(r.maintenanceCost).toBe(0);
  });
  it("unpriced fuel fill-ups make a row provisional, not R0", () => {
    const r = evalOne(row({ fuelUnpriced: 2 })).rows[0];
    expect(r.fuelPartial).toBe(true);
    expect(r.provisional).toBe(true);
    expect(r.band).toBeNull();
    expect(r.fuelCost).toBe(8000);
  });
  it("all fill-ups unpriced (null total) is missing fuel", () => {
    const r = evalOne(row({ fuelCost: null, fuelRecords: 3, fuelUnpriced: 3 })).rows[0];
    expect(r.fuelMissing).toBe(true);
  });
  it("summary flags provisional and counts rated vs unrated", () => {
    const res = evaluateProfitability({
      rows: [row(), row({ driverId: "d2", fuelCost: null, fuelRecords: 0 })],
      range: MONTH,
      payOverrides: {},
      orgDefault: null,
    });
    expect(res.summary.provisional).toBe(true);
    expect(res.summary.rated).toBe(1);
    expect(res.summary.unrated).toBe(1);
    expect(res.summary.fuelCost).toBe(8000); // unknown fuel is left out, not added as 0 into a rating
  });
});

describe("<28 day vs >=28 day gating", () => {
  it("counts inclusive days", () => {
    expect(rangeDays("2026-12-01", "2026-12-01")).toBe(1);
    expect(rangeDays("2026-12-01", "2026-12-28")).toBe(28);
    expect(rangeDays("2026-12-28", "2026-12-01")).toBe(0);
    expect(rangeDays("nope", "2026-12-01")).toBe(0);
  });
  it("27 days is raw, 28 days is rated", () => {
    expect(isRatingRange("2026-12-01", "2026-12-27")).toBe(false);
    expect(isRatingRange("2026-12-01", "2026-12-28")).toBe(true);
  });
  it("raw view shows numbers only: no margin, ratios, score or band", () => {
    const res = evalOne(row(), { mode: "none" }, WEEK);
    const r = res.rows[0];
    expect(res.view).toBe("raw");
    expect(r.rating).toBe("raw");
    expect(r.netContribution).toBe(28_000);
    expect(r.marginPct).toBeNull();
    expect(r.fuelRatioPct).toBeNull();
    expect(r.score).toBeNull();
    expect(r.band).toBeNull();
    expect(res.summary.marginPct).toBeNull();
  });
  it("rated view shows margin and band", () => {
    const res = evalOne(row());
    expect(res.view).toBe("rated");
    expect(res.rows[0].band).not.toBeNull();
    expect(res.summary.marginPct).not.toBeNull();
  });
});

describe("range presets", () => {
  const today = "2026-12-28";
  it("daily = today, weekly = 7 days, monthly = 30 days (rating-eligible)", () => {
    expect(resolveRange("daily", today)).toEqual({ from: today, to: today });
    expect(rangeDays(resolveRange("weekly", today).from, today)).toBe(7);
    const m = resolveRange("monthly", today);
    expect(rangeDays(m.from, m.to)).toBe(30);
    expect(isRatingRange(m.from, m.to)).toBe(true);
  });
  it("custom uses valid dates, falls back to monthly when invalid or reversed", () => {
    expect(resolveRange("custom", today, { from: "2026-12-01", to: "2026-12-10" })).toEqual({ from: "2026-12-01", to: "2026-12-10" });
    expect(resolveRange("custom", today, { from: "2026-12-10", to: "2026-12-01" })).toEqual(resolveRange("monthly", today));
    expect(resolveRange("custom", today, { from: "x", to: "y" })).toEqual(resolveRange("monthly", today));
    expect(resolveRange("custom", today, { from: "2024-01-01", to: "2026-12-01" })).toEqual(resolveRange("monthly", today));
  });
  it("addDays crosses month and year ends", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
});

describe("pay config input validation", () => {
  const id = "0b1f3b2e-3b1c-4f6e-9a1b-111111111111";
  it("accepts valid modes and requires the matching amount", () => {
    expect(payConfigInputSchema.safeParse({ driverId: id, mode: "per_trip", perTripAmount: 450 }).success).toBe(true);
    expect(payConfigInputSchema.safeParse({ driverId: id, mode: "per_trip" }).success).toBe(false);
    expect(payConfigInputSchema.safeParse({ driverId: id, mode: "percent_revenue", percentRevenue: 101 }).success).toBe(false);
    expect(payConfigInputSchema.safeParse({ driverId: id, mode: "flat_period", flatPeriodAmount: -1 }).success).toBe(false);
    expect(payConfigInputSchema.safeParse({ driverId: null, mode: "none" }).success).toBe(true);
  });
  it("only drivers can inherit; unknown modes are rejected", () => {
    expect(payConfigInputSchema.safeParse({ driverId: id, mode: "inherit" }).success).toBe(true);
    expect(payConfigInputSchema.safeParse({ driverId: null, mode: "inherit" }).success).toBe(false);
    expect(payConfigInputSchema.safeParse({ driverId: id, mode: "hourly" }).success).toBe(false);
  });
});
