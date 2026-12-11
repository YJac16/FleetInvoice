import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const getUser = vi.fn();
const rpc = vi.fn();
const upsert = vi.fn();
const adminFrom = vi.fn();
const userFrom = vi.fn();
const revalidatePath = vi.fn();

const createClient = vi.fn(async () => ({ auth: { getUser }, rpc, from: userFrom }));
const createServiceClient = vi.fn(() => ({ from: adminFrom }));

vi.mock("@/lib/supabase/server", () => ({ createClient }));
vi.mock("@/lib/supabase/admin", () => ({ createServiceClient }));
vi.mock("next/cache", () => ({ revalidatePath }));

const DEMO_URL = "https://afeeqbcwwpquqjeowksa.supabase.co";
const LIVE_URL = "https://abcdefghijklmnopqrst.supabase.co";

function req(body: unknown) {
  return new NextRequest("http://localhost/api/demo/plan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function setEnv(mode: string | undefined, url: string) {
  vi.stubEnv("DEMO_MODE", mode as string);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", url);
}

function wireAdminClient() {
  adminFrom.mockImplementation((table: string) => {
    if (table === "organisations") {
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: "org-demo" } }) }) }) };
    }
    if (table === "plans") {
      return {
        select: () => ({
          eq: (_c: string, code: string) => ({
            eq: () => ({ maybeSingle: async () => ({ data: { id: `plan-${code}` } }) }),
          }),
        }),
      };
    }
    if (table === "subscriptions") return { upsert };
    throw new Error(`unexpected table ${table}`);
  });
}

function asUser(opts: { email?: string; owner?: boolean; orgAdmin?: boolean }) {
  getUser.mockResolvedValue({ data: { user: { id: "u1", email: opts.email ?? "demo-admin@example.com" } } });
  rpc.mockImplementation(async (name: string) => ({
    data: name === "is_platform_owner" ? Boolean(opts.owner) : Boolean(opts.orgAdmin),
    error: null,
  }));
}

describe("POST /api/demo/plan", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    const { resetDemoRateLimit } = await import("@/lib/demo/rate-limit");
    resetDemoRateLimit();
    upsert.mockResolvedValue({ error: null });
    wireAdminClient();
    asUser({ orgAdmin: true });
  });

  it.each([
    ["DEMO_MODE unset", undefined, DEMO_URL],
    ["DEMO_MODE false", "false", DEMO_URL],
    ["live Supabase ref even with DEMO_MODE=true", "true", LIVE_URL],
  ])("live / demo off (%s): 404, no auth lookup, zero DB access", async (_n, mode, url) => {
    setEnv(mode, url);
    const { POST } = await import("@/app/api/demo/plan/route");
    const res = await POST(req({ plan: "scale" }));
    expect(res.status).toBe(404);
    expect(createClient).not.toHaveBeenCalled();
    expect(createServiceClient).not.toHaveBeenCalled();
    expect(adminFrom).not.toHaveBeenCalled();
    expect(upsert).not.toHaveBeenCalled();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it("401 when signed out, 403 for a non-demo account; no writes", async () => {
    setEnv("true", DEMO_URL);
    const { POST } = await import("@/app/api/demo/plan/route");
    getUser.mockResolvedValue({ data: { user: null } });
    expect((await POST(req({ plan: "growth" }))).status).toBe(401);
    asUser({ email: "someone@example.org", orgAdmin: true });
    expect((await POST(req({ plan: "growth" }))).status).toBe(403);
    expect(upsert).not.toHaveBeenCalled();
  });

  it("403 for a demo account that is neither org admin nor platform owner", async () => {
    setEnv("true", DEMO_URL);
    asUser({ email: "demo-driver@example.com" });
    const { POST } = await import("@/app/api/demo/plan/route");
    expect((await POST(req({ plan: "scale" }))).status).toBe(403);
    expect(upsert).not.toHaveBeenCalled();
  });

  it.each(["pro", "", null, 3, undefined])("400 for an unknown plan (%s)", async (plan) => {
    setEnv("true", DEMO_URL);
    const { POST } = await import("@/app/api/demo/plan/route");
    expect((await POST(req({ plan }))).status).toBe(400);
    expect(upsert).not.toHaveBeenCalled();
  });

  it.each(["starter", "growth", "scale"])("demo admin switches the demo org to %s", async (plan) => {
    setEnv("true", DEMO_URL);
    const { POST } = await import("@/app/api/demo/plan/route");
    const res = await POST(req({ plan }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, plan });
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(upsert.mock.calls[0]![0]).toMatchObject({
      organisation_id: "org-demo",
      plan_id: `plan-${plan}`,
      status: "active",
    });
    expect(upsert.mock.calls[0]![1]).toEqual({ onConflict: "organisation_id" });
    expect(revalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it("platform owner may switch", async () => {
    setEnv("true", DEMO_URL);
    asUser({ email: "demo@goops.co.za", owner: true });
    const { POST } = await import("@/app/api/demo/plan/route");
    expect((await POST(req({ plan: "growth" }))).status).toBe(200);
  });
});

describe("DemoPlanSwitcher (server component)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  it("renders nothing and never touches Supabase when demo is off (live)", async () => {
    setEnv("true", LIVE_URL);
    const { DemoPlanSwitcher } = await import("@/components/demo/plan-switcher");
    expect(await DemoPlanSwitcher()).toBeNull();
    expect(createClient).not.toHaveBeenCalled();
  });

  it("renders nothing for a signed-out or non-demo viewer", async () => {
    setEnv("true", DEMO_URL);
    const { DemoPlanSwitcher } = await import("@/components/demo/plan-switcher");
    getUser.mockResolvedValue({ data: { user: null } });
    expect(await DemoPlanSwitcher()).toBeNull();
    getUser.mockResolvedValue({ data: { user: { id: "u", email: "x@example.org" } } });
    expect(await DemoPlanSwitcher()).toBeNull();
  });
});
