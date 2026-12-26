import type { AppRole } from "@/lib/constants";

export type Permission =
  | "dashboard:view"
  | "organisations:view"
  | "organisations:manage"
  | "users:view"
  | "users:manage"
  | "drivers:view"
  | "drivers:manage"
  | "employees:view"
  | "employees:manage"
  | "vehicles:view"
  | "vehicles:manage"
  | "companies:view"
  | "companies:manage"
  | "areas:view"
  | "areas:manage"
  | "sites:view"
  | "sites:manage"
  | "pickup_points:view"
  | "pickup_points:manage"
  | "routes:view"
  | "routes:manage"
  | "schedules:view"
  | "schedules:manage"
  | "trips:view"
  | "trips:manage"
  | "trips:admin_edit"
  | "trips:self"
  | "reports:view"
  | "settings:view"
  | "settings:manage"
  | "profile:view"
  | "attendance:view"
  | "attendance:manage"
  | "attendance:self"
  | "audit:view"
  | "fuel:view"
  | "fuel:manage"
  | "fuel:self"
  | "invoices:view"
  | "invoices:manage"
  | "rate_cards:view"
  | "rate_cards:manage"
  | "payroll:view"
  | "payroll:manage"
  | "gps:publish"
  | "gps:view"
  | "dispatch:view"
  | "geofences:view"
  | "geofences:manage"
  | "subscriptions:view"
  | "subscriptions:manage"
  | "maintenance:view"
  | "maintenance:manage"
  | "incidents:view"
  | "incidents:create"
  | "incidents:manage"
  | "incidents:followup"
  | "incidents:injuries_view";

const VIEW_OPS: Permission[] = [
  "dashboard:view",
  "drivers:view",
  "vehicles:view",
  "companies:view",
  "areas:view",
  "sites:view",
  "pickup_points:view",
  "routes:view",
  "schedules:view",
  "trips:view",
  "reports:view",
  "settings:view",
  "profile:view",
  "fuel:view",
  "gps:view",
  "dispatch:view",
  "geofences:view",
];

const MANAGE_OPS: Permission[] = [
  "drivers:manage",
  "vehicles:manage",
  "companies:manage",
  "areas:manage",
  "sites:manage",
  "pickup_points:manage",
  "routes:manage",
  "schedules:manage",
  "trips:manage",
  "fuel:manage",
  "invoices:manage",
  "rate_cards:manage",
  "payroll:manage",
  "geofences:manage",
];

/**
 * Finance views (invoices, rate cards + route prices, pay rates + payroll).
 * Not in VIEW_OPS: platform_owner, organisation_admin and manager get all of
 * it. Dispatcher and supervisor get none. company_manager has its own
 * invoices:view. Route prices share rate_cards:view and pay rates share
 * payroll:view. DB side: 00081 (invoices, invoice_lines, route_prices).
 */
const FINANCE_VIEW: Permission[] = ["invoices:view", "rate_cards:view", "payroll:view"];

/** Manage counterparts; dispatcher gets MANAGE_OPS without these. */
const FINANCE_MANAGE: Permission[] = [
  "invoices:manage",
  "rate_cards:manage",
  "payroll:manage",
];

/**
 * Fleet maintenance (workshop bills). Deliberately NOT in VIEW_OPS/MANAGE_OPS:
 * only platform_owner, organisation_admin and manager get it. Dispatcher,
 * supervisor, company_manager, driver and employee get neither. Must stay in
 * step with public.maintenance_assert_writer (00074) and the 00073 RLS.
 */
/**
 * Passengers (employees): platform_owner, organisation_admin and manager only,
 * on every plan. Dispatcher and supervisor have neither permission; the
 * attendance/trip screens they still run read passenger names through
 * public.staff_passenger_directory (00115), never the table.
 */
const PASSENGERS_ADMIN: Permission[] = ["employees:view", "employees:manage"];

const MAINTENANCE_PERMS: Permission[] = ["maintenance:view", "maintenance:manage"];

/**
 * Accidents and incidents (00120 RLS). Admin and owner: everything, including
 * POPIA s26 injury notes. Manager: no injury notes. Dispatcher: log and edit
 * only. Supervisor: read only. Driver: own reports (the DB enforces "own").
 * "incidents:followup" (claims, excess, quotes, downtime) is gated by the
 * "maintenance" module (Growth and Scale); the rest are core.
 */
const INCIDENTS_FULL: Permission[] = [
  "incidents:view",
  "incidents:create",
  "incidents:manage",
  "incidents:followup",
  "incidents:injuries_view",
];

const ROLE_PERMISSIONS: Record<AppRole, Permission[]> = {
  platform_owner: [
    ...VIEW_OPS,
    ...PASSENGERS_ADMIN,
    ...FINANCE_VIEW,
    ...MANAGE_OPS,
    ...MAINTENANCE_PERMS,
    ...INCIDENTS_FULL,
    "trips:admin_edit",
    "organisations:view",
    "organisations:manage",
    "subscriptions:view",
    "subscriptions:manage",
    "users:view",
    "users:manage",
    "settings:manage",
    "attendance:view",
    "attendance:manage",
    "audit:view",
  ],
  organisation_admin: [
    ...VIEW_OPS,
    ...PASSENGERS_ADMIN,
    ...FINANCE_VIEW,
    ...MANAGE_OPS,
    ...MAINTENANCE_PERMS,
    ...INCIDENTS_FULL,
    "trips:admin_edit",
    "users:view",
    "users:manage",
    "settings:manage",
    "attendance:view",
    "attendance:manage",
    "audit:view",
    "subscriptions:view",
  ],
  manager: [
    ...VIEW_OPS,
    ...PASSENGERS_ADMIN,
    ...FINANCE_VIEW,
    ...MANAGE_OPS,
    ...MAINTENANCE_PERMS,
    "incidents:view",
    "incidents:create",
    "incidents:manage",
    "incidents:followup",
    "trips:admin_edit",
    "users:view",
    "attendance:view",
    "attendance:manage",
    "audit:view",
  ],
  dispatcher: [
    ...VIEW_OPS,
    ...MANAGE_OPS.filter((p) => !FINANCE_MANAGE.includes(p)),
    "incidents:view",
    "incidents:create",
    "incidents:manage",
    "attendance:view",
    "attendance:manage",
  ],
  supervisor: [
    ...VIEW_OPS,
    "drivers:manage",
    "vehicles:manage",
    "sites:manage",
    "pickup_points:manage",
    "fuel:manage",
    "attendance:view",
    "attendance:manage",
    "gps:view",
    "dispatch:view",
    "incidents:view",
  ],
  company_manager: [
    "dashboard:view",
    "profile:view",
    "companies:view",
    "employees:view",
    "sites:view",
    "routes:view",
    "schedules:view",
    "trips:view",
    "reports:view",
    "attendance:view",
    "invoices:view",
  ],
  driver: [
    "dashboard:view",
    "profile:view",
    "trips:self",
    "fuel:self",
    "attendance:manage",
    "gps:publish",
    "incidents:view",
    "incidents:create",
  ],
  employee: [
    "dashboard:view",
    "profile:view",
    "trips:self",
    "attendance:self",
  ],
};

export function permissionsForRole(
  role: AppRole | null | undefined
): Permission[] {
  if (!role) return ["profile:view"];
  return ROLE_PERMISSIONS[role];
}

export function hasPermission(
  role: AppRole | null | undefined,
  permission: Permission,
  isPlatformOwner = false
): boolean {
  if (isPlatformOwner) {
    return ROLE_PERMISSIONS.platform_owner.includes(permission);
  }
  return permissionsForRole(role).includes(permission);
}

export function hasAnyPermission(
  role: AppRole | null | undefined,
  permissions: Permission[],
  isPlatformOwner = false
): boolean {
  return permissions.some((p) =>
    hasPermission(role, p, isPlatformOwner)
  );
}
