/**
 * Pure access rules for the Profitability module (client-safe, no I/O).
 * The server guards (lib/profitability/server.ts) and the database
 * (profitability_access) apply the same rule; this file is the single TS statement of it.
 *
 *   plan = 'scale'  AND  role is organisation_admin  OR  platform_owner
 *
 * Fails closed: anything not explicitly allowed is denied. Drivers, managers,
 * dispatchers, supervisors, portal roles and non-Scale organisations never pass.
 */
import type { AppRole } from "@/lib/constants";

export const PROFITABILITY_PLAN_CODE = "scale";
export const PROFITABILITY_ROLES: readonly AppRole[] = ["organisation_admin", "platform_owner"];

export type ProfitabilityAccessInput = {
  isPlatformOwner: boolean | null | undefined;
  role: AppRole | string | null | undefined;
  planCode: string | null | undefined;
};

export function canViewProfitability(input: ProfitabilityAccessInput): boolean {
  if (input.planCode !== PROFITABILITY_PLAN_CODE) return false;
  if (input.isPlatformOwner === true) return true;
  return input.role === "organisation_admin";
}

/** Platform Control Centre: strictly the platform owner. */
export function canAccessPlatform(input: { isPlatformOwner: boolean | null | undefined }): boolean {
  return input.isPlatformOwner === true;
}
