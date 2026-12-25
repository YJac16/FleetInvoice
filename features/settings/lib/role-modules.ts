/** Pure rules for per-role module narrowing (org_role_modules, N1). No I/O. */
import { APP_MODULES, type AppModule } from "@/lib/entitlements";

/** Office roles the matrix covers. Drivers, company managers and employees have their own hubs. */
export const MATRIX_ROLES = ["organisation_admin", "manager", "dispatcher", "supervisor"] as const;
export type MatrixRole = (typeof MATRIX_ROLES)[number];
export const ROLE_LABELS: Record<MatrixRole, string> = {
  organisation_admin: "Admin",
  manager: "Manager",
  dispatcher: "Dispatcher",
  supervisor: "Supervisor",
};

/**
 * Modules an admin can narrow per role. "core" (dashboard, users, Settings) is never in the
 * matrix and never narrowed, so nobody, an admin above all, can be locked out of Settings.
 */
export const MATRIX_MODULES = ["billing", "payroll", "reports", "maintenance", "gps", "attendance"] as const satisfies readonly AppModule[];
export type MatrixModule = (typeof MATRIX_MODULES)[number];
export const MODULE_ROW_LABELS: Record<MatrixModule, string> = {
  billing: "Billing and invoices",
  payroll: "Payroll",
  reports: "Reports",
  maintenance: "Maintenance",
  gps: "GPS and dispatch",
  attendance: "Attendance",
};

export type RoleModuleRow = { role: string; module_key: string; enabled: boolean };

const isMatrixRole = (r: string): r is MatrixRole => (MATRIX_ROLES as readonly string[]).includes(r);
const isMatrixModule = (m: string): m is MatrixModule => (MATRIX_MODULES as readonly string[]).includes(m);

/** Is this module on for this role? No row = on. */
export function roleModuleEnabled(rows: readonly RoleModuleRow[], role: string, module: string): boolean {
  const row = rows.find((r) => r.role === role && r.module_key === module);
  return row ? row.enabled : true;
}

/**
 * Modules switched off for a user holding `roles`. Only explicit enabled=false rows for matrix roles
 * and matrix modules count (core, unknown keys and other roles are ignored). A module counts as off
 * only when every one of the user's matrix roles switched it off, and a user with any role outside
 * the matrix is never narrowed.
 */
export function disabledModulesForRoles(rows: readonly RoleModuleRow[], roles: readonly string[]): AppModule[] {
  if (roles.length === 0 || !roles.every(isMatrixRole)) return [];
  return MATRIX_MODULES.filter((m) => roles.every((r) => rows.some((x) => x.role === r && x.module_key === m && x.enabled === false)));
}

/** Effective modules = entitled AND not switched off for the role. Can only remove, never add. */
export function narrowModules(entitled: AppModule[], disabled: readonly AppModule[]): AppModule[] {
  // Same array back when nothing is narrowed, so today's behaviour (and referential identity) is untouched.
  if (disabled.length === 0) return entitled;
  return entitled.filter((m) => !disabled.includes(m));
}

export function isKnownModule(key: string): key is AppModule {
  return (APP_MODULES as readonly string[]).includes(key) && isMatrixModule(key);
}
