import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const session = { current: null as unknown };
vi.mock("@/lib/auth/session", () => ({ getSessionContext: async () => session.current }));

const rpc = vi.fn();
const from = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc, from }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (p: string) => { throw new Error(`REDIRECT:${p}`); },
  notFound: () => { throw new Error("NOT_FOUND"); },
}));

import { todayInSast } from "@/lib/profitability/engine";
import { getDashboardProfitability } from "@/lib/profitability/server";

const sessionFor = (role: string | null, isPlatformOwner = false) => ({
  userId: "u1",
  email: "a@example.com",
  activeOrganisationId: "00000000-0000-4000-8000-000000000001",
  activeRole: role,
  isPlatformOwner,
  memberships: [],
});

const chain = (data: unknown[]) => {
  const q: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "order"]) q[m] = () => q;
  q.then = (resolve: (v: unknown) => void) => resolve({ data, error: null });
  return q;
};

function wireDb(accessOk = true) {
  rpc.mockImplementation(async (name: string) => {
    switch (name) {
      case "profitability_access":
        return { data: accessOk, error: null };
      case "profitability_rows":
        return { data: [], error: null };
      case "profitability_vehicle_rows":
        return {
          data: [
            { vehicle_id: "v1", vehicle_name: "Van 1", vehicle_registration: "A", trips: 4, revenue: 10000, fuel_cost: 2000, fuel_records: 2, fuel_unpriced: 0, maintenance_cost: 0, maintenance_records: 0 },
            { vehicle_id: "v2", vehicle_name: "Idle", vehicle_registration: "B", trips: 0, revenue: 0, fuel_cost: null, fuel_records: 0, fuel_unpriced: 0, maintenance_cost: 0, maintenance_records: 0 },
          ],
          error: null,
        };
      case "profitability_incidents":
        return { data: [], error: null };
      default:
        return { data: null, error: { message: "unexpected" } };
    }
  });
  from.mockImplementation((table: string) =>
    chain(
      table === "vehicle_cost_items"
        ? [{ id: "c1", vehicle_id: "v2", kind: "insurance", name: "Insurance", frequency: "monthly", amount: 1800, start_date: null, end_date: null }]
        : []
    )
  );
}

beforeEach(() => {
  rpc.mockReset();
  from.mockReset();
  session.current = null;
});

describe("dashboard Profitability card access", () => {
  it("is null for signed-out users and every non-admin role, with no database call", async () => {
    expect(await getDashboardProfitability()).toBeNull();
    for (const role of ["manager", "dispatcher", "supervisor", "company_manager", "driver", "employee"]) {
      session.current = sessionFor(role);
      expect(await getDashboardProfitability(), role).toBeNull();
    }
    expect(rpc).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
  });

  it("is null for an organisation admin on a non-Scale plan (database says no) and loads no data", async () => {
    wireDb(false);
    session.current = sessionFor("organisation_admin");
    expect(await getDashboardProfitability()).toBeNull();
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("profitability_access", expect.anything());
  });

  it("returns month totals and a per-vehicle list for a Scale admin and the platform owner", async () => {
    for (const s of [sessionFor("organisation_admin"), sessionFor(null, true)]) {
      wireDb(true);
      session.current = s;
      const card = await getDashboardProfitability();
      expect(card).not.toBeNull();
      expect(card!.range.from.endsWith("-01")).toBe(true);
      expect(card!.range.to).toBe(todayInSast()); // month to date, not the whole month
      expect(card!.summary.revenue).toBe(10000);
      // idle vehicle carries its insurance: a loss, listed first
      expect(card!.vehicles.top.map((v) => v.id)).toEqual(["v1"]);
      const idle = card!.vehicles.attention[0];
      expect(idle.id).toBe("v2");
      // insurance is prorated to today (month to date), so a little under the full R1 800 on most days
      expect(idle.profit).toBeLessThan(0);
      expect(idle.profit).toBeGreaterThanOrEqual(-1800);
      expect(card!.summary.profit).toBeCloseTo(8000 + idle.profit, 2);
    }
  });

  it("never throws into the dashboard: any error renders no card", async () => {
    wireDb(true);
    rpc.mockImplementation(async (name: string) =>
      name === "profitability_access" ? { data: true, error: null } : { data: null, error: { message: "boom" } }
    );
    session.current = sessionFor("organisation_admin");
    await expect(getDashboardProfitability()).resolves.toBeNull();
    rpc.mockRejectedValue(new Error("network"));
    await expect(getDashboardProfitability()).resolves.toBeNull();
  });

  it("uses the same loader as the page (the page's numbers equal the card's)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("lib/profitability/server.ts", "utf8");
    expect(src).toMatch(/getDashboardProfitability[\s\S]*loadProfitability\(access, range, false\)/);
    const wrapper = readFileSync("features/dashboard/components/profitability-card.server.tsx", "utf8");
    expect(wrapper).toContain("getDashboardProfitability");
    const page = readFileSync("app/(dashboard)/dashboard/page.tsx", "utf8");
    expect(page).toMatch(/<Suspense[\s\S]*ProfitabilityDashboardCard/);
  });
});

describe("vehicle cost actions are admin + Scale only", () => {
  const VEH = "00000000-0000-4000-8000-0000000000aa";
  const valid = { vehicleId: VEH, kind: "insurance", amount: 1800, startDate: null, endDate: null };

  it("refuse drivers, managers, signed-out users and non-Scale admins before any write", async () => {
    const a = await import("@/app/(dashboard)/profitability/actions");
    for (const s of [null, sessionFor("driver"), sessionFor("manager"), sessionFor("company_manager")]) {
      session.current = s;
      expect(await a.saveCostItemAction(valid)).toEqual({ ok: false, error: "Not allowed." });
      expect(await a.deleteCostItemAction(VEH)).toEqual({ ok: false, error: "Not allowed." });
      expect(await a.setIncidentFaultAction({ incidentId: VEH, value: "no" })).toEqual({ ok: false, error: "Not allowed." });
    }
    wireDb(false);
    session.current = sessionFor("organisation_admin");
    expect(await a.saveCostItemAction(valid)).toEqual({ ok: false, error: "Not allowed." });
    expect(rpc.mock.calls.every(([n]) => n === "profitability_access")).toBe(true);
  });

  it("an eligible admin writes through the RPC with the session organisation only", async () => {
    const a = await import("@/app/(dashboard)/profitability/actions");
    wireDb(true);
    rpc.mockImplementation(async () => ({ data: true, error: null }));
    session.current = sessionFor("organisation_admin");
    expect(await a.saveCostItemAction({ ...valid, organisationId: "evil" })).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith(
      "profitability_save_cost_item",
      expect.objectContaining({ p_organisation_id: "00000000-0000-4000-8000-000000000001", p_kind: "insurance", p_amount: 1800 })
    );
    expect((await a.saveCostItemAction({ ...valid, kind: "finance" })).ok).toBe(false); // finance needs a start date
    expect((await a.saveCostItemAction({ ...valid, kind: "custom" })).ok).toBe(false); // custom needs a name
    expect((await a.setIncidentFaultAction({ incidentId: VEH, value: "maybe" })).ok).toBe(false);
  });
});
