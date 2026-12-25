"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";

import { useOrg } from "@/components/layout/org-context";
import { usePreservedRangeHref } from "@/hooks/use-preserved-range-href";
import { isHiddenRoute } from "@/lib/hidden-routes";
import {
  buildPins,
  buildSections,
  isLit,
  resolveActive,
  type NavBadge,
  type NavBadgeMap,
  type NavSection,
} from "@/lib/nav-model";
import { MAIN_NAV, SECONDARY_NAV, type NavItem } from "@/lib/navigation";
import { cn } from "@/lib/utils";

/** Brand tokens for the new nav (Geist sans only, no serif). */
export const NAVY = "#0b1f3b";

/**
 * Same visibility checks the sidebar always used (hidden route, permission,
 * module). Nothing here widens what a role can see.
 */
export function useVisibleNav(pathname: string, filter = "") {
  const { can, canModule, isPlatformOwner } = useOrg();
  const query = filter.trim().toLowerCase();

  return useMemo(() => {
    const visible = (item: NavItem) =>
      !isHiddenRoute(item.href, { isPlatformOwner }) &&
      can(item.permission) &&
      canModule(item.module);
    const primary = MAIN_NAV.filter(visible);
    const settings = SECONDARY_NAV.filter(visible);
    const sections = buildSections(primary);
    const pins = buildPins(primary);
    const active = resolveActive(
      pathname,
      sections,
      pins,
      settings.map((s) => s.href)
    );
    const matches = (i: NavItem) => !query || i.title.toLowerCase().includes(query);
    return {
      sections,
      pins,
      settings,
      active,
      query,
      filteredSections: sections
        .map((s) => ({ ...s, items: s.items.filter(matches) }))
        .filter((s) => s.items.length > 0),
      filteredPins: pins.filter(matches),
      filteredSettings: settings.filter(matches),
    };
  }, [can, canModule, isPlatformOwner, pathname, query]);
}

export type ActiveInfo = ReturnType<typeof useVisibleNav>["active"];

export function isRowLit(href: string, active: ActiveInfo) {
  return isLit("row", { href }, active);
}
export function isPinLit(href: string, active: ActiveInfo) {
  return isLit("pin", { href }, active);
}
export function isSectionLit(section: NavSection, active: ActiveInfo) {
  return isLit("section", { sectionId: section.id }, active);
}

/** Screen-reader label always accompanies a visible count/dot. */
export function CountBadge({ badge, className }: { badge: NavBadge; className?: string }) {
  return (
    <>
      <span
        aria-hidden
        className={cn(
          "ml-auto grid h-5 min-w-5 place-items-center rounded-full bg-[#ffb020] px-1.5 text-[11px] font-bold text-[#0b1f3b]",
          className
        )}
      >
        {badge.count}
      </span>
      <span className="sr-only">, {badge.label}</span>
    </>
  );
}

export function AttentionDot({ badge }: { badge: NavBadge }) {
  return (
    <>
      <span
        aria-hidden
        className="absolute top-1 right-3 size-[9px] rounded-full bg-[#ffb020] ring-2 ring-[#0b1f3b]"
      />
      <span className="sr-only">, {badge.label}</span>
    </>
  );
}

/** A page row used in the white panel, the flyout and the mobile list. */
export function PageRow({
  item,
  lit,
  current,
  badge,
  onNavigate,
  className,
}: {
  item: NavItem;
  lit: boolean;
  current: boolean;
  badge?: NavBadge;
  onNavigate?: () => void;
  className?: string;
}) {
  const rangeHref = usePreservedRangeHref();
  const Icon = item.icon;
  return (
    <Link
      href={rangeHref(item.href)}
      onClick={onNavigate}
      aria-current={current ? "page" : undefined}
      data-lit={lit ? "true" : undefined}
      className={cn(
        "relative flex h-11 items-center gap-2.5 rounded-[10px] px-3 text-sm outline-none motion-safe:transition-colors motion-safe:duration-150 motion-reduce:transition-none",
        "focus-visible:ring-2 focus-visible:ring-[#006dff] focus-visible:ring-inset",
        lit
          ? "bg-[#e6f0ff] font-semibold text-[#0050c8] before:absolute before:inset-y-2 before:-left-2 before:w-[3px] before:rounded-r-[3px] before:bg-[#006dff] before:content-['']"
          : "text-[#3d4d66] hover:bg-[#f1f5f9]",
        className
      )}
    >
      <Icon className="size-[18px] shrink-0" aria-hidden />
      <span className="min-w-0 truncate">{item.title}</span>
      {badge ? <CountBadge badge={badge} /> : null}
    </Link>
  );
}

export function GroupLabel({ children, id }: { children: React.ReactNode; id?: string }) {
  return (
    <h3
      id={id}
      className="px-3 pt-3.5 pb-1 text-[11px] font-semibold tracking-[0.06em] text-[#5a6b82] uppercase"
    >
      {children}
    </h3>
  );
}

/**
 * Tracks whether a scroll container can still scroll further down, so the
 * bottom fade + hint show only while there is more to see.
 */
export function useCanScrollMore(ref: RefObject<HTMLElement | null>, deps: unknown[]) {
  const [more, setMore] = useState(false);
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 4);
  }, [ref]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    el.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(el);
    return () => {
      el.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
      ro?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measure, ...deps]);

  return more;
}

export function ScrollHint({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <div
      aria-hidden
      data-scroll-hint=""
      className="pointer-events-none absolute inset-x-0 bottom-0 flex h-[76px] items-end justify-center bg-gradient-to-b from-white/0 to-white to-60% pb-1.5"
    >
      <span className="flex items-center gap-1 text-[11px] font-semibold text-[#5a6b82]">
        <ChevronDown className="size-3.5" />
        Scroll for more pages
      </span>
    </div>
  );
}

export function badgeFor(badges: NavBadgeMap | undefined, href: string) {
  return badges?.[href];
}
