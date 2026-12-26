/**
 * Dashboard card catalogue. Ids and roles mirror dashboard_cards_for_role()
 * in supabase/migrations/00119_role_dashboard_prefs.sql (the RPCs enforce it).
 * Header, date range, quick links, "All modules" and the driver trip timeline
 * are fixed and are not cards.
 */
export type DashboardRole =
  | "platform_owner"
  | "organisation_admin"
  | "manager"
  | "dispatcher"
  | "supervisor"
  | "driver";

export type CardId =
  | "unpaid_invoices"
  | "vehicle_papers"
  | "driver_trips"
  | "invoice_totals"
  | "workshop_costs"
  | "maintenance_due"
  | "ops_counts"
  | "trips_by_status"
  | "org_counts"
  | "compliance_expiries"
  | "fuel_litres"
  | "fuel_cost"
  | "driver_docs_attention"
  | "driver_week_summary";

export type CardDef = {
  id: CardId;
  title: string;
  audience: "office" | "driver";
  /** Shows rand amounts: never offered to dispatcher, supervisor or driver. */
  money: boolean;
  roles: readonly DashboardRole[];
  /** On in the app default (= today's dashboard). */
  defaultOn: boolean;
};

const ADMIN_MGR_OWNER = ["organisation_admin", "manager", "platform_owner"] as const;
const OFFICE_ALL = ["organisation_admin", "manager", "dispatcher", "supervisor", "platform_owner"] as const;

/** Catalogue order = today's dashboard order, then the new optional cards. */
export const CARD_CATALOGUE: readonly CardDef[] = [
  { id: "unpaid_invoices", title: "Unpaid invoices", audience: "office", money: true, roles: ADMIN_MGR_OWNER, defaultOn: true },
  { id: "vehicle_papers", title: "Vehicle papers", audience: "office", money: false, roles: OFFICE_ALL, defaultOn: true },
  { id: "driver_trips", title: "Trips per driver, this week", audience: "office", money: false, roles: OFFICE_ALL, defaultOn: true },
  { id: "invoice_totals", title: "Invoice totals by status", audience: "office", money: true, roles: ADMIN_MGR_OWNER, defaultOn: true },
  { id: "workshop_costs", title: "Workshop costs, last 6 months", audience: "office", money: true, roles: ["organisation_admin", "platform_owner"], defaultOn: true },
  { id: "maintenance_due", title: "Maintenance due", audience: "office", money: false, roles: ADMIN_MGR_OWNER, defaultOn: true },
  { id: "ops_counts", title: "Operations", audience: "office", money: false, roles: OFFICE_ALL, defaultOn: true },
  { id: "trips_by_status", title: "Trips by status", audience: "office", money: false, roles: OFFICE_ALL, defaultOn: true },
  { id: "org_counts", title: "Organisation", audience: "office", money: false, roles: OFFICE_ALL, defaultOn: true },
  { id: "compliance_expiries", title: "Compliance expiries", audience: "office", money: false, roles: OFFICE_ALL, defaultOn: false },
  { id: "fuel_litres", title: "Fuel fill-ups (litres)", audience: "office", money: false, roles: OFFICE_ALL, defaultOn: false },
  { id: "fuel_cost", title: "Fuel cost", audience: "office", money: true, roles: ADMIN_MGR_OWNER, defaultOn: false },
  { id: "driver_docs_attention", title: "My documents", audience: "driver", money: false, roles: ["driver"], defaultOn: true },
  { id: "driver_week_summary", title: "My trips this week", audience: "driver", money: false, roles: ["driver"], defaultOn: false },
];

const BY_ID = new Map<string, CardDef>(CARD_CATALOGUE.map((c) => [c.id, c]));

export function dashboardRole(isPlatformOwner: boolean, activeRole: string | null | undefined): DashboardRole | null {
  if (isPlatformOwner) return "platform_owner";
  switch (activeRole) {
    case "organisation_admin":
    case "manager":
    case "dispatcher":
    case "supervisor":
    case "driver":
      return activeRole;
    default:
      return null;
  }
}

export function cardDef(id: string): CardDef | undefined {
  return BY_ID.get(id);
}

/** Every card this role may use, in catalogue order. Drivers get only driver cards, never money. */
export function cardsForRole(role: DashboardRole | null): CardDef[] {
  if (!role) return [];
  return CARD_CATALOGUE.filter((c) => c.roles.includes(role) && (role === "driver" ? !c.money : true));
}

/** The app default: today's layout (cards that are on by default, in order). */
export function appDefaultOrder(role: DashboardRole | null): CardId[] {
  return cardsForRole(role).filter((c) => c.defaultOn).map((c) => c.id);
}

/**
 * Keeps only ids the role may use (unknown, duplicate and money-for-driver ids
 * are dropped), preserving the given order.
 */
export function filterForRole(role: DashboardRole | null, ids: readonly string[] | null | undefined): CardId[] {
  const allowed = new Set<string>(cardsForRole(role).map((c) => c.id));
  const seen = new Set<string>();
  const out: CardId[] = [];
  for (const id of ids ?? []) {
    if (!allowed.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id as CardId);
  }
  return out;
}

export type DashboardLayout = {
  /** null = app default (today's layout, rendered as before). */
  order: CardId[] | null;
  source: "user" | "role_default" | "app_default";
};

export const APP_DEFAULT_LAYOUT: DashboardLayout = { order: null, source: "app_default" };

/** Normalises the RPC row; anything unexpected falls back to today's layout. */
export function parseLayoutRow(role: DashboardRole | null, row: unknown): DashboardLayout {
  const r = (Array.isArray(row) ? row[0] : row) as { card_order?: unknown; source?: unknown } | null | undefined;
  if (!r || (r.source !== "user" && r.source !== "role_default")) return APP_DEFAULT_LAYOUT;
  if (!Array.isArray(r.card_order)) return APP_DEFAULT_LAYOUT;
  return { order: filterForRole(role, r.card_order as string[]), source: r.source };
}

/** Cards to render now, in order. null layout order = app default. */
export function cardsToRender(role: DashboardRole | null, layout: DashboardLayout): CardId[] {
  return layout.order === null ? appDefaultOrder(role) : filterForRole(role, layout.order);
}

/** Splits a role's cards into Shown (in order) and Hidden (catalogue order). */
export function splitShownHidden(role: DashboardRole | null, shownIds: readonly string[]) {
  const shown = filterForRole(role, shownIds);
  const hidden = cardsForRole(role).map((c) => c.id).filter((id) => !shown.includes(id));
  return { shown, hidden };
}

export function moveCard<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
  const j = index + delta;
  if (index < 0 || index >= list.length || j < 0 || j >= list.length) return [...list];
  const next = [...list];
  [next[index], next[j]] = [next[j], next[index]];
  return next;
}

export const ROLE_LABELS: Record<Exclude<DashboardRole, "platform_owner">, string> = {
  organisation_admin: "Organisation admin",
  manager: "Manager",
  dispatcher: "Dispatcher",
  supervisor: "Supervisor",
  driver: "Driver",
};
