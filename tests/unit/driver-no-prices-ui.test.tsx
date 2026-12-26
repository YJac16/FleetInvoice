import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { StaffTripCard } from "@/features/driver-portal/components/staff-trip-card";
import { DriverFuelPage } from "@/features/fuel/components/driver-fuel-page";
import { hasPermission } from "@/lib/permissions";
import type { StaffTrip } from "@/types";

vi.mock("@/components/layout/org-context", () => ({
  useOrg: () => ({ can: (p: string) => hasPermission("driver", p as never) }),
}));
vi.mock("@/hooks/use-active-org-id", () => ({ useActiveOrgId: () => "org-1" }));
vi.mock("@/services/vehicles.service", () => ({ listVehicles: vi.fn(async () => []) }));
vi.mock("@/services/trip-assignments.service", () => ({ listMyDriverTrips: vi.fn(async () => []) }));
vi.mock("@/services/fuel-fillups.service", () => ({ logFuelFillup: vi.fn() }));

const root = path.resolve(__dirname, "../..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");

afterEach(() => cleanup());

describe("DriverFuelPage shows no prices", () => {
  it("has no unit price field and tells the driver the office handles the rest", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <DriverFuelPage />
      </QueryClientProvider>
    );
    expect(screen.getByLabelText(/Litres/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Odometer/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Station \/ receipt/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/price/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Amounts are optional/)).not.toBeInTheDocument();
    // Option B (demo 00094): the office prices every fill-up; the driver never does.
    expect(screen.getByText(/the office handles the rest/)).toBeInTheDocument();
  });

  it("never sends a unit price to logFuelFillup", () => {
    const src = read("features/fuel/components/driver-fuel-page.tsx");
    expect(src).not.toMatch(/unitPrice|unit_price|parseOptionalNumber|total_amount|currency/);
  });

  // Rule deliberately changed (GoOps v2 fuel option B): the admin page no
  // longer collects a unit price either; the rate table / slip review prices.
  it("the admin fuel page and schema no longer collect a unit price", () => {
    expect(read("features/fuel/schemas/fuel-fillup.ts")).not.toMatch(/unit_price/);
    expect(read("features/fuel/components/fuel-fillups-page.tsx")).not.toMatch(/unitPrice: parseOptionalNumber/);
  });
});

describe("StaffTripCard shows no rate", () => {
  const trip = {
    id: "t1",
    organisation_id: "org-1",
    route_id: null,
    schedule_id: null,
    company_id: null,
    planned_start: "2026-10-27T16:00:00.000Z",
    planned_end: null,
    status: "completed",
    generation_key: null,
    notes: null,
    service_locations: null,
    created_by: null,
    created_at: "2026-10-27T00:00:00.000Z",
    updated_at: "2026-10-27T00:00:00.000Z",
    deleted_at: null,
    is_staff_transport: true,
    staff_company: null,
    area_text: "Depot → Airport",
    pax_count: 1,
    opening_km: 100,
    closing_km: 150,
    total_km: 50,
    waybill_confirmed_at: null,
    staff_started_at: null,
    staff_completed_at: null,
    companies: null,
  } as unknown as StaffTrip;

  it("renders no rand amount", () => {
    const { container } = render(<StaffTripCard trip={trip} />);
    expect(container.textContent).not.toMatch(/R\s?\d/);
  });

  it("has no showRate prop and does not import the flat rate", () => {
    const src = read("features/driver-portal/components/staff-trip-card.tsx");
    expect(src).not.toMatch(/showRate|STAFF_TRANSPORT_FLAT_RATE_ZAR/);
    expect(read("lib/constants.ts")).toMatch(/export const STAFF_TRANSPORT_FLAT_RATE_ZAR/);
  });
});

describe("report-kinds comment matches the code", () => {
  it("names permissions, not stale role claims", () => {
    const src = read("features/reports/lib/report-kinds.ts");
    expect(src).not.toMatch(/dispatcher sees invoices only|supervisor loses it/);
    expect(src).toMatch(/invoices:view/);
    expect(src).toMatch(/payroll:view/);
  });
});
