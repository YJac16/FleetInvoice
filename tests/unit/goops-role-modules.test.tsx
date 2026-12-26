// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  disabledModulesForRoles,
  MATRIX_MODULES,
  narrowModules,
  roleModuleEnabled,
} from "@/features/settings/lib/role-modules";
import { APP_ROLES } from "@/lib/constants";
import { ALL_MODULES, FAIL_OPEN_MODULES, type AppModule } from "@/lib/entitlements";
import { MAIN_NAV, SECONDARY_NAV, isNavItemVisible } from "@/lib/navigation";
import { roleDisabledModules } from "@/lib/auth/role-modules";

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
function fake() {
  const reads: string[] = [];
  return {
    reads,
    from: (t: string) => {
      reads.push(t);
      const filters: Array<(r: Row) => boolean> = [];
      const b = {
        select: () => b,
        eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
        in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), b),
        maybeSingle: async () => ({ data: (tables[t] ?? []).filter((r) => filters.every((f) => f(r)))[0] ?? null, error: null }),
        then: (res: (v: unknown) => unknown) => Promise.resolve({ data: (tables[t] ?? []).filter((r) => filters.every((f) => f(r))), error: null }).then(res),
      };
      return b;
    },
  };
}

const ORG = "o1";
const rows = [
  { organisation_id: ORG, role: "dispatcher", module_key: "billing", enabled: false },
  { organisation_id: ORG, role: "dispatcher", module_key: "core", enabled: false },
  { organisation_id: ORG, role: "organisation_admin", module_key: "core", enabled: false },
  { organisation_id: ORG, role: "supervisor", module_key: "reports", enabled: false },
];

beforeEach(() => {
  tables.org_settings = [{ organisation_id: ORG, feature_role_modules: false }];
  tables.org_role_modules = rows;
});

describe("narrowing rules", () => {
  it("only explicit off rows for matrix roles and modules count; core is never narrowed", () => {
    expect(disabledModulesForRoles(rows, ["dispatcher"])).toEqual(["billing"]);
    expect(disabledModulesForRoles(rows, ["organisation_admin"])).toEqual([]);
    expect(disabledModulesForRoles(rows, ["supervisor"])).toEqual(["reports"]);
    expect(disabledModulesForRoles(rows, ["manager"])).toEqual([]);
  });
  it("a user with any role outside the matrix, or no role, is never narrowed", () => {
    expect(disabledModulesForRoles(rows, ["dispatcher", "driver"])).toEqual([]);
    expect(disabledModulesForRoles(rows, ["driver"])).toEqual([]);
    expect(disabledModulesForRoles(rows, [])).toEqual([]);
  });
  it("two roles: off only when both switch it off", () => {
    expect(disabledModulesForRoles(rows, ["dispatcher", "supervisor"])).toEqual([]);
  });
  it("can only remove: the same array comes back when nothing is off, and never adds a module", () => {
    const plan: AppModule[] = ["core", "billing"];
    expect(narrowModules(plan, [])).toBe(plan);
    expect(narrowModules(plan, ["billing"])).toEqual(["core"]);
    expect(narrowModules(plan, ["gps"])).toEqual(["core", "billing"]);
    expect(roleModuleEnabled(rows, "dispatcher", "billing")).toBe(false);
    expect(roleModuleEnabled(rows, "dispatcher", "gps")).toBe(true);
  });
  it("core is not in the matrix", () => {
    expect((MATRIX_MODULES as readonly string[]).includes("core")).toBe(false);
  });
});

describe("server lookup (flag, default off)", () => {
  it("flag off: nothing narrowed and the role rows are not even read", async () => {
    const admin = fake();
    expect(await roleDisabledModules(admin as never, ORG, ["dispatcher"])).toEqual([]);
    expect(admin.reads).toEqual(["org_settings"]);
  });
  it("no org_settings row = off", async () => {
    tables.org_settings = [];
    expect(await roleDisabledModules(fake() as never, ORG, ["dispatcher"])).toEqual([]);
  });
  it("flag on: narrows by the role's rows", async () => {
    tables.org_settings = [{ organisation_id: ORG, feature_role_modules: true }];
    expect(await roleDisabledModules(fake() as never, ORG, ["dispatcher"])).toEqual(["billing"]);
    expect(await roleDisabledModules(fake() as never, ORG, ["organisation_admin"])).toEqual([]);
  });
  it("a read failure never narrows", async () => {
    const boom = { from: () => { throw new Error("db down"); } };
    expect(await roleDisabledModules(boom as never, ORG, ["dispatcher"])).toEqual([]);
  });
});

describe("flag off: navigation is unchanged for every role", () => {
  const entitledSets: Array<AppModule[] | "all"> = [ALL_MODULES, FAIL_OPEN_MODULES, ["core"], ["core", "billing", "maintenance"]];
  it.each(APP_ROLES.map((r) => [r]))("%s", (role) => {
    for (const entitled of entitledSets) {
      for (const owner of [false, true]) {
        const after = entitled === "all" ? "all" : narrowModules(entitled, []);
        for (const item of [...MAIN_NAV, ...SECONDARY_NAV]) {
          expect(isNavItemVisible(item, { role, isPlatformOwner: owner, entitledModules: after })).toBe(
            isNavItemVisible(item, { role, isPlatformOwner: owner, entitledModules: entitled })
          );
        }
      }
    }
  });
  it("with a module switched off the nav only loses items, never gains", () => {
    const base = FAIL_OPEN_MODULES;
    const narrowed = narrowModules(base, ["billing"]);
    for (const role of APP_ROLES) {
      for (const item of MAIN_NAV) {
        const before = isNavItemVisible(item, { role, isPlatformOwner: false, entitledModules: base });
        const after = isNavItemVisible(item, { role, isPlatformOwner: false, entitledModules: narrowed });
        expect(after && !before).toBe(false);
        if (item.module !== "billing") expect(after).toBe(before);
      }
    }
  });
});

// ---- Settings card ----
let owner = false;
let role = "organisation_admin";
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/layout/org-context", () => ({
  useOrg: () => ({ isPlatformOwner: owner, activeRole: role, canModule: (m: string) => m !== "payroll" }),
}));
const getRoleModulesState = vi.fn();
const saveRoleModule = vi.fn<(...a: unknown[]) => Promise<void>>(async () => {});
vi.mock("@/services/role-modules.service", () => ({
  getRoleModulesState: () => getRoleModulesState(),
  saveRoleModule: (...a: unknown[]) => saveRoleModule(...a),
}));
const patchOrgCompany = vi.fn<(...a: unknown[]) => Promise<void>>(async () => {});
vi.mock("@/services/org-company.service", () => ({ patchOrgCompany: (...a: unknown[]) => patchOrgCompany(...a) }));

import { RoleModulesCard } from "@/features/settings/components/role-modules-card";
const wrap = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><RoleModulesCard organisationId={ORG} /></QueryClientProvider>);

describe("Role modules card", () => {
  beforeEach(() => {
    owner = false;
    role = "organisation_admin";
    saveRoleModule.mockClear();
    patchOrgCompany.mockClear();
    getRoleModulesState.mockResolvedValue({ flagOn: false, rows: [] });
  });
  afterEach(cleanup);

  it("flag off: matrix is disabled with a note, the flag is locked for an admin, nothing saves", async () => {
    wrap();
    await screen.findByText(/changes nothing/);
    const table = screen.getByTestId("role-modules-table");
    const switches = within(table).getAllByRole("switch");
    expect(switches.length).toBe(24);
    for (const s of switches) expect(s.hasAttribute("disabled") || s.hasAttribute("data-disabled") || s.getAttribute("aria-disabled") === "true").toBe(true);
    expect(screen.getByText("Platform owner only")).toBeTruthy();
    fireEvent.click(switches[0]);
    expect(saveRoleModule).not.toHaveBeenCalled();
    expect(within(table).getByText("Dashboard, Users, Settings")).toBeTruthy();
  });

  it("platform owner can switch the flag", async () => {
    owner = true;
    wrap();
    await screen.findByText(/changes nothing/);
    const flagSwitch = within(screen.getByTestId("role-modules-flag")).getByRole("switch");
    await waitFor(() => expect(flagSwitch.hasAttribute("disabled")).toBe(false));
    fireEvent.click(flagSwitch);
    await waitFor(() => expect(patchOrgCompany).toHaveBeenCalledWith(ORG, { feature_role_modules: true }));
  });

  it("flag on: an admin edits a cell; modules outside the plan stay off and locked", async () => {
    getRoleModulesState.mockResolvedValue({ flagOn: true, rows: [{ role: "dispatcher", module_key: "billing", enabled: false }] });
    wrap();
    const table = screen.getByTestId("role-modules-table");
    const dispatcherBilling = await within(table).findByRole("switch", { name: "Dispatcher: Billing and invoices" });
    await waitFor(() => expect(dispatcherBilling.getAttribute("aria-checked")).toBe("false"));
    const mgrReports = within(table).getByRole("switch", { name: "Manager: Reports" });
    expect(mgrReports.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(mgrReports);
    await waitFor(() => expect(saveRoleModule).toHaveBeenCalledWith(ORG, "manager", "reports", false));
    const payroll = within(table).getByRole("switch", { name: "Admin: Payroll" });
    expect(payroll.getAttribute("aria-checked")).toBe("false");
    expect(payroll.hasAttribute("disabled") || payroll.hasAttribute("data-disabled")).toBe(true);
  });

  it("flag on but not an admin: read only", async () => {
    role = "manager";
    getRoleModulesState.mockResolvedValue({ flagOn: true, rows: [] });
    wrap();
    const table = screen.getByTestId("role-modules-table");
    const s = await within(table).findByRole("switch", { name: "Manager: Reports" });
    expect(s.hasAttribute("disabled") || s.hasAttribute("data-disabled")).toBe(true);
  });
});
