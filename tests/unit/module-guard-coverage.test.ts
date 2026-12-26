/**
 * Step 4 (GoOps refocus) — drift check. Every sidebar item gated on a
 * non-core module must have a server guard in its segment layout, and the
 * hub layouts must guard their module. Reads source text only.
 * Run: npm run test:module-guards
 */
import { HIDDEN_ROUTES } from "@/lib/hidden-routes";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { MAIN_NAV, SECONDARY_NAV } from "@/lib/navigation";

const root = path.resolve(__dirname, "../..");
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");

/** guardModulePage("x") or guardModulePage([... "x" ...]) */
function guardsModule(source: string, module: string): boolean {
  const call = source.match(/guardModulePage\(\s*(\[[^\]]*\]|"[^"]*")/);
  return Boolean(call && call[1]!.includes(`"${module}"`));
}

describe("every non-core nav item has a server guard", () => {
  const gated = [...MAIN_NAV, ...SECONDARY_NAV].filter((item) => item.module !== "core");

  it("there is something to check", () => {
    expect(gated.length).toBeGreaterThan(5);
  });

  it.each(gated.map((i) => [i.href, i.module] as const))("%s (%s)", (href, module) => {
    const rel = `app/(dashboard)${href}/layout.tsx`;
    expect(existsSync(path.join(root, rel)), `${rel} is missing`).toBe(true);
    const source = read(rel);
    if (module === "maintenance") {
      expect(source).toContain('assertMaintenanceAccess("view"');
    } else {
      expect(guardsModule(source, module), `${rel} must guard "${module}"`).toBe(true);
    }
  });
});

describe("hub and special-case guards", () => {
  it.each([
    ["app/(company)/layout.tsx", "portal"],
    ["app/(employee)/layout.tsx", "passengers"],
  ])("%s guards %s", (rel, module) => {
    expect(guardsModule(read(rel), module)).toBe(true);
  });

  it("Admin Passengers: /employees is in the sidebar (label Passengers) and guarded, not hidden", () => {
    const nav = [...MAIN_NAV, ...SECONDARY_NAV].find((i) => i.href === "/employees");
    expect(nav?.title).toBe("Passengers");
    expect(nav?.permission).toBe("employees:view");
    expect(nav?.module).toBe("core");
    const layout = read("app/(dashboard)/employees/layout.tsx");
    expect(layout).toContain('"employees:view"');
    expect(layout).not.toContain("guardModulePage"); // no plan/module requirement: Starter keeps it
    expect(layout).not.toContain("guardHiddenRoute");
  });

  it("the /company and /employee portals stay locked off (hidden routes)", () => {
    for (const prefix of ["/company", "/employee", "/passengers"]) {
      expect(HIDDEN_ROUTES.some((r) => r.prefix === prefix)).toBe(true);
    }
  });

  it("the /employee/* portal, attendance and staff-trip service are untouched", () => {
    expect(guardsModule(read("app/(employee)/layout.tsx"), "passengers")).toBe(true);
    expect(MAIN_NAV.some((i) => i.href === "/attendance")).toBe(true);
    expect(existsSync(path.join(root, "app/(dashboard)/attendance/layout.tsx"))).toBe(true);
    expect(read("services/employees.service.ts")).toContain("listEmployees");
    expect(read("services/staff-trips.service.ts")).toContain("update_staff_trip");
  });

  it.each([
    ["app/api/invoices/send/route.ts", "billing"],
    ["app/api/gps/ingest/route.ts", "gps"],
  ])("%s guards %s", (rel, module) => {
    expect(read(rel)).toContain(`guardModuleApi("${module}"`);
  });
});

describe("employees permissions (Passengers)", () => {
  it("employees:view and employees:manage are held by platform owner, org admin and manager only", async () => {
    const { hasPermission } = await import("@/lib/permissions");
    for (const perm of ["employees:view", "employees:manage"] as const) {
      expect(hasPermission(null, perm, true)).toBe(true);
      expect(hasPermission("organisation_admin", perm)).toBe(true);
      expect(hasPermission("manager", perm)).toBe(true);
      for (const role of ["dispatcher", "supervisor", "driver", "employee"] as const) {
        expect(hasPermission(role, perm)).toBe(false);
      }
    }
  });

  it("the nav module for employees:* is core on every plan, never attendance/passengers", async () => {
    const { moduleForPermission } = await import("@/lib/entitlements");
    expect(moduleForPermission("employees:view")).toBe("core");
    expect(moduleForPermission("employees:manage")).toBe("core");
  });
});
