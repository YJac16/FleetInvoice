import { beforeEach, describe, expect, it, vi } from "vitest";

let rpcResult: { data: unknown; error: unknown } = { data: null, error: null };
const rpc = vi.fn(async () => rpcResult);
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc }) }));

import * as invoices from "@/services/invoices.service";

beforeEach(() => {
  rpc.mockClear();
  rpcResult = { data: null, error: null };
});

describe("countUnpricedFuelFillups", () => {
  it("calls the count RPC with the period", async () => {
    rpcResult = { data: 4, error: null };
    await expect(invoices.countUnpricedFuelFillups("org", "co", "2026-12-01", "2026-12-31")).resolves.toBe(4);
    expect(rpc).toHaveBeenCalledWith("count_unpriced_fuel_fillups", {
      p_organisation_id: "org",
      p_company_id: "co",
      p_period_start: "2026-12-01",
      p_period_end: "2026-12-31",
    });
  });
  it("returns 0 when the RPC is not deployed yet", async () => {
    rpcResult = { data: null, error: { code: "PGRST202", message: "Could not find the function" } };
    await expect(invoices.countUnpricedFuelFillups("org", "co", "2026-12-01", "2026-12-31")).resolves.toBe(0);
  });
  it("other errors throw", async () => {
    rpcResult = { data: null, error: { code: "P0001", message: "Not authorised to generate invoices" } };
    await expect(invoices.countUnpricedFuelFillups("org", "co", "2026-12-01", "2026-12-31")).rejects.toMatchObject({ code: "P0001" });
  });
  it("no client wrapper for the weekly fuel invoice (service_role only)", () => {
    expect("generateWeeklyFuelInvoice" in invoices).toBe(false);
  });
});
