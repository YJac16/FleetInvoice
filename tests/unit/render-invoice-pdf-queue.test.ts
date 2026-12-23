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
