/**
 * Client-safe config (no server imports). GoOps v2 hide package (GO.md step 7). One config for:
 *   - the server page guards (lib/auth/hidden-route-guard.ts guardHiddenRoute
 *     in each hidden segment layout),
 *   - the navigation (lib/navigation.ts isNavItemVisible),
 *   - the report kinds (attendance boardings report),
 *   - the background jobs switch (HIDDEN_MODULE_JOBS_ENABLED).
 *
 * Hiding is NOT access control: services, RPCs and RLS are unchanged (the
 * only DB changes are 00109 employees and 00110 attendance_events).
 * Pass B: /employees (Admin Passengers) is NOT hidden any more; /company,
 * /employee and /passengers stay hidden (both portals locked off). No
 * entitlement key, no plan row. Rollback = empty HIDDEN_ROUTES and set
 * HIDDEN_MODULE_JOBS_ENABLED = true (no DB change); the module guards behind
 * the hidden guard are untouched, so the old behaviour comes back as is.
 */

export type HiddenRoute = {
  /** Path prefix, matched on whole segments (/routes does not hide /route-prices). */
  prefix: string;
  /** Visible to the platform owner only (hidden for everyone else). */
  platformOwnerOnly?: boolean;
};

export const HIDDEN_ROUTES: readonly HiddenRoute[] = [
  { prefix: "/areas" },
  { prefix: "/sites" },
  { prefix: "/pickup-points" },
  { prefix: "/routes" },
  { prefix: "/schedules" },
  { prefix: "/dispatch" },
  { prefix: "/geofences" },
  { prefix: "/attendance" },
  { prefix: "/payroll" },
  { prefix: "/pay-rates" },
  { prefix: "/white-label", platformOwnerOnly: true },
  // Company portal (company_manager hub) and passenger portal (employee hub).
  { prefix: "/company" },
  { prefix: "/employee" },
  { prefix: "/passengers" },
];

/** Report kinds hidden with their module (attendance = the boardings report). */
export const HIDDEN_REPORT_KINDS: readonly string[] = ["attendance"];

/**
 * Background work of hidden modules (dispatch, geofence and attendance
 * notifications; geofence events from GPS ingest). A constant, not an env var.
 */
export const HIDDEN_MODULE_JOBS_ENABLED = false;

function matches(pathname: string, prefix: string): boolean {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return path === prefix || path.startsWith(`${prefix}/`);
}

export function isHiddenRoute(
  pathname: string,
  viewer: { isPlatformOwner: boolean } = { isPlatformOwner: false }
): boolean {
  return HIDDEN_ROUTES.some(
    (r) => matches(pathname, r.prefix) && !(r.platformOwnerOnly && viewer.isPlatformOwner)
  );
}
