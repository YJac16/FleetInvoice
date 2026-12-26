import { describe, expect, it } from "vitest";

import { canViewFuelVsIncome, FUEL_VS_INCOME_ROLES } from "@/lib/finance/fuel-vs-income-access";
import { openAssignment, tripDriverId } from "@/lib/trips/open-assignment";
import { APP_ROLES } from "@/lib/constants";

describe("Fuel vs income access (GO.md 10.9.3)", () => {
  it("roles live in one constant: organisation_admin only", () => {
    expect(FUEL_VS_INCOME_ROLES).toEqual(["organisation_admin"]);
  });
  it("platform owner and organisation_admin only", () => {
    expect(canViewFuelVsIncome(null, true)).toBe(true);
    for (const role of APP_ROLES) {
      expect(canViewFuelVsIncome(role, false), role).toBe(role === "organisation_admin");
    }
    expect(canViewFuelVsIncome(null, false)).toBe(false);
  });
});

describe("trip driver from the open assignment (GO.md 10.9.4)", () => {
  const rows = [
    { driver_id: "d-old", vehicle_id: "v-old", released_at: "2026-11-01T08:00:00Z" },
    { driver_id: "d-now", vehicle_id: "v-now", released_at: null },
  ];
  it("uses the row with released_at null", () => {
    expect(tripDriverId(rows)).toBe("d-now");
    expect(openAssignment(rows)?.vehicle_id).toBe("v-now");
  });
  it("no open row means no driver", () => {
    expect(tripDriverId([rows[0]])).toBeNull();
    expect(tripDriverId(null)).toBeNull();
  });
});
