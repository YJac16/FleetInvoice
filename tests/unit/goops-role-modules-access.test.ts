import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
function query(table: string) {
  const filters: Array<(r: Row) => boolean> = [];
  const run = () => ({ data: (tables[table] ?? []).filter((r) => filters.every((f) => f(r))), error: null });
  const b = {
    select: () => b,
    eq: (c: string, v: unknown) => (filters.push((r) => r[c] === v), b),
    in: (c: string, vs: unknown[]) => (filters.push((r) => vs.includes(r[c])), b),
    maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
    then: (res: (v: unknown) => unknown) => Promise.resolve(run()).then(res),
  };
  return b;
}
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({ auth: { getUser: vi.fn() } })) }));
vi.mock("@/lib/supabase/admin", () => ({ createServiceClient: vi.fn(() => ({ from: (t: string) => query(t) })) }));

import { assertAnyModuleAccess } from "@/lib/auth/module-access";

const ORG = "o1";
beforeEach(() => {
  tables.profiles = [{ id: "disp", is_platform_owner: false }, { id: "adm", is_platform_owner: false }, { id: "own", is_platform_owner: true }];
  tables.organisation_members = [
    { organisation_id: ORG, user_id: "disp", role: "dispatcher", status: "active" },
    { organisation_id: ORG, user_id: "adm", role: "organisation_admin", status: "active" },
  ];
  tables.subscriptions = [{ organisation_id: ORG, plan_id: "p", status: "active" }];
  tables.module_entitlements = ["core", "billing", "reports"].map((module_key) => ({ plan_id: "p", module_key }));
  tables.org_role_modules = [
    { organisation_id: ORG, role: "dispatcher", module_key: "billing", enabled: false },
    { organisation_id: ORG, role: "dispatcher", module_key: "core", enabled: false },
    { organisation_id: ORG, role: "organisation_admin", module_key: "core", enabled: false },
  ];
  tables.org_settings = [{ organisation_id: ORG, feature_role_modules: false }];
});

describe("server module guard with per-role modules", () => {
  it("flag off: switched-off rows change nothing", async () => {
    expect((await assertAnyModuleAccess(["billing"], { organisationId: ORG, userId: "disp" })).ok).toBe(true);
  });
  it("flag on: a switched-off module is refused for that role only, as not entitled", async () => {
    tables.org_settings = [{ organisation_id: ORG, feature_role_modules: true }];
    const d = await assertAnyModuleAccess(["billing"], { organisationId: ORG, userId: "disp" });
    expect(d).toMatchObject({ ok: false, status: 403, error: "module_not_entitled" });
    expect((await assertAnyModuleAccess(["reports"], { organisationId: ORG, userId: "disp" })).ok).toBe(true);
    expect((await assertAnyModuleAccess(["billing"], { organisationId: ORG, userId: "adm" })).ok).toBe(true);
  });
  it("flag on: core can never be switched off, for a dispatcher or an admin", async () => {
    tables.org_settings = [{ organisation_id: ORG, feature_role_modules: true }];
    expect((await assertAnyModuleAccess(["core"], { organisationId: ORG, userId: "disp" })).ok).toBe(true);
    expect((await assertAnyModuleAccess(["core"], { organisationId: ORG, userId: "adm" })).ok).toBe(true);
  });
  it("flag on: it never grants a module the plan lacks, and the platform owner is untouched", async () => {
    tables.org_settings = [{ organisation_id: ORG, feature_role_modules: true }];
    tables.org_role_modules = [{ organisation_id: ORG, role: "dispatcher", module_key: "gps", enabled: true }];
    expect(await assertAnyModuleAccess(["gps"], { organisationId: ORG, userId: "disp" })).toMatchObject({ ok: false, error: "module_not_entitled" });
    tables.org_role_modules = [{ organisation_id: ORG, role: "dispatcher", module_key: "billing", enabled: false }];
    expect((await assertAnyModuleAccess(["billing"], { organisationId: ORG, userId: "own" })).ok).toBe(true);
  });
});
