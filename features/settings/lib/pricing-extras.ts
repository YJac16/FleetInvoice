/** Read-only wording for the pricing extras (S13). No I/O, and nothing here writes a price. */

export const FUEL_BASIS_LABELS: Record<string, { label: string; detail: string }> = {
  slip: { label: "Slip price", detail: "The price on the fuel slip is the record. This is how it works today." },
  official_rate: { label: "Official rate", detail: "Would use the official fuel rate instead of the slip." },
  pump_slip: { label: "Pump price", detail: "Would use the pump price shown on the slip." },
};

/** Unknown values fall back to the safe, current behaviour in the wording (slip). */
export function fuelBasisInfo(basis: string | null | undefined) {
  return FUEL_BASIS_LABELS[basis ?? "slip"] ?? FUEL_BASIS_LABELS.slip;
}

/** Admin only (and the platform owner, who is the only one who can unlock it). Never drivers or other office roles. */
export function canSeePricingExtras(role: string | null | undefined, isPlatformOwner: boolean): boolean {
  return isPlatformOwner || role === "organisation_admin";
}
