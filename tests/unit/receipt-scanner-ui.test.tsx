import { readFileSync } from "node:fs";
import path from "node:path";

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseFuelReceipt } from "@/features/fuel/lib/receipt-parser";

const tesseractLoaded = vi.fn();
vi.mock("tesseract.js", () => {
  tesseractLoaded();
  return { createWorker: vi.fn() };
});

const scanMock = vi.fn();
vi.mock("@/features/fuel/lib/receipt-ocr", async () => {
  const actual = await vi.importActual<typeof import("@/features/fuel/lib/receipt-ocr")>(
    "@/features/fuel/lib/receipt-ocr"
  );
  return { ...actual, scanFuelReceipt: (...a: unknown[]) => scanMock(...a) };
});

import {
  ReceiptScannerButton,
  planScanFills,
} from "@/features/fuel/components/receipt-scanner-button";

const NOW = new Date("2026-12-26T10:00:00Z");
const SLIP = `ENGEN
DATE: 14/11/2025
LITRES 45.20
R 22.90/L
TOTAL R 1,535.00`; // total deliberately wrong -> math mismatch
const GOOD = `ENGEN\nDATE: 14/11/2025\nLITRES 45.20\nR 22.90/L\nTOTAL R 1,035.08`;
const parsed = (t: string) => parseFuelReceipt(t, { now: NOW });
const file = () => new File(["x"], "slip.jpg", { type: "image/jpeg" });

beforeEach(() => {
  scanMock.mockReset();
});
afterEach(cleanup);

describe("ReceiptScannerButton", () => {
  it("renders a >=44px Scan receipt button and never loads tesseract on mount", () => {
    render(<ReceiptScannerButton source={file()} onApply={() => undefined} />);
    const btn = screen.getByRole("button", { name: "Scan receipt" });
    expect(btn.className).toMatch(/min-h-11/);
    expect(tesseractLoaded).not.toHaveBeenCalled();
    expect(scanMock).not.toHaveBeenCalled();
  });

  it("is disabled until a slip image is chosen", () => {
    render(<ReceiptScannerButton source={null} onApply={() => undefined} />);
    expect(screen.getByRole("button", { name: "Scan receipt" })).toBeDisabled();
  });

  it("shows progress, disables while scanning, pre-fills and shows review badges", async () => {
    let resolve!: (v: unknown) => void;
    scanMock.mockImplementation(
      (...args: unknown[]) =>
        new Promise((r) => {
          (args[1] as (p: number) => void)(45);
          resolve = r;
        })
    );
    const onApply = vi.fn();
    render(<ReceiptScannerButton source={file()} onApply={onApply} canSeePrice />);
    fireEvent.click(screen.getByRole("button", { name: "Scan receipt" }));
    const busy = await screen.findByRole("button", { name: /Scanning… 45%/ });
    expect(busy).toBeDisabled();
    expect(onApply).not.toHaveBeenCalled();

    resolve(parsed(SLIP));
    const summary = await screen.findByTestId("scan-summary");
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply.mock.calls[0][0]).toMatchObject({ litres: "45.2", date: "2025-11-14", stationName: "Engen" });
    expect(summary.textContent).toMatch(/Review values before saving/);
    expect(summary.textContent).toMatch(/Nothing has been saved/);
    // math mismatch -> uncertain badges
    expect(summary.querySelectorAll('[data-status="check"]').length).toBeGreaterThan(0);
    expect(summary.textContent).toMatch(/does not match the total/);
  });

  it("flags missing fields", async () => {
    scanMock.mockResolvedValue(parsed("LITRES 40.00"));
    render(<ReceiptScannerButton source={file()} onApply={() => undefined} />);
    fireEvent.click(screen.getByRole("button", { name: "Scan receipt" }));
    const summary = await screen.findByTestId("scan-summary");
    expect(summary.querySelector('[data-status="missing"]')).not.toBeNull();
  });

  it("shows an error and applies nothing when the scan fails", async () => {
    scanMock.mockRejectedValue(new Error("No text could be read"));
    const onApply = vi.fn();
    render(<ReceiptScannerButton source={file()} onApply={onApply} />);
    fireEvent.click(screen.getByRole("button", { name: "Scan receipt" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/No text could be read/));
    expect(onApply).not.toHaveBeenCalled();
  });

  it("without price access: no price fills and no price text anywhere", async () => {
    scanMock.mockResolvedValue(parsed(GOOD));
    const onApply = vi.fn();
    const { container } = render(<ReceiptScannerButton source={file()} onApply={onApply} canSeePrice={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Scan receipt" }));
    await screen.findByTestId("scan-summary");
    const fills = onApply.mock.calls[0][0];
    expect(fills.slipTotal).toBeUndefined();
    expect(fills.slipPricePerLitre).toBeUndefined();
    expect(container.textContent).not.toMatch(/1,?035|22\.90|Slip total|Price per litre/);
  });

  it("price lock: never fills or offers locked price fields", async () => {
    scanMock.mockResolvedValue(parsed(GOOD));
    const onApply = vi.fn();
    render(<ReceiptScannerButton source={file()} onApply={onApply} canSeePrice priceLocked />);
    fireEvent.click(screen.getByRole("button", { name: "Scan receipt" }));
    const summary = await screen.findByTestId("scan-summary");
    const fills = onApply.mock.calls[0][0];
    expect(fills.slipTotal).toBeUndefined();
    expect(fills.slipPricePerLitre).toBeUndefined();
    expect(fills.litres).toBe("45.2");
    expect(summary.querySelectorAll('[data-status="locked"]').length).toBe(2);
  });

  it("never overwrites a station the user already typed", () => {
    const plan = planScanFills(parsed(GOOD), { canSeePrice: false, hasStation: true });
    expect(plan.fills.stationName).toBeUndefined();
  });
});

describe("source guarantees", () => {
  const src = (p: string) => readFileSync(path.resolve(__dirname, "../..", p), "utf8");

  it("tesseract.js is only dynamically imported, in the OCR helper", () => {
    const ocr = src("features/fuel/lib/receipt-ocr.ts");
    expect(ocr).toMatch(/await import\("tesseract\.js"\)/);
    expect(ocr).not.toMatch(/^import .*tesseract/m);
    for (const f of [
      "features/fuel/components/receipt-scanner-button.tsx",
      "features/fuel/components/fuel-fillups-page.tsx",
      "features/fuel/lib/receipt-parser.ts",
    ]) {
      expect(src(f), f).not.toMatch(/tesseract/);
    }
  });

  it("driver fuel page has no receipt scanner or price UI", () => {
    const d = src("features/fuel/components/driver-fuel-page.tsx");
    expect(d).not.toMatch(/ReceiptScanner|receipt-ocr|receipt-parser|scanFuelReceipt|tesseract|slipTotal|slipPricePerLitre|total_amount/);
  });

  it("scanner never saves: no service / mutation calls", () => {
    const b = src("features/fuel/components/receipt-scanner-button.tsx");
    expect(b).not.toMatch(/services\/|useMutation|logFuelFillup|reviewFuelFillup|\.rpc\(|fetch\(/);
  });
});
