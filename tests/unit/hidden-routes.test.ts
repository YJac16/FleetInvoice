/**
 * GoOps v2 hide package (GO.md 7.1 / 7.2): one config (lib/hidden-routes.ts)
 * drives the layout guards, the navigation and the report kinds. Hidden
 * routes go to /app/no-access; kept routes stay reachable.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { visibleReportKinds } from "@/features/reports/lib/report-kinds";
import { REPORT_TYPES } from "@/features/reports/schemas/report";
import {
  HIDDEN_MODULE_JOBS_ENABLED,
  HIDDEN_ROUTES,
  isHiddenRoute,
} from "@/lib/hidden-routes";
import { MAIN_NAV, SECONDARY_NAV, isNavItemVisible } from "@/lib/navigation";

const root = path.resolve(__dirname, "../..");
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");

const HIDDEN_DASHBOARD = [
  "/areas",
  "/sites",
  "/pickup-points",
  "/routes",
  "/schedules",
  "/dispatch",
  "/geofences",
  "/attendance",
  "/payroll",
  "/pay-rates",
  "/white-label",
] as const;

const KEPT = [
  "/dashboard",
  "/invoices",
  "/rate-cards",
  "/route-prices",
  "/companies",
  "/trips",
  "/staff-transport",
  "/drivers",
  "/vehicles",
  "/compliance",
  "/fuel",
  "/reports",
  "/employees", // Admin Passengers (Pass B)
] as const;

describe("config", () => {
  it("lists exactly the GO.md 7.1 routes (plus both portals and passengers)", () => {
    expect(HIDDEN_ROUTES.map((r) => r.prefix).sort()).toEqual(
      [...HIDDEN_DASHBOARD, "/company", "/employee", "/passengers"].sort()
    );
    expect(HIDDEN_ROUTES.filter((r) => r.platformOwnerOnly).map((r) => r.prefix)).toEqual(["/white-label"]);
  });

  it("jobs of hidden modules are off (a constant, not an env var)", () => {
    expect(HIDDEN_MODULE_JOBS_ENABLED).toBe(false);
    expect(read("lib/hidden-routes.ts")).not.toMatch(/process\.env/);
  });

  it("matches whole segments only", () => {
    expect(isHiddenRoute("/routes")).toBe(true);
    expect(isHiddenRoute("/routes/abc")).toBe(true);
    expect(isHiddenRoute("/routes/")).toBe(true);
    expect(isHiddenRoute("/route-prices")).toBe(false);
    expect(isHiddenRoute("/employee/book")).toBe(true);
    expect(isHiddenRoute("/employees")).toBe(false);
    expect(isHiddenRoute("/employees/abc")).toBe(false);
    expect(isHiddenRoute("/company/invoices")).toBe(true);
    expect(isHiddenRoute("/companies")).toBe(false);
    expect(isHiddenRoute("/payroll")).toBe(true);
    expect(isHiddenRoute("/pay-rates/x")).toBe(true);
  });

  it("white-label: hidden for everyone except the platform owner", () => {
    expect(isHiddenRoute("/white-label")).toBe(true);
    expect(isHiddenRoute("/white-label", { isPlatformOwner: true })).toBe(false);
    expect(isHiddenRoute("/payroll", { isPlatformOwner: true })).toBe(true);
  });

  it.each(KEPT)("%s is not hidden", (route) => {
    expect(isHiddenRoute(route)).toBe(false);
    expect(isHiddenRoute(route, { isPlatformOwner: true })).toBe(false);
  });
});

describe("navigation reads the same config", () => {
  const all = [...MAIN_NAV, ...SECONDARY_NAV];
  const shown = (role: "organisation_admin" | "manager" | null, owner: boolean) =>
    all
      .filter((i) => isNavItemVisible(i, { role, isPlatformOwner: owner, entitledModules: "all" }))
      .map((i) => i.href);

  it.each(["organisation_admin", "manager"] as const)("%s: no hidden link", (role) => {
    for (const href of shown(role, false)) expect(isHiddenRoute(href), href).toBe(false);
  });

  it("platform owner: no hidden link except white-label", () => {
    const owner = shown(null, true);
    expect(owner).toContain("/white-label");
    for (const href of owner.filter((h) => h !== "/white-label")) expect(isHiddenRoute(href), href).toBe(false);
  });

  it("admin keeps every kept link that is in the nav", () => {
    const admin = shown("organisation_admin", false);
    for (const href of KEPT.filter((h) => all.some((i) => i.href === h))) {
      expect(admin, href).toContain(href);
    }
  });

  it("sidebar and dashboard filter with isHiddenRoute", () => {
    // Rail, panel and phone drawer all share useVisibleNav (one visibility filter).
    expect(read("components/layout/nav-parts.tsx").match(/isHiddenRoute\(item\.href/g)).toHaveLength(1);
    const dash = read("features/dashboard/components/dashboard-page.tsx");
    expect(dash).toMatch(/!isHiddenRoute\(item\.href/);
    expect(dash).toMatch(/!isHiddenRoute\("\/dispatch"/);
  });

  it("the attendance (boardings) report kind is hidden, payroll runs too", () => {
    const r = visibleReportKinds(REPORT_TYPES, () => true);
    expect(r.kinds).not.toContain("attendance");
    expect(r.kinds).toEqual(expect.arrayContaining(["trips", "fuel", "commercial"]));
    expect(r.hidePayroll).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Layout guards (session and module access faked; module access always OK)
// ---------------------------------------------------------------------------
let currentSession: Record<string, unknown> | null = null;
vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  redirect: vi.fn((to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  }),
}));
vi.mock("@/lib/auth/session", () => ({ getSessionContext: vi.fn(async () => currentSession) }));
vi.mock("@/lib/auth/require-permission", () => ({
  requireRole: vi.fn(async () => {
    if (!currentSession) throw new Error("NEXT_REDIRECT:/login");
    return currentSession;
  }),
}));
vi.mock("@/lib/auth/module-access", () => ({ assertAnyModuleAccess: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/lib/auth/maintenance-access", () => ({ assertMaintenanceAccess: vi.fn(async () => undefined) }));
vi.mock("@/components/layout/company-shell", () => ({ CompanyShell: () => null }));
vi.mock("@/components/layout/employee-shell", () => ({ EmployeeShell: () => null }));

function signIn(role: string | null, isPlatformOwner = false) {
  currentSession = {
    userId: "u-1",
    activeOrganisationId: "a0000000-0000-4000-8000-000000000001",
    activeRole: role,
    isPlatformOwner,
    profile: {},
    memberships: [],
  };
}

type Layout = (props: { children: React.ReactNode }) => Promise<unknown>;
const load = async (rel: string) => ((await import(/* @vite-ignore */ path.join(root, rel))) as { default: Layout }).default;

beforeEach(() => {
  vi.clearAllMocks();
  currentSession = null;
});

describe("hidden layouts send every role to /app/no-access", () => {
  it.each(HIDDEN_DASHBOARD)("%s", async (route) => {
    const rel = `app/(dashboard)${route}/layout.tsx`;
    expect(existsSync(path.join(root, rel)), rel).toBe(true);
    const layout = await load(rel);
    const roles: Array<[string | null, boolean]> = [
      ["organisation_admin", false],
      ["manager", false],
      ["dispatcher", false],
      ["driver", false],
    ];
    if (route !== "/white-label") roles.push([null, true]);
    for (const [role, owner] of roles) {
      signIn(role, owner);
      await expect(layout({ children: "page" }), `${route} ${role ?? "owner"}`).rejects.toThrow(
        "NEXT_REDIRECT:/app/no-access"
      );
    }
  });

  it("white-label renders for the platform owner", async () => {
    signIn(null, true);
    const layout = await load("app/(dashboard)/white-label/layout.tsx");
    await expect(layout({ children: "page" })).resolves.toBeTruthy();
  });

  it.each([
    ["app/(company)/layout.tsx", "company_manager"],
    ["app/(employee)/layout.tsx", "employee"],
  ])("portal %s -> /app/no-access", async (rel, role) => {
    signIn(role);
    const layout = await load(rel);
    await expect(layout({ children: "page" })).rejects.toThrow("NEXT_REDIRECT:/app/no-access");
  });

  it("no session -> /login", async () => {
    const layout = await load("app/(dashboard)/areas/layout.tsx");
    await expect(layout({ children: "page" })).rejects.toThrow("NEXT_REDIRECT:/login");
  });

  it("the hidden guard runs before every other guard in the layout", () => {
    for (const route of HIDDEN_DASHBOARD) {
      const src = read(`app/(dashboard)${route}/layout.tsx`);
      const hidden = src.indexOf(`await guardHiddenRoute("${route}")`);
      expect(hidden, route).toBeGreaterThan(-1);
      for (const other of ["await guardModulePage(", "notFound();"]) {
        const at = src.indexOf(other);
        if (at > -1) expect(hidden, `${route}: ${other}`).toBeLessThan(at);
      }
    }
  });
});

describe("kept routes stay reachable (GO.md 7.2)", () => {
  it.each(["/invoices", "/rate-cards", "/route-prices", "/reports"])("%s layout renders for a manager", async (route) => {
    signIn("manager");
    const layout = await load(`app/(dashboard)${route}/layout.tsx`);
    await expect(layout({ children: "page" })).resolves.toBeTruthy();
  });

  it.each(KEPT)("%s has a page and its segment never calls the hidden guard", (route) => {
    const dir = path.join(root, `app/(dashboard)${route}`);
    expect(existsSync(path.join(dir, "page.tsx")), route).toBe(true);
    const layout = path.join(dir, "layout.tsx");
    if (existsSync(layout)) expect(readFileSync(layout, "utf8")).not.toMatch(/guardHiddenRoute/);
  });

  it("GPS ingest API is not hidden", () => {
    expect(read("app/api/gps/ingest/route.ts")).not.toMatch(/guardHiddenRoute|isHiddenRoute\(/);
  });

  it("no kept page imports a hidden page or links into a hidden route", () => {
    const files: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = path.join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(tsx?|mts)$/.test(f)) files.push(p);
      }
    };
    for (const r of KEPT) walk(path.join(root, `app/(dashboard)${r}`));
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      for (const h of [...HIDDEN_DASHBOARD, "/company", "/employee"]) {
        expect(src, path.relative(root, f)).not.toContain(`@/app/(dashboard)${h}/`);
        expect(src, path.relative(root, f)).not.toMatch(new RegExp(`href=["'{\`]+${h}(["'/\`?]|$)`));
      }
    }
  });
});
