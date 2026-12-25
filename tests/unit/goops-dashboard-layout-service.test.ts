import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc }) }));

import {
  getMyDashboardLayout,
  resetMyDashboardLayout,
  saveMyDashboardLayout,
  saveRoleDefault,
} from "@/services/dashboard-layout.service";

beforeEach(() => rpc.mockReset());

describe("dashboard layout RPCs", () => {
  it("sends the saved order to dashboard_save_user_prefs", async () => {
    rpc.mockResolvedValue({ error: null });
    await saveMyDashboardLayout("o1", ["ops_counts", "org_counts"]);
    expect(rpc).toHaveBeenCalledWith("dashboard_save_user_prefs", { p_organisation_id: "o1", p_card_order: ["ops_counts", "org_counts"] });
  });
  it("reads it back in order, then reset falls to role default and app default", async () => {
    rpc.mockResolvedValueOnce({ data: [{ card_order: ["org_counts", "ops_counts"], source: "user" }], error: null });
    expect((await getMyDashboardLayout("o1", "manager")).order).toEqual(["org_counts", "ops_counts"]);

    rpc.mockResolvedValueOnce({ error: null });
    await resetMyDashboardLayout("o1");
    expect(rpc).toHaveBeenLastCalledWith("dashboard_reset_user_prefs", { p_organisation_id: "o1" });

    rpc.mockResolvedValueOnce({ data: [{ card_order: ["ops_counts"], source: "role_default" }], error: null });
    expect(await getMyDashboardLayout("o1", "manager")).toEqual({ order: ["ops_counts"], source: "role_default" });

    rpc.mockResolvedValueOnce({ data: [{ card_order: null, source: "app_default" }], error: null });
    expect((await getMyDashboardLayout("o1", "manager")).order).toBeNull();
  });
  it("falls back to the app default when the RPC errors or throws", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "42883" } });
    expect((await getMyDashboardLayout("o1", "manager")).source).toBe("app_default");
    rpc.mockRejectedValueOnce(new Error("boom"));
    expect((await getMyDashboardLayout("o1", "manager")).order).toBeNull();
  });
  it("saves a role default through dashboard_save_role_default", async () => {
    rpc.mockResolvedValue({ error: null });
    await saveRoleDefault("o1", "driver", ["driver_week_summary"]);
    expect(rpc).toHaveBeenCalledWith("dashboard_save_role_default", { p_organisation_id: "o1", p_role: "driver", p_card_order: ["driver_week_summary"] });
  });
});
