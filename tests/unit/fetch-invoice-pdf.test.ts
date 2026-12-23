import { describe, expect, it } from "vitest";

import {
  filenameFromContentDisposition,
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
