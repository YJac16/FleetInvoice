import type { AppRole } from "@/lib/constants";
import { hasPermission } from "@/lib/permissions";

export type IncidentAccess = {
  view: boolean;
  create: boolean;
  manage: boolean;
  /** Claims, excess, quotes, workshop link, downtime: permission AND the "maintenance" module. */
  followup: boolean;
  /** POPIA s26 injury notes: organisation_admin and platform_owner only. */
  injuries: boolean;
};

/**
 * What this viewer may load. The service layer queries incident_financials /
 * incident_quotes only when `followup` is true and incident_injuries only when
 * `injuries` is true (RLS enforces the same on the database).
 */
export function incidentAccess(
  role: AppRole | string | null | undefined,
  isPlatformOwner: boolean,
  moduleOn: (module: "maintenance") => boolean
): IncidentAccess {
  const r = (role ?? null) as AppRole | null;
  const has = (p: Parameters<typeof hasPermission>[1]) => hasPermission(r, p, isPlatformOwner);
  return {
    view: has("incidents:view"),
    create: has("incidents:create"),
    manage: has("incidents:manage"),
    followup: has("incidents:followup") && (isPlatformOwner || moduleOn("maintenance")),
    injuries: has("incidents:injuries_view"),
  };
}

export const NO_INCIDENT_ACCESS: IncidentAccess = { view: false, create: false, manage: false, followup: false, injuries: false };
