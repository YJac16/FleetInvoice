import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/* ---- send.ts: 404/410 and failure cleanup (web-push mocked, no network) ---- */
vi.mock("server-only", () => ({}));
const sendNotification = vi.fn();
vi.mock("web-push", () => ({ default: { setVapidDetails: vi.fn(), sendNotification: (...a: unknown[]) => sendNotification(...a) } }));

const ops: { op: string; table: string; values?: Record<string, unknown>; id?: unknown }[] = [];
function dbBuilder(table: string) {
  const state: { op: string; values?: Record<string, unknown> } = { op: "select" };
  const b: Record<string, unknown> = {};
  b.update = (values: Record<string, unknown>) => ((state.op = "update"), (state.values = values), b);
  b.delete = () => ((state.op = "delete"), b);
  b.eq = (_c: string, id: unknown) => {
    ops.push({ op: state.op, table, values: state.values, id });
    return Promise.resolve({ error: null });
  };
  return b;
}
vi.mock("@/lib/supabase/admin", () => ({ createServiceClient: () => ({ from: dbBuilder }) }));

import { MAX_FAILURES, resetPushSendConfigForTests, sendPush } from "@/lib/push/send";

const row = (failure_count = 0) => ({ id: "s1", endpoint: "https://push.example/x", p256dh: "p", auth: "a", failure_count });
const payload = { title: "T", body: "", url: "/", tag: "k" };

beforeEach(() => {
  ops.length = 0;
  sendNotification.mockReset();
  resetPushSendConfigForTests();
  process.env.NEXT_PUBLIC_WEB_PUSH_PUBLIC_KEY = "pub";
  process.env.WEB_PUSH_PRIVATE_KEY = "priv";
});
afterEach(() => {
  delete process.env.NEXT_PUBLIC_WEB_PUSH_PUBLIC_KEY;
  delete process.env.WEB_PUSH_PRIVATE_KEY;
});

describe("sendPush cleanup", () => {
  it("success resets the failure count", async () => {
    sendNotification.mockResolvedValue({});
    expect(await sendPush(row(3), payload)).toBe("sent");
    expect(ops).toContainEqual(expect.objectContaining({ op: "update", values: expect.objectContaining({ failure_count: 0 }) }));
  });
  it.each([404, 410])("%i deletes the subscription", async (statusCode) => {
    sendNotification.mockRejectedValue({ statusCode });
    expect(await sendPush(row(), payload)).toBe("removed");
    expect(ops).toEqual([{ op: "delete", table: "push_subscriptions", values: undefined, id: "s1" }]);
  });
  it.each([429, 500, 503])("%i increments failure_count", async (statusCode) => {
    sendNotification.mockRejectedValue({ statusCode });
    expect(await sendPush(row(1), payload)).toBe("failed");
    expect(ops).toEqual([{ op: "update", table: "push_subscriptions", values: { failure_count: 2 }, id: "s1" }]);
  });
  it("deletes on the fifth consecutive failure", async () => {
    sendNotification.mockRejectedValue({ statusCode: 500 });
    expect(await sendPush(row(MAX_FAILURES - 1), payload)).toBe("removed");
    expect(ops[0]).toMatchObject({ op: "delete" });
  });
  it("is disabled without keys and never calls the push service", async () => {
    delete process.env.WEB_PUSH_PRIVATE_KEY;
    resetPushSendConfigForTests();
    expect(await sendPush(row(), payload)).toBe("disabled");
    expect(sendNotification).not.toHaveBeenCalled();
  });
});
