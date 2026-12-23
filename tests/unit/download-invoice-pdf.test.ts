import { describe, expect, it } from "vitest";

import { computePageBreaks } from "@/features/invoices/lib/download-invoice-pdf";

describe("computePageBreaks", () => {
  it("returns no breaks when content fits one page", () => {
    expect(computePageBreaks(800, 1000, [100, 400])).toEqual([]);
  });

  it("breaks on the last boundary that fits, never mid-row", () => {
    expect(computePageBreaks(1500, 1000, [300, 900, 980, 1200])).toEqual([980]);
  });

  it("falls back to a hard cut when no boundary is usable", () => {
    expect(computePageBreaks(1500, 1000, [])).toEqual([1000]);
  });
});
