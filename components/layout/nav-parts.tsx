"use client";

import Link from "next/link";
import { useMemo } from "react";

import { useOrg } from "@/components/layout/org-context";
import { usePreservedRangeHref } from "@/hooks/use-preserved-range-href";
import { isHiddenRoute } from "@/lib/hidden-routes";
import {
  buildSections,
  resolveActive,
  type NavBadge,
  type NavBadgeMap,
  type NavSection,
} from "@/lib/nav-model";
import {
  MAIN_NAV,
  PLATFORM_NAV_ITEM,
  PROFITABILITY_NAV_ITEM,
  SECONDARY_NAV,
  type NavItem,
} from "@/lib/navigation";
import { cn } from "@/lib/utils";

/** Nav colours come from the --rail-* tokens in globals.css (light rail, navy in dark mode). */

/**
 * Same visibility checks the sidebar always used (hidden route, permission,
 * module). Nothing here widens what a role can see.
 */
export function useVisibleNav(pathname: string) {
  const { can, canModule, isPlatformOwner, extraNav } = useOrg();

  return useMemo(() => {
    const visible = (item: NavItem) =>
      !isHiddenRoute(item.href, { isPlatformOwner }) &&
      can(item.permission) &&
      canModule(item.module);
    const gated = [
      ...(extraNav?.profitability ? [PROFITABILITY_NAV_ITEM] : []),
      ...(extraNav?.platform ? [PLATFORM_NAV_ITEM] : []),
    ];
    const sections = buildSections([...MAIN_NAV.filter(visible), ...gated]);
    const settings = SECONDARY_NAV.filter(visible);
    const active = resolveActive(pathname, sections, settings.map((s) => s.href));
    return { sections, settings, active };
  }, [can, canModule, isPlatformOwner, extraNav, pathname]);
}

export type ActiveInfo = ReturnType<typeof useVisibleNav>["active"];

/** Count badge for a row. The visible number is hidden from screen readers; the label is read instead. */
export function CountBadge({ badge }: { badge: NavBadge }) {
  return (
    <>
      <span
        aria-hidden
        className="ml-auto grid h-5 min-w-5 place-items-center rounded-full bg-[#ffb020] px-1.5 text-[11px] font-bold text-[#0b1f3b]"
      >
        {badge.count}
      </span>
      <span className="sr-only">, {badge.label}</span>
    </>
  );
}

export function AttentionDot({ label }: { label: string }) {
  return (
    <>
      <span
        aria-hidden
        className="absolute top-1.5 right-1.5 size-2 rounded-full bg-[var(--rail-dot)] ring-2 ring-[var(--rail-bg)]"
      />
      <span className="sr-only">, {label}</span>
    </>
  );
}

const ROW_BASE =
  "relative flex h-10 items-center gap-3 rounded-lg px-3 text-sm outline-none motion-safe:transition-colors motion-safe:duration-150 motion-reduce:transition-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--rail-focus)]";

/** Soft tint + 3px accent bar, never a solid fill. */
export function rowClass(active: boolean) {
  return cn(
    ROW_BASE,
    active
      ? "bg-[var(--rail-active-bg)] font-medium text-[var(--rail-active-fg)] before:absolute before:inset-y-2 before:-left-2 before:w-[3px] before:rounded-r-[3px] before:bg-[var(--rail-accent)] before:content-['']"
      : "text-[var(--rail-fg)] hover:bg-[var(--rail-hover)]"
  );
}

export function NavRow({
  item,
  active,
  badge,
  onNavigate,
}: {
  item: NavItem;
  active: boolean;
  badge?: NavBadge;
  onNavigate?: () => void;
}) {
  const rangeHref = usePreservedRangeHref();
  const Icon = item.icon;
  return (
    <Link
      href={rangeHref(item.href)}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={rowClass(active)}
    >
      <Icon className="size-[18px] shrink-0" aria-hidden />
      <span className="min-w-0 truncate">{item.title}</span>
      {badge ? <CountBadge badge={badge} /> : null}
    </Link>
  );
}

/** Icon + name rows grouped under small muted section labels. */
export function NavGroups({
  sections,
  active,
  badges,
  onNavigate,
  idPrefix,
}: {
  sections: readonly NavSection[];
  active: ActiveInfo;
  badges?: NavBadgeMap;
  onNavigate?: () => void;
  idPrefix: string;
}) {
  return (
    <>
      {sections.map((section) => (
        <div
          key={section.id}
          role="group"
          aria-labelledby={`${idPrefix}-${section.id}`}
          className="pb-2"
        >
          <h3
            id={`${idPrefix}-${section.id}`}
            className="px-3 pt-3 pb-1 font-sans text-[11px] font-medium tracking-wide text-[var(--rail-muted)] uppercase"
          >
            {section.label}
          </h3>
          {section.items.map((item) => (
            <NavRow
              key={item.href}
              item={item}
              active={active.href === item.href}
              badge={badges?.[item.href]}
              onNavigate={onNavigate}
            />
          ))}
        </div>
      ))}
    </>
  );
}
