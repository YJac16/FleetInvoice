import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sendPush = vi.fn();
vi.mock("@/lib/push/send", () => ({ isPushSendConfigured: () => cfg.keys, sendPush: (...a: unknown[]) => sendPush(...a) }));
vi.mock("@/features/maintenance/lib/insights-queries", () => ({ listDue: async () => [] }));

const cfg = { keys: true };
const tables: Record<string, { data?: unknown[]; error?: { code: string } | null }> = {};
const upserts: { table: string; rows: Record<string, unknown>[] }[] = [];
const deletes: string[] = [];

function builder(table: string) {
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "not", "in", "limit", "or", "gte", "lt", "neq", "order", "range"]) b[m] = () => b;
  b.upsert = (rows: Record<string, unknown>[]) => {
    upserts.push({ table, rows });
    return Promise.resolve({ error: null });
  };
  b.delete = () => {
    deletes.push(table);
    return b;
  };
  (b as { then: unknown }).then = (res: (v: unknown) => unknown) => {
    const t = tables[table] ?? {};
    return res({ data: t.data ?? [], error: t.error ?? null, count: 0 });
  };
  return b;
}
vi.mock("@/lib/supabase/admin", () => ({
  createServiceClient: () => ({ from: builder, rpc: () => Promise.resolve({ data: ["core"], error: null }) }),
}));

import { GET } from "@/app/api/cron/push-dispatch/route";
import { isPublicBearerApiPath } from "@/lib/auth/cron-public-paths";

const req = (auth?: string) => new Request("http://x/api/cron/push-dispatch", { headers: auth ? { authorization: auth } : {} });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-28T08:00:00Z"));
  process.env.CRON_SECRET = "test-secret";
  cfg.keys = true;
  upserts.length = 0;
  deletes.length = 0;
  sendPush.mockReset();
  sendPush.mockResolvedValue("sent");
  for (const k of Object.keys(tables)) delete tables[k];
  tables.organisations = { data: [{ id: "o1" }] };
  tables.push_subscriptions = { data: [{ id: "s1", user_id: "u1", endpoint: "https://push.example/secret-endpoint", p256dh: "k", auth: "a", failure_count: 0 }] };
  tables.organisation_members = { data: [{ user_id: "u1", role: "driver", profiles: { is_platform_owner: false } }] };
  tables.drivers = { data: [{ id: "d1", full_name: "Sipho", profile_id: "u1", license_expires_on: null, pdp_expires_on: "2027-01-05" }] };
  tables.notification_user_prefs = { data: [{ user_id: "u1", alert_type: "compliance_driver_pdp", in_app: true, email: false, push: true }] };
  tables.notification_user_settings = { data: [{ user_id: "u1", email_frequency: "instant" }] };
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.CRON_SECRET;
});

describe("/api/cron/push-dispatch", () => {
  it("is a bearer path, and rejects without the bearer", async () => {
    expect(isPublicBearerApiPath("/api/cron/push-dispatch")).toBe(true);
    expect((await GET(req())).status).toBe(401);
    expect((await GET(req("Bearer wrong"))).status).toBe(401);
  });

  it("returns configured:false and sends nothing when 00121 is missing (no table)", async () => {
    tables.push_subscriptions = { error: { code: "42P01" } };
    const res = await GET(req("Bearer test-secret"));
    expect(await res.json()).toMatchObject({ configured: false });
    expect(sendPush).not.toHaveBeenCalled();
    expect(upserts).toEqual([]);
  });

  it("returns configured:false when the push column is missing on prefs", async () => {
    tables.notification_user_prefs = { error: { code: "42703" } };
    expect(await (await GET(req("Bearer test-secret"))).json()).toMatchObject({ configured: false });
    expect(sendPush).not.toHaveBeenCalled();
  });

  it("returns configured:false without VAPID keys", async () => {
    cfg.keys = false;
    expect(await (await GET(req("Bearer test-secret"))).json()).toMatchObject({ configured: false });
    expect(sendPush).not.toHaveBeenCalled();
  });

  it("first run records a baseline and sends nothing; the response has counts only", async () => {
    const res = await GET(req("Bearer test-secret"));
    const text = JSON.stringify(await res.json());
    expect(sendPush).not.toHaveBeenCalled();
    expect(upserts.flatMap((u) => u.rows).map((r) => r.status)).toEqual(expect.arrayContaining(["skipped"]));
    expect(upserts[0].rows.some((r) => r.alert_key === "__baseline__")).toBe(true);
    expect(text).not.toMatch(/secret-endpoint|push\.example|"k"/);
    expect(JSON.parse(text)).toMatchObject({ configured: true, baselined: 1 });
  });

  it("after the baseline, a new alert is pushed once and recorded as sent; endpoints never appear in the response", async () => {
    tables.push_deliveries = { data: [{ user_id: "u1", alert_key: "__baseline__", status: "skipped" }] };
    const res = await GET(req("Bearer test-secret"));
    const body = await res.json();
    expect(sendPush).toHaveBeenCalledTimes(1);
    expect(sendPush.mock.calls[0][1]).toMatchObject({ title: "PrDP expiring or expired", body: "05/01/2027", url: "/driver/documents" });
    expect(upserts.flatMap((u) => u.rows)).toContainEqual(expect.objectContaining({ user_id: "u1", status: "sent", alert_key: expect.stringContaining("compliance:driver_pdp:d1:2027-01-05") }));
    expect(body).toMatchObject({ instant_sent: 1 });
    expect(JSON.stringify(body)).not.toMatch(/push\.example/);
  });

  it("does not record a send that reached no device (retried next run) and counts removals", async () => {
    tables.push_deliveries = { data: [{ user_id: "u1", alert_key: "__baseline__", status: "skipped" }] };
    sendPush.mockResolvedValue("removed");
    const body = await (await GET(req("Bearer test-secret"))).json();
    expect(body).toMatchObject({ devices_removed: 1, instant_sent: 0 });
    expect(upserts.flatMap((u) => u.rows).some((r) => r.status === "sent")).toBe(false);
  });

  it("prunes old deliveries but keeps the baseline sentinel path (delete issued once)", async () => {
    await GET(req("Bearer test-secret"));
    expect(deletes).toEqual(["push_deliveries"]);
  });
});

describe("email digest stays log only", () => {
  it("the push dispatcher never writes to notification_outbox or calls fetch", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    tables.push_deliveries = { data: [{ user_id: "u1", alert_key: "__baseline__", status: "skipped" }] };
    await GET(req("Bearer test-secret"));
    expect(upserts.some((u) => u.table === "notification_outbox")).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
