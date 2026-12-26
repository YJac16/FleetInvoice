import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ rpc: vi.fn(), getUser: vi.fn() }));

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getUser: () => state.getUser() },
    rpc: state.rpc,
  }),
}));
vi.mock("../../lib/env", () => ({
  env: { supabaseUrl: "https://x.supabase.co", supabaseAnonKey: "k" },
  isSupabaseConfigured: () => true,
}));

import { updateSession } from "../../lib/supabase/middleware";

function req(host: string, cookie?: string) {
  return new NextRequest("https://" + host + "/dashboard", { headers: { host, ...(cookie ? { cookie } : {}) } });
}

/** postgrest-like builder: resolves with `result`, or never, but rejects when the signal aborts. */
function builder(result: unknown | "hang") {
  return {
    abortSignal(signal: AbortSignal) {
      return new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
        if (result !== "hang") resolve(result);
      });
    },
  };
}

beforeEach(() => {
  state.rpc.mockReset();
  state.getUser.mockReset().mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
});

describe("white-label lookup in middleware", () => {
  it("a lookup that never resolves is aborted and the request still completes within ~2 s", async () => {
    state.rpc.mockReturnValue(builder("hang"));
    const t = Date.now();
    const res = await updateSession(req("demo.goops.co.za"));
    expect(Date.now() - t).toBeLessThan(2500);
    expect(res.status).toBe(200);
    // no theme, but a short negative cache so the next requests do not pay 1.5 s again
    expect(res.cookies.get("workops_wl")?.value).toBe("none");
  });

  it("a fast lookup still sets workops_wl", async () => {
    state.rpc.mockReturnValue(builder({ data: [{ organisation_id: "o1", logo_url: null, primary_color: "#111", accent_color: "#222" }] }));
    const res = await updateSession(req("acme.goops.co.za"));
    expect(res.cookies.get("workops_wl")?.value).toContain("o1");
  });

  it("skips the lookup on vercel.app, localhost and when the cookie already exists", async () => {
    state.rpc.mockReturnValue(builder({ data: [] }));
    await updateSession(req("goops-demo.vercel.app"));
    await updateSession(req("localhost:3000"));
    await updateSession(req("demo.goops.co.za", "workops_wl=%7B%7D"));
    expect(state.rpc).not.toHaveBeenCalled();
  });
});

describe("negative white-label cache", () => {
  it("a host with no row gets workops_wl=none (5 min)", async () => {
    state.rpc.mockReturnValue(builder({ data: [] }));
    const res = await updateSession(req("demo.goops.co.za"));
    expect(res.cookies.get("workops_wl")?.value).toBe("none");
    expect(res.cookies.get("workops_wl")?.maxAge).toBe(300);
  });
  it("workops_wl=none skips the RPC", async () => {
    await updateSession(req("demo.goops.co.za", "workops_wl=none"));
    expect(state.rpc).not.toHaveBeenCalled();
  });
});

describe("getUser outage guard", () => {
  const protectedReq = (cookie?: string) =>
    new NextRequest("https://goops-demo.vercel.app/dashboard", { headers: { host: "goops-demo.vercel.app", ...(cookie ? { cookie } : {}) } });

  it("timeout with an auth cookie does NOT redirect to /login", async () => {
    vi.useFakeTimers();
    state.getUser.mockReturnValue(new Promise(() => {}));
    const p = updateSession(protectedReq("sb-abc-auth-token=x"));
    await vi.advanceTimersByTimeAsync(3100);
    const res = await p;
    vi.useRealTimers();
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });
  it("timeout with chunked auth cookie parts also continues", async () => {
    vi.useFakeTimers();
    state.getUser.mockReturnValue(new Promise(() => {}));
    const p = updateSession(protectedReq("sb-abc-auth-token.0=x"));
    await vi.advanceTimersByTimeAsync(3100);
    expect((await p).headers.get("location")).toBeNull();
    vi.useRealTimers();
  });
  it("timeout without a cookie is treated as signed out and redirects to /login", async () => {
    vi.useFakeTimers();
    state.getUser.mockReturnValue(new Promise(() => {}));
    const p = updateSession(protectedReq());
    await vi.advanceTimersByTimeAsync(3100);
    const res = await p;
    vi.useRealTimers();
    expect(res.headers.get("location")).toContain("/login");
  });
  it("a 5xx auth error with a cookie continues; a plain no-user result still redirects", async () => {
    state.getUser.mockResolvedValue({ data: { user: null }, error: { status: 504, name: "AuthRetryableFetchError" } });
    expect((await updateSession(protectedReq("sb-abc-auth-token=x"))).headers.get("location")).toBeNull();
    state.getUser.mockResolvedValue({ data: { user: null }, error: { status: 401, name: "AuthApiError" } });
    expect((await updateSession(protectedReq("sb-abc-auth-token=x"))).headers.get("location")).toContain("/login");
  });
});
