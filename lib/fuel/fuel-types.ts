/**
 * Fuel types for fill-ups (00107). The DB accepts any `^[a-z0-9_]{2,40}$`
 * code, so adding a type here is a config change, not a migration. No prices
 * live here: the amount is read from the slip photo at admin review.
 */
export const FUEL_TYPES = [
  { value: "diesel_50ppm", label: "Diesel 50ppm" },
  { value: "diesel_500ppm", label: "Diesel 500ppm" },
  { value: "petrol_95", label: "Petrol 95" },
  { value: "petrol_93", label: "Petrol 93" },
] as const;

export type FuelTypeCode = (typeof FUEL_TYPES)[number]["value"];

export function fuelTypeLabel(code: string | null | undefined): string {
  if (!code) return "—";
  return FUEL_TYPES.find((t) => t.value === code)?.label ?? code;
}
