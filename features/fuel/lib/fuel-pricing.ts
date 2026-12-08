import type { FuelFillup } from "@/types";

/** SAST calendar date (YYYY-MM-DD) of an instant: the fill-up "slip date". */
export function slipDate(instant: string | Date): string {
  const d = typeof instant === "string" ? new Date(instant) : instant;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Johannesburg",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

/**
 * A fill counts towards money totals only when it carries an amount (slip
 * amount entered at review, 00107, or a pre-release 'legacy' amount).
 * needs_price rows have null money and are never totalled as R0.
 */
export function isPricedFill(f: Pick<FuelFillup, "price_status" | "total_amount">): boolean {
  return f.total_amount != null && f.price_status !== "needs_price";
}

export function needsPrice(f: Pick<FuelFillup, "price_status">): boolean {
  return f.price_status === "needs_price";
}
