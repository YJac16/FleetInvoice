import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@sparticuz/chromium", () => ({ default: {} }));
vi.mock("puppeteer-core", () => ({ default: {} }));

import {
  acquireRenderSlot,
  InvoicePdfRenderError,
} from "@/features/invoices/lib/render-invoice-pdf";

const far = () => Date.now() + 60_000;

describe("render slot queue", () => {
  it("runs one, queues one, refuses the third at once", async () => {
    const r1 = await acquireRenderSlot(far());
    let second = false;
    const p2 = acquireRenderSlot(far()).then((r) => ((second = true), r));
    await Promise.resolve();
    await expect(acquireRenderSlot(far())).rejects.toMatchObject({
      code: "busy",
      status: 503,
    });
    expect(second).toBe(false);
    r1();
    const r2 = await p2;
    expect(second).toBe(true);
    r2();
    // Slot is free again.
    (await acquireRenderSlot(far()))();
  });

  it("a waiter that outlives the deadline gets busy and frees the queue", async () => {
    const r1 = await acquireRenderSlot(far());
    await expect(acquireRenderSlot(Date.now() + 20)).rejects.toBeInstanceOf(
      InvoicePdfRenderError
    );
    // waiting slot is free again
    const p = acquireRenderSlot(far());
    r1();
    (await p)();
  });

  it("page-side failures are 502, not 401/403/404", () => {
    for (const code of [
      "page_login",
      "page_no_access",
      "page_not_found",
      "page_issuer_error",
      "vercel_auth",
    ] as const) {
      expect(new InvoicePdfRenderError(code).status).toBe(502);
    }
  });
});

import { afterEach } from "vitest";
import {
  detectPageState,
  pageFailureCode,
} from "@/features/invoices/lib/render-invoice-pdf";

describe("page failure mapping", () => {
  it("maps known markers and defaults unknown ones to a 502 render failure", () => {
    expect(pageFailureCode("page_no_access")).toBe("page_no_access");
    expect(pageFailureCode("page_surprise")).toBe("render_failed");
    expect(pageFailureCode(undefined)).toBe("render_failed");
    expect(new InvoicePdfRenderError(pageFailureCode("page_surprise")).status).toBe(502);
    // Even an unmapped code can never produce an undefined (200) status.
    expect(new InvoicePdfRenderError("nope" as never).status).toBe(502);
  });
});

describe("detectPageState", () => {
  afterEach(() => vi.unstubAllGlobals());
  const env = (loc: { hostname: string; pathname: string }, title = "", marker?: string) => {
    vi.stubGlobal("window", { location: loc });
    vi.stubGlobal("document", {
      title,
      querySelector: (sel: string) =>
        sel === "[data-invoice-print-state]" && marker
          ? { getAttribute: () => marker }
          : null,
    });
  };

  it("fails fast on Vercel sign-in by host, sso path or title", () => {
    env({ hostname: "vercel.com", pathname: "/sso-api" });
    expect(detectPageState(".s")).toBe("vercel_auth");
    env({ hostname: "x.vercel.com", pathname: "/" });
    expect(detectPageState(".s")).toBe("vercel_auth");
    env({ hostname: "app.vercel.app", pathname: "/.well-known/vercel/sso-callback" });
    expect(detectPageState(".s")).toBe("vercel_auth");
    env({ hostname: "app.vercel.app", pathname: "/x" }, "Authentication Required");
    expect(detectPageState(".s")).toBe("vercel_auth");
  });

  it("detects login and markers; otherwise keeps waiting", () => {
    env({ hostname: "a.test", pathname: "/login" });
    expect(detectPageState(".s")).toBe("page_login");
    env({ hostname: "a.test", pathname: "/invoices/1/print" }, "", "no_access");
    expect(detectPageState(".s")).toBe("page_no_access");
    env({ hostname: "a.test", pathname: "/invoices/1/print" });
    expect(detectPageState(".s")).toBeNull();
    env({ hostname: "notvercel.com", pathname: "/" });
    expect(detectPageState(".s")).toBeNull();
  });
});
