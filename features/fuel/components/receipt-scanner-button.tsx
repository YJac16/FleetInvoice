"use client";

import { useRef, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { ParsedReceipt, ReceiptField } from "@/features/fuel/lib/receipt-parser";
import { ReceiptScanError, scanFuelReceipt, type ScanSource } from "@/features/fuel/lib/receipt-ocr";
import { formatMoney } from "@/lib/money";

/** Values the scan suggests. Only ever pre-fills a form; never saved by this file. */
export type ScanFills = {
  litres?: string;
  /** YYYY-MM-DD, the slip date */
  date?: string;
  stationName?: string;
  /** Only present for finance callers whose price is not locked */
  slipTotal?: string;
  slipPricePerLitre?: string;
};

export type ScanSummaryItem = {
  key: "litres" | "date" | "station" | "total" | "pricePerLitre";
  label: string;
  status: "filled" | "check" | "missing" | "locked";
  text: string;
};

export type ScanPlan = {
  fills: ScanFills;
  summary: ScanSummaryItem[];
  notes: string[];
};

function statusOf(f: ReceiptField<unknown>): "filled" | "check" | "missing" {
  return f.confidence === "missing" || f.value == null
    ? "missing"
    : f.confidence === "high"
      ? "filled"
      : "check";
}

/**
 * Pure: turns a parse into form fills + a reviewer summary.
 * - Drivers never get prices: callers pass canSeePrice=false and total / price
 *   per litre are neither filled nor named in the summary.
 * - A locked price is never filled or offered; the summary says it was skipped.
 */
export function planScanFills(
  parsed: ParsedReceipt,
  opts: { canSeePrice: boolean; priceLocked?: boolean; currency?: string | null; hasStation?: boolean }
): ScanPlan {
  const fills: ScanFills = {};
  const summary: ScanSummaryItem[] = [];
  const notes = [...parsed.warnings];

  const lit = parsed.litres;
  if (lit.value != null) fills.litres = String(lit.value);
  summary.push({
    key: "litres",
    label: "Litres",
    status: statusOf(lit),
    text: lit.value != null ? `${lit.value} L${lit.derived ? " (worked out)" : ""}` : "not read",
  });

  const d = parsed.date;
  if (d.value != null) fills.date = d.value;
  summary.push({ key: "date", label: "Slip date", status: statusOf(d), text: d.value ?? "not read" });

  const brand = parsed.stationBrand;
  if (brand.value != null && !opts.hasStation) fills.stationName = brand.value;
  summary.push({
    key: "station",
    label: "Station",
    status: statusOf(brand),
    text: brand.value ?? "not read",
  });

  if (opts.canSeePrice) {
    const money = (n: number) => formatMoney(n, opts.currency ?? "ZAR");
    const total = parsed.totalAmount;
    const ppl = parsed.pricePerLitre;
    if (opts.priceLocked) {
      summary.push(
        { key: "total", label: "Slip total", status: "locked", text: "price is locked, not changed" },
        { key: "pricePerLitre", label: "Price per litre", status: "locked", text: "price is locked, not changed" }
      );
    } else {
      if (total.value != null) fills.slipTotal = total.value.toFixed(2);
      if (ppl.value != null) fills.slipPricePerLitre = ppl.value.toFixed(2);
      summary.push(
        {
          key: "total",
          label: "Slip total",
          status: statusOf(total),
          text: total.value != null ? `${money(total.value)}${total.derived ? " (worked out)" : ""}` : "not read",
        },
        {
          key: "pricePerLitre",
          label: "Price per litre",
          status: statusOf(ppl),
          text: ppl.value != null ? `${money(ppl.value)}/L${ppl.derived ? " (worked out)" : ""}` : "not read",
        }
      );
    }
  }
  return { fills, summary, notes };
}

const BADGE: Record<ScanSummaryItem["status"], { label: string; className: string }> = {
  filled: { label: "Read", className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  check: { label: "Check", className: "bg-amber-500/15 text-amber-700 dark:text-amber-300" },
  missing: { label: "Not read", className: "bg-destructive/10 text-destructive" },
  locked: { label: "Locked", className: "bg-muted text-muted-foreground" },
};

/**
 * "Scan receipt" for admin / office screens. OCR runs in this browser tab
 * (the OCR engine is loaded on the first click, never on page load) and only
 * calls onApply with suggestions: the form still needs an explicit save.
 */
export function ReceiptScannerButton({
  source,
  onApply,
  canSeePrice = false,
  priceLocked = false,
  currency,
  hasStation = false,
  disabled = false,
}: {
  /** A local File/Blob or a signed image URL; null disables the button */
  source: ScanSource | null;
  onApply: (fills: ScanFills) => void;
  /** Finance roles only. Drivers / non-finance never see price results. */
  canSeePrice?: boolean;
  priceLocked?: boolean;
  currency?: string | null;
  /** Do not overwrite a station the user already typed */
  hasStation?: boolean;
  disabled?: boolean;
}) {
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<ScanPlan | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const scanning = progress !== null;

  async function run() {
    if (source == null || scanning) return;
    setError(null);
    setPlan(null);
    setProgress(0);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    try {
      const parsed = await scanFuelReceipt(source, (p) => setProgress(p), { signal: ctrl.signal });
      const next = planScanFills(parsed, { canSeePrice, priceLocked, currency, hasStation });
      onApply(next.fills);
      setPlan(next);
    } catch (e) {
      if (e instanceof ReceiptScanError && e.code === "cancelled") setError("Scan cancelled.");
      else setError(e instanceof Error ? e.message : "The receipt scanner failed. Enter the values by hand.");
    } finally {
      abortRef.current = null;
      setProgress(null);
    }
  }

  return (
    <div className="space-y-2" data-testid="receipt-scanner">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          className="min-h-11 px-4 text-sm"
          disabled={disabled || scanning || source == null}
          aria-busy={scanning}
          onClick={() => void run()}
        >
          {scanning ? `Scanning… ${progress}%` : "Scan receipt"}
        </Button>
        {scanning ? (
          <Button type="button" variant="ghost" className="min-h-11 px-3" onClick={() => abortRef.current?.abort()}>
            Cancel
          </Button>
        ) : null}
        {source == null ? (
          <span className="text-xs text-muted-foreground">Choose a slip photo first.</span>
        ) : null}
      </div>

      {scanning ? (
        <div
          className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress ?? 0}
        >
          <div className="h-full bg-primary transition-[width]" style={{ width: `${progress}%` }} />
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}

      {plan ? (
        <div className="space-y-2 rounded-lg border bg-muted/40 p-3 text-sm" role="status" data-testid="scan-summary">
          <p className="font-medium">Scanned on this device. Review values before saving.</p>
          <ul className="space-y-1">
            {plan.summary.map((item) => (
              <li key={item.key} className="flex flex-wrap items-center gap-2" data-status={item.status}>
                <Badge variant="outline" className={BADGE[item.status].className}>
                  {BADGE[item.status].label}
                </Badge>
                <span className="text-muted-foreground">{item.label}:</span>
                <span>{item.text}</span>
              </li>
            ))}
          </ul>
          {plan.notes.length ? (
            <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
              {plan.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          ) : null}
          <p className="text-xs text-muted-foreground">Nothing has been saved. Fields are only pre-filled.</p>
        </div>
      ) : null}
    </div>
  );
}
