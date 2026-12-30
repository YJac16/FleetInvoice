import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const session = vi.hoisted(() => ({ current: null as unknown }));
const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/session", () => ({ getSessionContext: async () => session.current }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc, from: vi.fn() }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

import { savePayConfigAction } from "@/app/(dashboard)/profitability/actions";
import { getOrgDetailAction, setFeatureFlagAction, setOrgPlanAction } from "@/app/(platform)/platform/actions";
import { GET as profitabilityGet } from "@/app/api/profitability/route";
import { GET as platformOverviewGet } from "@/app/api/platform/overview/route";
import { resolveExtraNav } from "@/lib/extra-nav";
import { MAIN_NAV } from "@/lib/navigation";
import { guardPlatformPage, resolvePlatformAccess } from "@/lib/platform/server";
import { canAccessPlatform, canViewProfitability } from "@/lib/profitability/access";
import { guardProfitabilityPage, resolveProfitabilityAccess } from "@/lib/profitability/server";

const ORG = "00000000-0000-4000-8000-0000000000aa";
const DRIVER = "00000000-0000-4000-8000-0000000000bb";

function sessionFor(role: string | null, isPlatformOwner = false, activeOrganisationId: string | null = ORG) {
  return {
    userId: "u1",
    email: "x@example.com",
    profile: {},
    memberships: [],
    activeOrganisationId,
    activeRole: role,
    isPlatformOwner,
  };
}

const ROLES = ["manager", "dispatcher", "supervisor", "company_manager", "driver", "employee"] as const;

beforeEach(() => {
  rpc.mockReset();
  session.current = null;
});

describe("pure access rules", () => {
  it("Profitability needs Scale AND organisation_admin / platform_owner", () => {
    expect(canViewProfitability({ isPlatformOwner: false, role: "organisation_admin", planCode: "scale" })).toBe(true);
    expect(canViewProfitability({ isPlatformOwner: true, role: null, planCode: "scale" })).toBe(true);
    for (const plan of ["starter", "growth", null, undefined, "SCALE", ""]) {
      expect(canViewProfitability({ isPlatformOwner: false, role: "organisation_admin", planCode: plan })).toBe(false);
      expect(canViewProfitability({ isPlatformOwner: true, role: null, planCode: plan })).toBe(false);
    }
    for (const role of ROLES) {
      expect(canViewProfitability({ isPlatformOwner: false, role, planCode: "scale" })).toBe(false);
    }
    expect(canViewProfitability({ isPlatformOwner: false, role: null, planCode: "scale" })).toBe(false);
  });
  it("Platform is the platform owner only", () => {
    expect(canAccessPlatform({ isPlatformOwner: true })).toBe(true);
    expect(canAccessPlatform({ isPlatformOwner: false })).toBe(false);
    expect(canAccessPlatform({ isPlatformOwner: undefined })).toBe(false);
    expect(canAccessPlatform({ isPlatformOwner: null })).toBe(false);
  });
});

describe("resolveProfitabilityAccess", () => {
  it("no session -> unauthenticated, no database call", async () => {
    expect((await resolveProfitabilityAccess()).status).toBe("unauthenticated");
    expect(rpc).not.toHaveBeenCalled();
  });
  it.each(ROLES)("%s is forbidden before any database call", async (role) => {
    session.current = sessionFor(role);
    expect((await resolveProfitabilityAccess()).status).toBe("forbidden");
    expect(rpc).not.toHaveBeenCalled();
  });
  it("organisation_admin on a non-Scale org (database says false) is forbidden", async () => {
    session.current = sessionFor("organisation_admin");
    rpc.mockResolvedValue({ data: false, error: null });
    expect((await resolveProfitabilityAccess()).status).toBe("forbidden");
    expect(rpc).toHaveBeenCalledWith("profitability_access", { p_org: ORG });
  });
  it("organisation_admin on Scale is allowed, and the org comes from the session", async () => {
    session.current = sessionFor("organisation_admin");
    rpc.mockResolvedValue({ data: true, error: null });
    const a = await resolveProfitabilityAccess();
    expect(a.status).toBe("ok");
    if (a.status === "ok") expect(a.organisationId).toBe(ORG);
  });
  it("platform_owner on Scale is allowed; on non-Scale is forbidden", async () => {
    session.current = sessionFor(null, true);
    rpc.mockResolvedValue({ data: true, error: null });
    expect((await resolveProfitabilityAccess()).status).toBe("ok");
    rpc.mockResolvedValue({ data: false, error: null });
    expect((await resolveProfitabilityAccess()).status).toBe("forbidden");
  });
  it("fails closed on RPC error, non-true data, or missing active org", async () => {
    session.current = sessionFor("organisation_admin");
    rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    expect((await resolveProfitabilityAccess()).status).toBe("forbidden");
    rpc.mockResolvedValue({ data: "true", error: null });
    expect((await resolveProfitabilityAccess()).status).toBe("forbidden");
    rpc.mockRejectedValue(new Error("network"));
    expect((await resolveProfitabilityAccess()).status).toBe("forbidden");
    session.current = sessionFor("organisation_admin", false, null);
    expect((await resolveProfitabilityAccess()).status).toBe("forbidden");
  });
  it("page guard: login when signed out, 404 when forbidden", async () => {
    await expect(guardProfitabilityPage()).rejects.toThrow("REDIRECT:/login");
    session.current = sessionFor("driver");
    await expect(guardProfitabilityPage()).rejects.toThrow("NOT_FOUND");
  });
});

describe("Profitability API + server action", () => {
  it("GET /api/profitability: 401 signed out, 403 driver and non-Scale admin, no data RPC", async () => {
    const req = new Request("http://x/api/profitability") as never;
    expect((await profitabilityGet(req)).status).toBe(401);
    session.current = sessionFor("driver");
    expect((await profitabilityGet(req)).status).toBe(403);
    session.current = sessionFor("organisation_admin");
    rpc.mockResolvedValue({ data: false, error: null });
    const res = await profitabilityGet(req);
    expect(res.status).toBe(403);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(JSON.stringify(await res.json())).not.toMatch(/revenue|fuel|pay/i);
    expect(rpc).not.toHaveBeenCalledWith("profitability_rows", expect.anything());
  });
  it("savePayConfigAction refuses non-eligible callers without touching pay data", async () => {
    session.current = sessionFor("manager");
    expect(await savePayConfigAction({ driverId: DRIVER, mode: "none" })).toEqual({ ok: false, error: "Not allowed." });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("savePayConfigAction validates input and calls the RPC with the session org only", async () => {
    session.current = sessionFor("organisation_admin");
    rpc.mockImplementation(async (name: string) => ({ data: name === "profitability_access" ? true : {}, error: null }));
    const bad = await savePayConfigAction({ driverId: DRIVER, mode: "per_trip" });
    expect(bad.ok).toBe(false);
    const ok = await savePayConfigAction({
      driverId: DRIVER,
      mode: "per_trip",
      perTripAmount: 450,
      organisationId: "ffffffff-ffff-4fff-8fff-ffffffffffff", // ignored: never read from the client
    });
    expect(ok).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith("profitability_set_driver_pay", expect.objectContaining({ p_organisation_id: ORG, p_driver_id: DRIVER, p_per_trip_amount: 450 }));
  });
});

describe("Platform guards", () => {
  it.each(["organisation_admin", ...ROLES])("%s (not platform owner) is forbidden", async (role) => {
    session.current = sessionFor(role, false);
    expect((await resolvePlatformAccess()).status).toBe("forbidden");
    await expect(guardPlatformPage()).rejects.toThrow("NOT_FOUND");
  });
  it("signed out -> /platform/login; platform owner -> ok", async () => {
    await expect(guardPlatformPage()).rejects.toThrow("REDIRECT:/platform/login");
    session.current = sessionFor(null, true);
    expect((await resolvePlatformAccess()).status).toBe("ok");
  });
  it("GET /api/platform/overview: 401 signed out, 404 for org admin / driver, 200 for owner", async () => {
    expect((await platformOverviewGet()).status).toBe(401);
    for (const role of ["organisation_admin", "manager", "driver"]) {
      session.current = sessionFor(role);
      const res = await platformOverviewGet();
      expect(res.status).toBe(404);
    }
    expect(rpc).not.toHaveBeenCalled();
    session.current = sessionFor(null, true);
    rpc.mockImplementation(async (name: string) => ({ data: name === "platform_overview" ? { organisations: 1 } : [], error: null }));
    expect((await platformOverviewGet()).status).toBe(200);
  });
  it("plan switch and flag actions refuse non-owners and never reach the RPC", async () => {
    const plan = { organisationId: ORG, planCode: "scale", reason: "Upgrade for demo" };
    const flag = { key: "profitability_module", organisationId: null, enabled: false, reason: "Kill switch test" };
    for (const s of [null, sessionFor("organisation_admin"), sessionFor("manager"), sessionFor("driver")]) {
      session.current = s;
      expect(await setOrgPlanAction(plan)).toEqual({ ok: false, error: "Not allowed." });
      expect(await setFeatureFlagAction(flag)).toEqual({ ok: false, error: "Not allowed." });
    }
    expect(rpc).not.toHaveBeenCalled();
  });
  it("getOrgDetailAction: owner only, validates the id, calls platform_org_detail", async () => {
    for (const s of [null, sessionFor("organisation_admin"), sessionFor("driver")]) {
      session.current = s;
      expect(await getOrgDetailAction(ORG)).toEqual({ ok: false, error: "Not allowed." });
    }
    expect(rpc).not.toHaveBeenCalled();
    session.current = sessionFor(null, true);
    expect((await getOrgDetailAction("nope")).ok).toBe(false);
    rpc.mockResolvedValue({ data: { organisation: { id: ORG } }, error: null });
    expect(await getOrgDetailAction(ORG)).toEqual({ ok: true, data: { organisation: { id: ORG } } });
    expect(rpc).toHaveBeenCalledWith("platform_org_detail", { p_org_id: ORG });
    rpc.mockResolvedValue({ data: null, error: { message: "unauthorized", code: "42501" } });
    expect((await getOrgDetailAction(ORG)).ok).toBe(false);
  });
  it("owner actions require a real plan, a reason and valid ids", async () => {
    session.current = sessionFor(null, true);
    rpc.mockResolvedValue({ data: {}, error: null });
    expect((await setOrgPlanAction({ organisationId: ORG, planCode: "enterprise", reason: "Because reasons" })).ok).toBe(false);
    expect((await setOrgPlanAction({ organisationId: ORG, planCode: "scale", reason: "   " })).ok).toBe(false);
    expect((await setOrgPlanAction({ organisationId: "nope", planCode: "scale", reason: "Because reasons" })).ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
    expect(await setOrgPlanAction({ organisationId: ORG, planCode: "scale", reason: "Upgrade for demo" })).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith("platform_set_org_plan", { p_organisation_id: ORG, p_plan_code: "scale", p_reason: "Upgrade for demo" });
  });
  it("maps DB errors without leaking internals", async () => {
    session.current = sessionFor(null, true);
    rpc.mockResolvedValue({ data: null, error: { message: "plan_unchanged", code: "22023" } });
    expect(await setOrgPlanAction({ organisationId: ORG, planCode: "scale", reason: "Upgrade for demo" })).toEqual({
      ok: false,
      error: "That organisation is already on this plan.",
    });
    rpc.mockResolvedValue({ data: null, error: { message: "relation x does not exist", code: "42P01" } });
    expect(await setOrgPlanAction({ organisationId: ORG, planCode: "scale", reason: "Upgrade for demo" })).toEqual({
      ok: false,
      error: "Could not save the change.",
    });
  });
});

describe("sidebar visibility", () => {
  it("never in MAIN_NAV: the links are only drawn from the server decision", () => {
    expect(MAIN_NAV.some((i) => i.href === "/profitability" || i.href === "/platform")).toBe(false);
  });
  it.each([["manager"], ["driver"], ["dispatcher"]])("%s sees neither link (no DB call)", async (role) => {
    expect(await resolveExtraNav(sessionFor(role) as never)).toEqual({ profitability: false, rentalFleet: false });
    expect(rpc).not.toHaveBeenCalled();
  });
  it("org admin: Profitability only when Scale; never Platform", async () => {
    rpc.mockResolvedValue({ data: true, error: null });
    expect(await resolveExtraNav(sessionFor("organisation_admin") as never)).toEqual({ profitability: true, rentalFleet: true });
    rpc.mockResolvedValue({ data: false, error: null });
    expect(await resolveExtraNav(sessionFor("organisation_admin") as never)).toEqual({ profitability: false, rentalFleet: false });
  });
  it("Rental fleet link follows rental_access separately from Profitability", async () => {
    rpc.mockImplementation(async (fn: string) => ({ data: fn === "rental_access", error: null }));
    expect(await resolveExtraNav(sessionFor("organisation_admin") as never)).toEqual({ profitability: false, rentalFleet: true });
    rpc.mockReset();
  });
  it("platform owner gets no Developer Hub link in the client app; Profitability only on a Scale org", async () => {
    rpc.mockResolvedValue({ data: false, error: null });
    expect(await resolveExtraNav(sessionFor(null, true) as never)).toEqual({ profitability: false, rentalFleet: false });
  });
});

describe("route coverage (source guard)", () => {
  const root = path.resolve(__dirname, "../..");
  const read = (p: string) => readFileSync(path.join(root, p), "utf8");

  it("every Profitability page, layout, action and route uses the guard", () => {
    expect(read("app/(dashboard)/profitability/layout.tsx")).toContain("guardProfitabilityPage");
    expect(read("app/(dashboard)/profitability/page.tsx")).toContain("guardProfitabilityPage");
    expect(read("app/(dashboard)/profitability/actions.ts")).toContain("resolveProfitabilityAccess");
    expect(read("app/api/profitability/route.ts")).toContain("guardProfitabilityApi");
  });
  it("every Platform page, layout, action and route uses the guard", () => {
    expect(read("app/(platform)/platform/(hub)/layout.tsx")).toContain("guardPlatformPage");
    expect(read("app/(platform)/platform/(hub)/page.tsx")).toContain("guardPlatformPage");
    const actions = read("app/(platform)/platform/actions.ts");
    expect(actions.match(/resolvePlatformAccess\(\)/g)?.length).toBe(3);
    expect(read("app/api/platform/overview/route.ts")).toContain("guardPlatformApi");
  });
  it("/platform uses its own shell: four sections only, no client-org nav, switcher or link back", () => {
    expect(existsSync(path.join(root, "app/(dashboard)/platform"))).toBe(false);
    const layout = read("app/(platform)/platform/(hub)/layout.tsx");
    expect(layout).toContain("PlatformShell");
    expect(layout).not.toContain("AppShell");
    const shell = read("features/platform/components/platform-shell.tsx");
    expect(shell).toContain("GoOps Developer Hub");
    for (const banned of [
      "OrganisationSwitcher", "useOrg", "MAIN_NAV", "useVisibleNav", "AppSidebar", "UserNav",
      "/dashboard", "/profile", "/settings", "Back to Client", "Client App", "replace(\"/login\")",
    ]) {
      expect(shell, banned).not.toContain(banned);
    }
    const tabs = read("features/platform/lib/tabs.ts");
    expect(tabs).toMatch(/Overview[\s\S]*Organisations[\s\S]*Feature Flags[\s\S]*Audit log/);
    expect(tabs).not.toMatch(/dashboard|client/i);
    expect(read("features/platform/components/platform-page.tsx")).not.toContain("tablist");
  });
  it("client sidebar has no Developer Hub link; login is public and sign-out returns to /platform/login", () => {
    for (const f of ["lib/navigation.ts", "lib/extra-nav.ts", "components/layout/nav-parts.tsx", "components/layout/app-shell.tsx", "components/layout/org-context.tsx"]) {
      expect(read(f), f).not.toMatch(/PLATFORM_NAV_ITEM|["']\/platform["']/);
    }
    expect(read("features/platform/components/platform-shell.tsx")).toContain('router.replace("/platform/login")');
    const login = read("app/(platform)/platform/login/page.tsx");
    expect(login).toContain('redirect("/platform")');
    expect(login).not.toMatch(/guardPlatformPage|Link /);
    expect(read("features/platform/components/platform-login-form.tsx")).not.toMatch(/href=|forgot|\/login["']/);
    const mw = read("lib/supabase/middleware.ts");
    expect(mw).toContain('url.pathname = "/platform/login"');
    expect(mw).toMatch(/isPlatformLogin/);
  });
  it("Org Detail drawer reads platform_org_detail and reuses the audited mutations", () => {
    const drawer = read("features/platform/components/org-detail-drawer.tsx");
    expect(drawer).toContain("getOrgDetailAction");
    expect(drawer).toContain("setFeatureFlagAction");
    expect(drawer).toContain("PlanChangeDialog");
    expect(read("features/platform/components/plan-change-dialog.tsx")).toContain("setOrgPlanAction");
    expect(read("features/platform/components/platform-page.tsx")).not.toContain("/organisations");
    expect(read("lib/platform/server.ts")).toContain('rpc("platform_org_detail"');
    const sql = read("supabase/migrations/00124_platform_org_detail.sql");
    expect(sql).toMatch(/security definer/);
    expect(sql.slice(sql.indexOf("begin\n  if"))).toContain("is_platform_owner()");
    expect(sql).toContain("revoke all on function public.platform_org_detail(uuid) from public, anon");
  });
  it("the platform audit log is never written through tenant audit_logs", () => {
    for (const f of ["app/(platform)/platform/actions.ts", "lib/platform/server.ts"]) {
      expect(read(f)).not.toMatch(/writeAuditLog|from\("audit_logs"\)/);
    }
  });
  it("migration: platform tables are owner-only and pay configs require profitability_access", () => {
    const sql = read("supabase/migrations/00123_profitability_and_platform_hub.sql");
    expect(sql).toMatch(/platform_audit_logs_select[\s\S]*?using \(public\.is_platform_owner\(\)\)/);
    expect(sql).toMatch(/driver_pay_configs_select[\s\S]*?profitability_access\(organisation_id\)/);
    expect(sql).not.toMatch(/grant (insert|update|delete)[^;]*platform_audit_logs/i);
    for (const fn of ["platform_set_org_plan", "platform_set_feature_flag", "platform_overview", "platform_list_orgs", "platform_list_feature_flags"]) {
      const body = sql.slice(sql.indexOf(`function public.${fn}(`));
      expect(body.slice(0, 700)).toContain("is_platform_owner()");
    }
  });
});
