import { describe, expect, it } from "vitest";

import { isPricedFill, needsPrice, slipDate } from "@/features/fuel/lib/fuel-pricing";
import type { FuelFillup } from "@/types";

// DEMO fixtures: fake prices.
const ORG = "org-demo";
const fill = (p: Partial<FuelFillup>): FuelFillup => ({
  id: Math.random().toString(36).slice(2),
  organisation_id: ORG,
  vehicle_id: "v1",
  driver_id: null,
  company_id: null,
  filled_at: "2099-01-10T08:00:00Z",
  odometer_km: 0,
  litres: 10,
  unit_price: null,
  total_amount: null,
  currency: "ZAR",
  station_name: null,
  notes: null,
  created_by: null,
  created_at: "",
  updated_at: "",
  deleted_at: null,
  fuel_type: "diesel_50ppm",
  price_status: "needs_price",
  ...p,
});

describe("slipDate", () => {
  it("is the Africa/Johannesburg calendar date", () => {
    expect(slipDate("2099-02-02T21:30:00Z")).toBe("2099-02-02"); // 23:30 SAST
    expect(slipDate("2099-02-02T22:30:00Z")).toBe("2099-02-03"); // 00:30 SAST
  });
});

describe("priced vs needs price", () => {
  it("needs_price is never a priced (R0) fill", () => {
    expect(isPricedFill(fill({}))).toBe(false);
    expect(needsPrice(fill({}))).toBe(true);
    expect(isPricedFill(fill({ price_status: "priced", total_amount: 100 }))).toBe(true);
    expect(isPricedFill(fill({ price_status: "priced", total_amount: 0 }))).toBe(true);
    expect(isPricedFill(fill({ price_status: null, total_amount: null }))).toBe(false);
  });
});
