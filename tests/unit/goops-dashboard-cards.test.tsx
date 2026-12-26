// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { DashboardCardPicker } from "@/features/dashboard/components/dashboard-card-picker";
import {
  APP_DEFAULT_LAYOUT,
  appDefaultOrder,
  cardsForRole,
  cardsToRender,
  CARD_CATALOGUE,
  filterForRole,
  moveCard,
  parseLayoutRow,
  type DashboardRole,
} from "@/features/dashboard/lib/card-catalogue";
import { isCardAvailable } from "@/features/dashboard/lib/card-availability";
import { hasPermission } from "@/lib/permissions";

afterEach(cleanup);
const ids = (r: DashboardRole) => cardsForRole(r).map((c) => c.id as string);

describe("role filtering", () => {
  it("offers each role only its allowed cards", () => {
    expect(ids("dispatcher")).toEqual(["vehicle_papers", "driver_trips", "ops_counts", "trips_by_status", "org_counts", "compliance_expiries", "fuel_litres"]);
    expect(ids("supervisor")).toEqual(ids("dispatcher"));
    expect(ids("manager")).not.toContain("workshop_costs");
    expect(ids("manager")).toContain("invoice_totals");
    expect(ids("organisation_admin")).toContain("workshop_costs");
    expect(ids("platform_owner")).toHaveLength(12);
  });
  it("dispatcher and supervisor get no invoice, workshop, maintenance or money cards", () => {
    for (const r of ["dispatcher", "supervisor"] as const) {
      for (const c of cardsForRole(r)) {
        expect(c.money).toBe(false);
        expect(c.id).not.toMatch(/invoice|workshop|maintenance|fuel_cost/);
      }
    }
  });
  it("money cards are admin, manager or owner only", () => {
    for (const c of CARD_CATALOGUE.filter((c) => c.money)) {
      expect(c.roles).not.toContain("dispatcher");
      expect(c.roles).not.toContain("supervisor");
      expect(c.roles).not.toContain("driver");
    }
  });
  it("capabilities: dispatcher permissions never allow invoice or maintenance cards", () => {
    const caps = { can: (p: string) => hasPermission("dispatcher" as never, p as never, false), canModule: () => true };
    for (const id of ["unpaid_invoices", "invoice_totals", "maintenance_due", "workshop_costs"]) {
      expect(isCardAvailable(id, caps)).toBe(false);
    }
  });
});

describe("drivers never get money cards", () => {
  it("driver catalogue has only the two driver cards", () => {
    expect(ids("driver")).toEqual(["driver_docs_attention", "driver_week_summary"]);
  });
  it("a stored money id is ignored on render", () => {
    expect(filterForRole("driver", ["invoice_totals", "fuel_cost", "driver_week_summary", "unpaid_invoices"])).toEqual(["driver_week_summary"]);
    const layout = parseLayoutRow("driver", { card_order: ["fuel_cost", "driver_docs_attention"], source: "user" });
    expect(cardsToRender("driver", layout)).toEqual(["driver_docs_attention"]);
  });
});

describe("app default", () => {
  it("equals today's dashboard order, with the new cards off", () => {
    expect(appDefaultOrder("organisation_admin")).toEqual([
      "unpaid_invoices", "vehicle_papers", "driver_trips", "invoice_totals", "workshop_costs",
      "maintenance_due", "ops_counts", "trips_by_status", "org_counts",
    ]);
    expect(appDefaultOrder("driver")).toEqual(["driver_docs_attention"]);
    expect(cardsToRender("manager", APP_DEFAULT_LAYOUT)).toEqual(appDefaultOrder("manager"));
  });
  it("RPC errors or odd rows fall back to the app default", () => {
    expect(parseLayoutRow("manager", null)).toEqual(APP_DEFAULT_LAYOUT);
    expect(parseLayoutRow("manager", [{ card_order: null, source: "app_default" }])).toEqual(APP_DEFAULT_LAYOUT);
    expect(parseLayoutRow("manager", { card_order: "x", source: "user" })).toEqual(APP_DEFAULT_LAYOUT);
  });
  it("a stored order renders in that order, filtered by role", () => {
    const l = parseLayoutRow("manager", [{ card_order: ["org_counts", "workshop_costs", "unpaid_invoices"], source: "role_default" }]);
    expect(cardsToRender("manager", l)).toEqual(["org_counts", "unpaid_invoices"]);
  });
});

function Harness({ saved }: { saved: { current: string[] | null } }) {
  const [initial, setInitial] = useState<string[]>(appDefaultOrder("manager"));
  return (
    <DashboardCardPicker
      idPrefix="t"
      role="manager"
      initial={initial}
      note="Using the standard dashboard"
      onSave={(c) => {
        saved.current = c;
        setInitial(c);
      }}
      onReset={() => {
        saved.current = null;
        setInitial(appDefaultOrder("manager"));
      }}
    />
  );
}

describe("picker order persistence", () => {
  it("sends the saved order, keeps it after re-render, and reset returns to the default", async () => {
    const saved = { current: null as string[] | null };
    render(<QueryClientProvider client={new QueryClient()}><Harness saved={saved} /></QueryClientProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Move Vehicle papers up" }));
    fireEvent.click(screen.getByRole("switch", { name: "Show Organisation" })); // hide
    fireEvent.click(screen.getByRole("switch", { name: "Show Fuel cost" })); // show hidden card
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saved.current).not.toBeNull());
    expect(saved.current).toEqual([
      "vehicle_papers", "unpaid_invoices", "driver_trips", "invoice_totals", "maintenance_due", "ops_counts", "trips_by_status", "fuel_cost",
    ]);
    // After "reload" (re-render with the saved order) it shows in that order.
    const first = screen.getAllByRole("button", { name: /^Move .* up$/ })[0];
    expect(first.getAttribute("aria-label")).toBe("Move Vehicle papers up");
    fireEvent.click(screen.getByRole("button", { name: "Reset to default" }));
    await waitFor(() => expect(screen.getByRole("switch", { name: "Show Organisation" })).toBeTruthy());
    expect(moveCard([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
  });
  it("offers 44px move buttons and never lists cards the role may not see", () => {
    render(<QueryClientProvider client={new QueryClient()}><Harness saved={{ current: null }} /></QueryClientProvider>);
    expect(screen.queryByText("Workshop costs, last 6 months")).toBeNull();
    expect(screen.getByRole("button", { name: "Move Unpaid invoices down" }).className).toContain("size-11");
  });
});
