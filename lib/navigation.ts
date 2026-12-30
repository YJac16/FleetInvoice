import {
  Building2,
  Bus,
  Calendar,
  Car,
  CarFront,
  CircleUser,
  CreditCard,
  FileText,
  Fuel,
  Tags,
  LayoutDashboard,
  MapPin,
  MapPinned,
  Route as RouteIcon,
  Settings,
  Users,
  UsersRound,
  Warehouse,
  TriangleAlert,
  Wrench,
  BarChart3,
  Building,
  Radar,
  ShieldCheck,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";

import type { AppRole } from "@/lib/constants";
import type { AppModule } from "@/lib/entitlements";
import { hasModule, moduleForPermission } from "@/lib/entitlements";
import { hasPermission, type Permission } from "@/lib/permissions";
import { isHiddenRoute } from "@/lib/hidden-routes";

export type NavGroupId =
  | "overview"
  | "people"
  | "fleet"
  | "places"
  | "planning"
  | "ops"
  | "finance"
  | "system";

export type NavItem = {
  title: string;
  href: string;
  icon: LucideIcon;
  permission: Permission;
  module: AppModule;
  group: NavGroupId;
};

export type NavGroup = {
  id: NavGroupId;
  label: string;
};

export const NAV_GROUPS: NavGroup[] = [
  { id: "overview", label: "Overview" },
  { id: "people", label: "People" },
  { id: "fleet", label: "Fleet" },
  { id: "places", label: "Places" },
  { id: "planning", label: "Planning" },
  { id: "ops", label: "Ops" },
  { id: "finance", label: "Finance" },
  { id: "system", label: "System" },
];

function item(
  title: string,
  href: string,
  icon: LucideIcon,
  permission: Permission,
  group: NavGroupId,
  module?: AppModule
): NavItem {
  return {
    title,
    href,
    icon,
    permission,
    group,
    module: module ?? moduleForPermission(permission),
  };
}

export const MAIN_NAV: NavItem[] = [
  item("Dashboard", "/dashboard", LayoutDashboard, "dashboard:view", "overview"),
  item("Users", "/users", Users, "users:view", "people"),
  item("Drivers", "/drivers", CircleUser, "drivers:view", "people"),
  item("Passengers", "/employees", UsersRound, "employees:view", "people"),
  item("Vehicles", "/vehicles", Car, "vehicles:view", "fleet"),
  item("Compliance", "/compliance", ShieldCheck, "drivers:view", "fleet"),
  item("Fuel", "/fuel", Fuel, "fuel:view", "fleet"),
  item("Maintenance", "/maintenance", Wrench, "maintenance:view", "fleet", "maintenance"),
  item("Incidents", "/incidents", TriangleAlert, "incidents:view", "fleet", "core"),
  item("Companies", "/companies", Building2, "companies:view", "places"),
  item("Areas", "/areas", MapPin, "areas:view", "places"),
  item("Sites", "/sites", Warehouse, "sites:view", "places"),
  item("Pickup Points", "/pickup-points", MapPinned, "pickup_points:view", "places"),
  item("Routes", "/routes", RouteIcon, "routes:view", "planning"),
  item("Schedules", "/schedules", Calendar, "schedules:view", "planning"),
  item("Trips", "/trips", Bus, "trips:view", "planning"),
  item(
    "Staff transport",
    "/staff-transport",
    Bus,
    "trips:view",
    "ops"
  ),
  item("Dispatch", "/dispatch", Radar, "dispatch:view", "ops", "gps"),
  item("Geofences", "/geofences", MapPin, "geofences:view", "ops", "gps"),
  item("Attendance", "/attendance", UsersRound, "attendance:view", "ops", "attendance"),
  item("Invoices", "/invoices", FileText, "invoices:view", "finance", "billing"),
  item("Rate cards", "/rate-cards", FileText, "rate_cards:view", "finance", "billing"),
  item("Route prices", "/route-prices", Tags, "rate_cards:view", "finance", "billing"),
  item("Pay rates", "/pay-rates", FileText, "payroll:view", "finance", "payroll"),
  item("Payroll", "/payroll", FileText, "payroll:view", "finance", "payroll"),
  item("Reports", "/reports", BarChart3, "reports:view", "finance", "reports"),
  item("Organisations", "/organisations", Building, "organisations:view", "system"),
  item("Membership", "/subscriptions", CreditCard, "subscriptions:view", "system", "core"),
  item("White-label", "/white-label", Building, "organisations:manage", "system", "core"),
];

/**
 * Single visibility rule for nav items: the item's route is not hidden
 * (lib/hidden-routes.ts, GoOps v2 hide package), the role must hold the item's
 * permission AND the org must be entitled to its module. Platform owners pass
 * the module check (same as OrgContext.canModule).
 */
export function isNavItemVisible(
  item: Pick<NavItem, "permission" | "module"> & { href?: string },
  ctx: {
    role: AppRole | null | undefined;
    isPlatformOwner: boolean;
    entitledModules: readonly AppModule[] | "all";
  }
): boolean {
  if (item.href && isHiddenRoute(item.href, { isPlatformOwner: ctx.isPlatformOwner })) return false;
  if (!hasPermission(ctx.role, item.permission, ctx.isPlatformOwner)) return false;
  return ctx.isPlatformOwner || hasModule(ctx.entitledModules, item.module);
}

/**
 * Gated links, NOT part of MAIN_NAV: they are drawn only when the server says the viewer may
 * open them (see lib/extra-nav.ts). Profitability: Scale plan + organisation admin / platform
 * owner. The Developer Hub (/platform) is deliberately absent from the client app. permission/module are placeholders for the NavItem shape.
 */
export const PROFITABILITY_NAV_ITEM: NavItem = item(
  "Profitability",
  "/profitability",
  TrendingUp,
  "dashboard:view",
  "finance",
  "core"
);
/** Admin-only, server-gated like Profitability (lib/extra-nav.ts). */
export const RENTAL_NAV_ITEM: NavItem = item("Rental fleet", "/rental-fleet", CarFront, "dashboard:view", "finance", "core");
export const SECONDARY_NAV: NavItem[] = [
  item("Settings", "/settings", Settings, "settings:view", "system"),
];
