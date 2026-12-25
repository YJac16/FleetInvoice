import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ rpc: vi.fn() }));

vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({
    auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) },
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

beforeEach(() => state.rpc.mockReset());

describe("white-label lookup in middleware", () => {
  it("a lookup that never resolves is aborted and the request still completes within ~2 s", async () => {
    state.rpc.mockReturnValue(builder("hang"));
    const t = Date.now();
    const res = await updateSession(req("demo.goops.co.za"));
    expect(Date.now() - t).toBeLessThan(2500);
    expect(res.status).toBe(200);
    expect(res.cookies.get("workops_wl")).toBeUndefined();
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
