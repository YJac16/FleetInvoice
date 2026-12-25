import { readFileSync } from "node:fs";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PricingExtrasCard } from "@/features/settings/components/pricing-extras";
import { canSeePricingExtras, fuelBasisInfo } from "@/features/settings/lib/pricing-extras";

const org = vi.hoisted(() => ({ value: { isPlatformOwner: false, activeRole: "organisation_admin" as string | null } }));
const get = vi.hoisted(() => vi.fn());
vi.mock("@/components/layout/org-context", () => ({ useOrg: () => org.value }));
vi.mock("@/services/org-extras.service", () => ({ getPricingExtrasState: get }));

const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
afterEach(cleanup);
beforeEach(() => {
  get.mockReset().mockResolvedValue({ flagOn: false, fuelBasis: "slip" });
  org.value = { isPlatformOwner: false, activeRole: "organisation_admin" };
});

describe("pricing extras", () => {
  it("admin and platform owner only", () => {
    expect(canSeePricingExtras("organisation_admin", false)).toBe(true);
    expect(canSeePricingExtras(null, true)).toBe(true);
    for (const r of ["driver", "manager", "dispatcher", "supervisor", null]) expect(canSeePricingExtras(r, false)).toBe(false);
  });
  it("shows read-only links, locked badge and the slip basis by default; no inputs or buttons", async () => {
    const { container } = wrap(<PricingExtrasCard organisationId="o" />);
    await waitFor(() => expect(screen.getByTestId("fuel-basis-value").textContent).toBe("Slip price"));
    expect(screen.getByText("Locked until signed off")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open Pay rates" }).getAttribute("href")).toBe("/pay-rates");
    expect(screen.getByRole("link", { name: "Open Rate cards" }).getAttribute("href")).toBe("/rate-cards");
    expect(screen.getByRole("link", { name: "Open Route prices" }).getAttribute("href")).toBe("/route-prices");
    expect(container.querySelectorAll("input, textarea, select, button[type=submit], [role=switch]").length).toBe(0);
  });
  it("renders nothing and reads nothing for a manager or driver", async () => {
    for (const role of ["manager", "driver"]) {
      org.value = { isPlatformOwner: false, activeRole: role };
      const { container } = wrap(<PricingExtrasCard organisationId="o" />);
      await new Promise((r) => setTimeout(r, 10));
      expect(container.innerHTML).toBe("");
      cleanup();
    }
    expect(get).not.toHaveBeenCalled();
  });
  it("unknown basis falls back to slip wording", () => {
    expect(fuelBasisInfo("weird").label).toBe("Slip price");
    expect(fuelBasisInfo("official_rate").label).toBe("Official rate");
  });
  it("the service reads only the two org_settings columns and never touches pricing tables", () => {
    const src = readFileSync("services/org-extras.service.ts", "utf8");
    const part = src.slice(src.indexOf("S13: pricing extras"));
    expect(part).toContain('.select("feature_pricing_settings, fuel_price_basis")');
    expect(part).not.toMatch(/rate_cards|route_prices|pay_rates|\.(insert|update|upsert|delete|rpc)\(/);
    for (const f of ["features/settings/components/pricing-extras.tsx", "features/settings/lib/pricing-extras.ts"]) {
      expect(readFileSync(f, "utf8")).not.toMatch(/rate_cards|route_prices|pay_rates|patchOrgCompany|\.(insert|update|upsert|delete|rpc)\(/);
    }
  });
});
