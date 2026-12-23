import { afterEach, describe, expect, it, vi } from "vitest";

import {
  fetchInvoicePdfFile,
  filenameFromContentDisposition,
  InvoicePdfFallbackError,
  invoicePdfApiPath,
} from "@/features/invoices/lib/fetch-invoice-pdf";

describe("fetch-invoice-pdf helpers", () => {
  it("builds the API path", () => {
    expect(invoicePdfApiPath("abc")).toBe("/api/invoices/abc/pdf");
  });

  it("reads the filename from Content-Disposition", () => {
    expect(
      filenameFromContentDisposition(
        `attachment; filename="John_INV_14122026_20122026.pdf"; filename*=UTF-8''x`
      )
    ).toBe("John_INV_14122026_20122026.pdf");
    expect(filenameFromContentDisposition(null)).toBeNull();
    expect(filenameFromContentDisposition('attachment; filename="../x.pdf"')).toBeNull();
  });
});

describe("fetchInvoicePdfFile failures", () => {
  afterEach(() => vi.unstubAllGlobals());
  const stub = (res: Response | Error) =>
    vi.stubGlobal("fetch", async () => {
      if (res instanceof Error) throw res;
      return res;
    });
  const json = (status: number, body: object) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  it("falls back to print for 5xx, network errors and non-PDF 200s", async () => {
    for (const r of [
      json(504, { error: "too slow" }),
      json(502, { error: "x", code: "vercel_auth" }),
      new Response("<html>", { status: 200, headers: { "Content-Type": "text/html" } }),
      new Error("offline"),
    ]) {
      stub(r);
      await expect(fetchInvoicePdfFile("i", "f.pdf")).rejects.toBeInstanceOf(
        InvoicePdfFallbackError
      );
    }
  });

  it("does not fall back for 401/403/404", async () => {
    for (const status of [401, 403, 404]) {
      stub(json(status, { error: "x" }));
      const err = await fetchInvoicePdfFile("i", "f.pdf").catch((e) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err).not.toBeInstanceOf(InvoicePdfFallbackError);
    }
  });
});
