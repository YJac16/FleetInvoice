/**
 * Display model for the admin navigation (icon rail + flyout, mobile drawer).
 *
 * Presentation only. Visibility is decided by the caller with the same checks
 * the sidebar always used (hidden routes, permission, module entitlement) and
 * MAIN_NAV / NAV_GROUPS / isNavItemVisible are untouched. This file only
 * regroups already-visible items for display (Planning + Ops + Places are
 * shown together as "Operations") and works out which single control is lit.
 */
import type { LucideIcon } from "lucide-react";
import {
  CreditCard,
  LayoutDashboard,
  Car,
  Landmark,
  Workflow,
  UsersRound,
} from "lucide-react";

import type { NavGroupId, NavItem } from "@/lib/navigation";

export type NavSectionId =
  | "overview"
  | "people"
  | "fleet"
  | "operations"
  | "finance"
  | "system";

export type NavSectionDef = {
  id: NavSectionId;
  label: string;
  icon: LucideIcon;
  /** MAIN_NAV groups folded into this section, in display order. */
  groups: NavGroupId[];
};

export const NAV_SECTIONS: readonly NavSectionDef[] = [
  { id: "overview", label: "Overview", icon: LayoutDashboard, groups: ["overview"] },
  { id: "people", label: "People", icon: UsersRound, groups: ["people"] },
  { id: "fleet", label: "Fleet", icon: Car, groups: ["fleet"] },
  {
    id: "operations",
    label: "Operations",
    icon: Workflow,
    groups: ["planning", "ops", "places"],
  },
  { id: "finance", label: "Finance", icon: Landmark, groups: ["finance"] },
  { id: "system", label: "System", icon: CreditCard, groups: ["system"] },
];

/** Pinned favourites (fixed for now; per-user pinning is a later step). */
export const PINNED_HREFS: readonly string[] = ["/dashboard", "/trips", "/fuel", "/invoices"];

export type NavSection = NavSectionDef & { items: NavItem[] };

export type NavBadge = { count: number; label: string };
/** Keyed by href. Only fill from counts the app already loads; never hardcode. */
export type NavBadgeMap = Partial<Record<string, NavBadge>>;

/** Sections with at least one visible item, in display order. Empty sections are dropped. */
export function buildSections(visible: readonly NavItem[]): NavSection[] {
  return NAV_SECTIONS.map((section) => ({
    ...section,
    items: section.groups.flatMap((g) => visible.filter((i) => i.group === g)),
  })).filter((s) => s.items.length > 0);
}

/** Pinned items the user can see, in pin order. Unseen pins are not rendered. */
export function buildPins(visible: readonly NavItem[]): NavItem[] {
  return PINNED_HREFS.flatMap((href) => visible.filter((i) => i.href === href));
}

/** Child routes (/trips/123) count as the page. Longest matching href wins. */
export function findActiveHref(
  pathname: string,
  hrefs: readonly string[]
): string | null {
  let best: string | null = null;
  for (const href of hrefs) {
    if (pathname === href || pathname.startsWith(`${href}/`)) {
      if (!best || href.length > best.length) best = href;
    }
  }
  return best;
}

export type HighlightKind = "pin" | "section" | "row";

/**
 * ONE highlight per view. If the current page is pinned only its pin is lit
 * (its section button, Pinned-group row, group row and flyout row stay plain).
 * Otherwise its row and its section button are lit. Every link to the current
 * page still gets aria-current="page" (that is separate from this).
 */
export function isLit(
  kind: HighlightKind,
  target: { href?: string; sectionId?: NavSectionId },
  active: { href: string | null; sectionId: NavSectionId | null; pinned: boolean }
): boolean {
  if (!active.href) return false;
  if (active.pinned) return kind === "pin" && target.href === active.href;
  if (kind === "row") return target.href === active.href;
  if (kind === "section") return target.sectionId === active.sectionId;
  return false;
}

export function resolveActive(
  pathname: string,
  sections: readonly NavSection[],
  pins: readonly NavItem[],
  extraHrefs: readonly string[] = []
) {
  const all = sections.flatMap((s) => s.items.map((i) => i.href));
  const href = findActiveHref(pathname, [...all, ...extraHrefs]);
  const section = sections.find((s) => s.items.some((i) => i.href === href));
  return {
    href,
    sectionId: section?.id ?? null,
    pinned: Boolean(href && pins.some((p) => p.href === href)),
  };
}
