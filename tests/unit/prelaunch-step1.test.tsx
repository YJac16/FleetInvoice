/**
 * Route C step 1: platform-only feature locks (00122), /organisations
 * platform-owner guard, Membership copy, fail-closed entitlements.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const root = path.resolve(__dirname, "../..");
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");

const session = vi.hoisted(() => ({ current: null as unknown }));
const rpc = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));
vi.mock("@/lib/auth/session", () => ({ getSessionContext: vi.fn(async () => session.current) }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc }) }));

import { PlanCard } from "@/features/subscriptions/components/plan-card";
import { guardPlatformOwner } from "@/lib/auth/platform-owner-guard";
import { orgEntitledModules } from "@/lib/auth/module-access";
import { EARLY_ACCESS_LABEL, PLAN_HIGHLIGHTS } from "@/lib/plans";
import { FAIL_OPEN_MODULES, hasModule } from "@/lib/entitlements";
import { listEntitledModules } from "@/services/subscriptions.service";
import type { PlanWithModules } from "@/types";

describe("00122 platform-only keys", () => {
  const sql = read("supabase/migrations/00122_prelaunch_feature_locks_and_plan_copy.sql");
  const block = sql.match(/v_platform_only constant text\[\] := array\[([\s\S]*?)\];/);
  const keys = [...(block?.[1] ?? "").matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
  const FEATURES = [
    "feature_role_modules", "feature_required_driver_docs", "feature_custom_fields",
    "feature_trip_rules", "feature_preferred_workshops", "feature_fuel_income_flag",
    "feature_brand_accent", "feature_csv_export",
  ];
  const PRICING = [
    "feature_pricing_settings", "fuel_price_basis", "invoice_vat_enabled", "invoice_vat_rate",
    "invoice_numbering_enabled", "invoice_next_number", "week_starts_on", "pay_run_cutoff_dow",
  ];

  it("defines all 16 platform-only keys", () => {
    expect(keys).toHaveLength(16);
    expect([...keys].sort()).toEqual([...FEATURES, ...PRICING].sort());
  });

  it("keeps signature, security definer, search_path and the 42501 lock", () => {
    expect(sql).toMatch(/create or replace function public\.settings_patch_org_settings\(\s*p_organisation_id uuid,\s*p_patch jsonb\s*\)/);
    expect(sql).toMatch(/security definer\s+set search_path = public/);
    expect(sql).toMatch(/v_key = any \(v_platform_only\) and not public\.is_platform_owner\(\)/);
    expect(sql).toMatch(/locked_pending_signoff: %', v_key using errcode = '42501'/);
  });

  it("does not drop the admin gate or write non-whitelisted keys", () => {
    expect(sql).toMatch(/unknown_setting: %/);
    expect(sql).toMatch(/has_org_role_names\(p_organisation_id, array\['organisation_admin'\]\)/);
  });
});

describe("/organisations guard", () => {
  beforeEach(() => {
    session.current = null;
  });

  it("redirects non-platform-owners to /dashboard", async () => {
    session.current = { isPlatformOwner: false, activeRole: "organisation_admin" };
    await expect(guardPlatformOwner()).rejects.toThrow("NEXT_REDIRECT:/dashboard");
  });

  it("fails closed on a missing flag and sends no session to /login", async () => {
    session.current = {};
    await expect(guardPlatformOwner()).rejects.toThrow("NEXT_REDIRECT:/dashboard");
    session.current = null;
    await expect(guardPlatformOwner()).rejects.toThrow("NEXT_REDIRECT:/login");
  });

  it("lets the platform owner through", async () => {
    session.current = { isPlatformOwner: true };
    await expect(guardPlatformOwner()).resolves.toBeUndefined();
  });

  it("the organisations layout calls the guard", () => {
    expect(read("app/(dashboard)/organisations/layout.tsx")).toContain("guardPlatformOwner()");
  });
});

describe("Membership copy", () => {
  const STALE = /\bsso\b|single sign|\bai\b|ai exceptions|employee portal|client portal|company portal|passenger portal|\bqr\b|payroll|geofence/i;
  const plan = (code: string, name: string): PlanWithModules =>
    ({
      id: code, code, name, tagline: null, description: null, is_active: true, sort_order: 1,
      currency: "ZAR", monthly_price_cents: 99000, included_vehicles: 8, extra_vehicle_cents: 9900,
      max_vehicles: 15, stripe_price_id: null, created_at: "", updated_at: "",
      // stale module keys must never surface as copy
      module_keys: ["sso", "ai", "payroll", "attendance", "portal", "passengers"],
    }) as unknown as PlanWithModules;
  const text = (code: string) => render(<PlanCard plan={plan(code, code)} isCurrent={false} />).container.textContent ?? "";

  it("has no stale promises in rendered cards, source or migration copy", () => {
    for (const code of ["starter", "growth", "scale"]) expect(text(code)).not.toMatch(STALE);
    for (const f of ["lib/plans.ts", "features/subscriptions/components/plan-card.tsx", "features/subscriptions/components/subscriptions-page.tsx"]) {
      const src = read(f).replace(/MODULE_LABELS[\s\S]*?\n};/, "");
      expect(src.replace(/import[\s\S]*?;\n/g, "")).not.toMatch(/employee portal|client portal|company portal|single sign|qr boarding|geofence|ai exceptions/i);
    }
    const sql = read("supabase/migrations/00122_prelaunch_feature_locks_and_plan_copy.sql");
    const copy = sql.slice(sql.indexOf("-- 2. Plan copy"), sql.indexOf("-- 3. Fail closed"));
    expect(copy).not.toMatch(STALE);
  });

  it("Starter lists the shipped core and CSV exports", () => {
    const t = text("starter");
    for (const f of ["Core trips", "Compliance", "Fuel logging", "Basic accident log", "Invoicing", "CSV exports"]) expect(t).toContain(f);
  });

  it("Growth highlights are present", () => {
    const t = text("growth");
    for (const f of ["Maintenance", "Worth keeping", "Fuel receipt scanner", "Accident follow-up & costs", "Custom required driver docs"]) expect(t).toContain(f);
  });

  it("Scale is marked early access and CSV is never a paid gate", () => {
    const t = text("scale");
    expect(t).toContain(EARLY_ACCESS_LABEL);
    expect(t).toContain("Driver–Vehicle Profitability");
    expect(PLAN_HIGHLIGHTS.scale.earlyAccess).toBe(true);
    expect(PLAN_HIGHLIGHTS.growth.features.join(" ")).not.toMatch(/csv/i);
    expect(PLAN_HIGHLIGHTS.scale.features.join(" ")).not.toMatch(/csv/i);
  });
});

describe("entitlements fail closed", () => {
  beforeEach(() => rpc.mockReset());

  it("FAIL_OPEN_MODULES grants nothing", () => {
    expect(FAIL_OPEN_MODULES).toEqual([]);
    expect(hasModule(FAIL_OPEN_MODULES, "core")).toBe(false);
  });

  it("listEntitledModules: RPC error, null, empty and junk all give []", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    rpc.mockResolvedValueOnce({ data: null, error: { message: "boom" } });
    expect(await listEntitledModules("o")).toEqual([]);
    rpc.mockResolvedValueOnce({ data: null, error: null });
    expect(await listEntitledModules("o")).toEqual([]);
    rpc.mockResolvedValueOnce({ data: [], error: null });
    expect(await listEntitledModules("o")).toEqual([]);
    rpc.mockResolvedValueOnce({ data: ["nope", 3], error: null });
    expect(await listEntitledModules("o")).toEqual([]);
    rpc.mockResolvedValueOnce({ data: ["core", "maintenance"], error: null });
    expect(await listEntitledModules("o")).toEqual(["core", "maintenance"]);
  });

  const admin = (tables: Record<string, { data?: unknown; error?: unknown }>) =>
    ({
      from: (t: string) => {
        const res = tables[t] ?? { data: [] };
        const q: Record<string, unknown> = {
          select: () => q, eq: () => q, in: () => q,
          then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: res.data ?? null, error: res.error ?? null }).then(ok),
        };
        return q;
      },
    }) as never;

  it("orgEntitledModules: no subscription or empty plan -> []", async () => {
    expect(await orgEntitledModules(admin({ subscriptions: { data: [] } }), "o")).toEqual([]);
    expect(await orgEntitledModules(admin({ subscriptions: { data: null } }), "o")).toEqual([]);
    expect(
      await orgEntitledModules(admin({ subscriptions: { data: [{ plan_id: "p" }] }, module_entitlements: { data: [] } }), "o")
    ).toEqual([]);
  });

  it("orgEntitledModules: query errors throw, never grant", async () => {
    await expect(orgEntitledModules(admin({ subscriptions: { error: new Error("db") } }), "o")).rejects.toThrow("db");
    await expect(
      orgEntitledModules(admin({ subscriptions: { data: [{ plan_id: "p" }] }, module_entitlements: { error: new Error("db2") } }), "o")
    ).rejects.toThrow("db2");
  });

  it("00122 makes org_entitled_modules fall back to an empty set", () => {
    const sql = read("supabase/migrations/00122_prelaunch_feature_locks_and_plan_copy.sql");
    const fn = sql.slice(sql.indexOf("function public.org_entitled_modules"));
    expect(fn).toMatch(/array\[\]::text\[\]\s*\)/);
    expect(fn).not.toMatch(/'sso'|'ai'|'core'/);
  });
});
