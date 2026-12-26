import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.fn();
const userId = "u1";
const queries: Array<[string, unknown]> = [];
let rowForUser: Record<string, { endpoint: string; id: string; p256dh: string; auth: string }> = {};

function table() {
  const filters: Record<string, unknown> = {};
  const q = {
    select: () => q,
    eq: (k: string, v: unknown) => {
      filters[k] = v;
      queries.push([k, v]);
      return q;
    },
    maybeSingle: async () => {
      const row = rowForUser[String(filters.user_id)];
      return { data: row && row.endpoint === filters.endpoint && filters.enabled === true ? row : null, error: null };
    },
  };
  return q;
}
const supabase = { rpc, from: vi.fn(() => table()) };

vi.mock("@/lib/push/context", async () => {
  const { NextResponse } = await import("next/server");
  return {
    getPushContext: vi.fn(async () => ({ supabase, user: { id: userId }, organisationId: "org1" })),
    isContext: (v: unknown) => !(v instanceof NextResponse),
    notConfigured: () => NextResponse.json({ configured: false }),
    readJson: async (r: Request) => r.json().catch(() => null),
  };
});
vi.mock("@/lib/supabase/admin", () => ({ createServiceClient: () => null }));
const sendPush = vi.fn();
vi.mock("@/lib/push/send", () => ({ isPushSendConfigured: () => true, sendPush: (...a: unknown[]) => sendPush(...a) }));

import { POST as subscribe } from "@/app/api/push/subscribe/route";
import { POST as testPush } from "@/app/api/push/test/route";
import { resetTestPushLimit } from "@/lib/push/rate-limit";

const KEYS = { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" };
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/abc";
const req = (body: unknown) => new Request("http://x/api", { method: "POST", body: JSON.stringify(body), headers: { "user-agent": "UA" } });

beforeEach(() => {
  vi.clearAllMocks();
  queries.length = 0;
  resetTestPushLimit();
  rowForUser = { u1: { id: "s1", endpoint: ENDPOINT, p256dh: "x", auth: "y" } };
  rpc.mockResolvedValue({ data: "id1", error: null });
  sendPush.mockResolvedValue("sent");
});

describe("POST /api/push/subscribe", () => {
  it("registers via RPC with the user's own org and user agent", async () => {
    const res = await subscribe(req({ endpoint: ENDPOINT, keys: KEYS, deviceLabel: " iPhone " }));
    expect(res.status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("push_register_device", expect.objectContaining({ p_organisation_id: "org1", p_endpoint: ENDPOINT, p_user_agent: "UA", p_device_label: "iPhone" }));
  });
  it.each([
    ["http endpoint", { endpoint: "http://x.test/a", keys: KEYS }],
    ["endpoint too long", { endpoint: `https://x.test/${"a".repeat(2050)}`, keys: KEYS }],
    ["missing keys", { endpoint: ENDPOINT }],
    ["bad auth key", { endpoint: ENDPOINT, keys: { ...KEYS, auth: "!!" } }],
    ["not an object", "nope"],
  ])("rejects %s with 400 and never calls the RPC", async (_n, body) => {
    const res = await subscribe(req(body));
    expect(res.status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("returns configured:false when migration 00121 is missing", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "PGRST202" } });
    const res = await subscribe(req({ endpoint: ENDPOINT, keys: KEYS }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ configured: false });
  });
});

describe("POST /api/push/test", () => {
  it("only targets the caller's own enabled device", async () => {
    const res = await testPush(req({ endpoint: ENDPOINT }));
    expect(res.status).toBe(200);
    expect(queries).toContainEqual(["user_id", "u1"]);
    expect(queries).toContainEqual(["endpoint", ENDPOINT]);
    expect(sendPush).toHaveBeenCalledWith(expect.objectContaining({ id: "s1" }), expect.objectContaining({ body: "GoOps test: phone notifications are on." }));
  });
  it("404s and sends nothing for someone else's endpoint", async () => {
    rowForUser = { other: { id: "s2", endpoint: "https://fcm.googleapis.com/fcm/send/theirs", p256dh: "x", auth: "y" } };
    const res = await testPush(req({ endpoint: "https://fcm.googleapis.com/fcm/send/theirs" }));
    expect(res.status).toBe(404);
    expect(sendPush).not.toHaveBeenCalled();
  });
  it("limits to one per 10 s per user", async () => {
    expect((await testPush(req({ endpoint: ENDPOINT }))).status).toBe(200);
    expect((await testPush(req({ endpoint: ENDPOINT }))).status).toBe(429);
  });
});
