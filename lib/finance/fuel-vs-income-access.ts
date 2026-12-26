import type { AppRole } from "@/lib/constants";

/**
 * GO.md 10.9.3: Fuel vs income (fuel cost against trip income) is visible to
 * organisation_admin and the platform owner only. The roles live in this one
 * constant so adding manager is a one-line change. The chart itself is on hold
 * (GO.md 10.9.5); this is the access rule it must use.
 */
export const FUEL_VS_INCOME_ROLES: readonly AppRole[] = ["organisation_admin"];

export function canViewFuelVsIncome(
  role: AppRole | null | undefined,
  isPlatformOwner: boolean
): boolean {
  if (isPlatformOwner) return true;
  return role != null && FUEL_VS_INCOME_ROLES.includes(role);
}
