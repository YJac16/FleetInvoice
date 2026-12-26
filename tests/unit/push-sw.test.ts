import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";

type Handler = (event: Record<string, unknown>) => void;

function loadSw(windows: Array<{ url: string; focus: () => Promise<void>; navigate?: (u: string) => Promise<void> }> = []) {
  const handlers: Record<string, Handler> = {};
  const openWindow = vi.fn(async () => undefined);
  const showNotification = vi.fn(async () => undefined);
  const self = {
    location: { origin: "https://app.goops.test" },
    addEventListener: (t: string, h: Handler) => (handlers[t] = h),
    skipWaiting: vi.fn(),
    clients: { claim: vi.fn(async () => undefined), matchAll: vi.fn(async () => windows), openWindow },
    registration: { showNotification },
  };
  const code = readFileSync(path.resolve(__dirname, "../../public/sw.js"), "utf8");
  vm.runInNewContext(code, { self, URL, fetch: vi.fn(), JSON, Promise });
  return { handlers, self, openWindow, showNotification };
}

async function click(url: unknown, windows: Parameters<typeof loadSw>[0] = []) {
  const sw = loadSw(windows);
  let p: Promise<unknown> = Promise.resolve();
  sw.handlers.notificationclick({
    notification: { close: vi.fn(), data: { url } },
    waitUntil: (x: Promise<unknown>) => (p = x),
  });
  await p;
  return sw;
}

describe("sw.js notificationclick url guard", () => {
  it.each([
    ["/trips/123", "/trips/123"],
    ["/driver?x=1#a", "/driver?x=1#a"],
    ["//evil.example/x", "/"],
    ["/\\evil.example", "/"],
    ["https://evil.example/", "/"],
    ["javascript:alert(1)", "/"],
    ["trips", "/"],
    [undefined, "/"],
    [42, "/"],
  ])("opens %j as %j when no window is open", async (input, expected) => {
    const sw = await click(input);
    expect(sw.openWindow).toHaveBeenCalledWith(expected);
  });

  it("focuses and navigates an open same-origin window instead of opening a new one", async () => {
    const focus = vi.fn(async () => undefined);
    const navigate = vi.fn(async () => undefined);
    const sw = await click("/driver", [{ url: "https://app.goops.test/hub", focus, navigate }]);
    expect(focus).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith("/driver");
    expect(sw.openWindow).not.toHaveBeenCalled();
  });
});

describe("sw.js push", () => {
  it("always shows a notification, with fallbacks for bad payloads", async () => {
    const sw = loadSw();
    let p: Promise<unknown> = Promise.resolve();
    sw.handlers.push({ data: { json: () => { throw new Error("bad"); } }, waitUntil: (x: Promise<unknown>) => (p = x) });
    await p;
    expect(sw.showNotification).toHaveBeenCalledWith("GoOps", expect.objectContaining({ icon: "/icon-192.png", badge: "/icon-192.png", data: { url: "/" } }));
  });

  it("uses title, body, tag and a safe url from the payload", async () => {
    const sw = loadSw();
    let p: Promise<unknown> = Promise.resolve();
    sw.handlers.push({ data: { json: () => ({ title: "T", body: "B", url: "//x.y", tag: "k" }) }, waitUntil: (x: Promise<unknown>) => (p = x) });
    await p;
    expect(sw.showNotification).toHaveBeenCalledWith("T", expect.objectContaining({ body: "B", tag: "k", data: { url: "/" } }));
  });

  it("skipWaiting on install and claims clients on activate", () => {
    const sw = loadSw();
    sw.handlers.install({});
    expect(sw.self.skipWaiting).toHaveBeenCalled();
    sw.handlers.activate({ waitUntil: vi.fn() });
    expect(sw.self.clients.claim).toHaveBeenCalled();
  });
});
