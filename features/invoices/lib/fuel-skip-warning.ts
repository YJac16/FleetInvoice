/**
 * GO.md 10.9.1: the period invoice SKIPS fuel fill-ups with no slip amount
 * (00108; no R0 line) and is still created. Before generating, the screen
 * warns with the count from count_unpriced_fuel_fillups (00107) and links to
 * the fuel checklist; the admin confirms or cancels.
 */

/** Fuel page: the Needs-price fill-ups (checklist screen is phase B). */
export const FUEL_CHECKLIST_HREF = "/fuel";

export function fuelSkipWarningMessage(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  const noun = count === 1 ? "fill-up" : "fill-ups";
  const verb = count === 1 ? "has" : "have";
  return `${count} ${noun} this period ${verb} no slip amount and won't be on this invoice`;
}
