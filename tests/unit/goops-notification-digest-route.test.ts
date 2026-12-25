import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const inserts: Record<string, unknown>[] = [];
const tables: Record<string, unknown[]> = {};

function builder(table: string) {
  const b: Record<string, unknown> = {};
  const chain = () => b;
  for (const m of ["select", "eq", "is", "not", "contains", "limit", "or", "gte", "neq"]) b[m] = chain;
  b.insert = (row: Record<string, unknown>) => {
    inserts.push({ table, ...row });
    return Promise.resolve({ error: null });
  };
  (b as { then: unknown }).then = (res: (v: unknown) => unknown) => res({ data: tables[table] ?? [], error: null });
  return b;
}
vi.mock("@/lib/supabase/admin", () => ({
  createServiceClient: () => ({ from: builder, rpc: () => Promise.resolve({ data: ["core"], error: null }) }),
}));
vi.mock("@/features/maintenance/lib/insights-queries", () => ({ listDue: async () => [] }));

import { GET } from "@/app/api/cron/notification-digest/route";

const req = (auth?: string) => new Request("http://x/api/cron/notification-digest", { headers: auth ? { authorization: auth } : {} });

beforeEach(() => {
  inserts.length = 0;
  process.env.CRON_SECRET = "test-secret";
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-28T05:10:00Z")); // Monday 07:10 SAST
  tables.organisations = [{ id: "o1" }];
  tables.organisation_members = [{ user_id: "u1", role: "organisation_admin", profiles: { email: "a@example.com", is_platform_owner: false } }];
  tables.notification_user_prefs = [{ user_id: "u1", alert_type: "compliance_driver_pdp", in_app: true, email: true }];
  tables.drivers = [{ id: "d1", full_name: "Sipho", profile_id: null, license_expires_on: null, pdp_expires_on: "2026-12-30" }];
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.CRON_SECRET;
});

describe("notification-digest route is log only", () => {
  it("rejects without the bearer", async () => {
    expect((await GET(req())).status).toBe(401);
  });

  it("writes status 'skipped' with the log-only error and never calls fetch (no provider)", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    process.env.NOTIFICATION_EMAIL_SEND = "true";
    const res = await GET(req("Bearer test-secret"));
    const body = await res.json();
    expect(body).toMatchObject({ mode: "log_only", digests_logged: 1, email_send_flag_ignored: true });
    expect(inserts).toHaveLength(1);
    expect(inserts[0]).toMatchObject({
      table: "notification_outbox",
      status: "skipped",
      last_error: "log only: digest not sent",
      template_key: "notification_digest",
      recipient: "a@example.com",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    delete process.env.NOTIFICATION_EMAIL_SEND;
    vi.unstubAllGlobals();
  });
});
