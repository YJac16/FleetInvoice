"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from "react";
import { PanelLeftClose, PanelLeftOpen, type LucideIcon } from "lucide-react";

import { GoOpsLogo } from "@/components/brand/goops-logo";
import { GoOpsSymbol } from "@/components/brand/goops-symbol";
import { MobileNavContent } from "@/components/layout/mobile-nav";
import {
  AttentionDot,
  GroupLabel,
  NAVY,
  PageRow,
  ScrollHint,
  badgeFor,
  isPinLit,
  isRowLit,
  isSectionLit,
  useCanScrollMore,
  useVisibleNav,
  type ActiveInfo,
} from "@/components/layout/nav-parts";
import { Input } from "@/components/ui/input";
import { usePreservedRangeHref } from "@/hooks/use-preserved-range-href";
import type { NavBadge, NavBadgeMap } from "@/lib/nav-model";
import type { NavItem } from "@/lib/navigation";
import { cn } from "@/lib/utils";

/** Desktop rail collapse preference. Not used by the phone sheet menu. */
export const SIDEBAR_COLLAPSED_STORAGE_KEY = "goops.sidebar.collapsed.v1";

type AppSidebarProps = {
  onNavigate?: () => void;
  /** Desktop rail only: enables the collapse control and persists the state. */
  rail?: boolean;
  /**
   * Attention counts keyed by href. Fill only from counts the app already
   * loads for the viewer's role; empty means no badges are drawn.
   */
  badges?: NavBadgeMap;
};

function useRailCollapsed(enabled: boolean) {
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    try {
      setCollapsed(window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === "1");
    } catch {
      /* storage unavailable: stay expanded */
    }
  }, [enabled]);

  const toggle = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  // Ctrl/Cmd+B toggles; ignored while typing in a field.
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      if (e.key.toLowerCase() !== "b") return;
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT" ||
          t.isContentEditable)
      )
        return;
      e.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled]);

  return enabled ? ([collapsed, toggle] as const) : ([false, toggle] as const);
}

/**
 * Flyouts and tooltips are position:fixed but live inside the rail's scrolling
 * <nav> (overflow-y-auto + overflow-x-hidden), which clips them so they never
 * paint. Showing them as manual popovers puts them in the browser top layer,
 * outside that clipping, while they stay in place in the DOM (focus order,
 * Esc handling and outside-click behaviour unchanged).
 */
function useTopLayer<T extends HTMLElement>(active: boolean) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current as (T & { showPopover?: () => void; hidePopover?: () => void }) | null;
    if (!active || !el || typeof el.showPopover !== "function") return;
    try {
      el.showPopover();
    } catch {
      /* already open */
    }
    return () => {
      try {
        el.hidePopover?.();
      } catch {
        /* already closed or removed */
      }
    };
  }, [active]);
  return ref as RefObject<T | null>;
}

type Anchor = { top: number; right: number; height: number };

type RailItemProps = {
  label: string;
  icon: LucideIcon;
  /** Link target. Without it the item is a button. */
  href?: string;
  lit: boolean;
  current?: boolean;
  badge?: NavBadge;
  /** Tooltip text (shown on hover AND keyboard focus). */
  tip?: string;
  onNavigate?: () => void;
  onPress?: () => void;
  ariaLabel?: string;
  ariaExpanded?: boolean;
  /** Multi-page section in the collapsed rail: opens a flyout of its pages. */
  flyout?: { items: NavItem[]; active: ActiveInfo; badges?: NavBadgeMap };
  size?: "pin" | "section";
};

/** 60x52 navy rail button with icon + 10.5px label, tooltip and optional flyout. */
function RailItem(p: RailItemProps) {
  const rangeHref = usePreservedRangeHref();
  const wrap = useRef<HTMLDivElement>(null);
  const control = useRef<HTMLAnchorElement & HTMLButtonElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const pointerFocus = useRef(false);
  const [hover, setHover] = useState(false);
  const [focusVisible, setFocusVisible] = useState(false);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const showTip = Boolean(p.tip) && (hover || focusVisible) && !open && anchor !== null;
  const flyoutOpen = Boolean(p.flyout && open && anchor);
  const tipRef = useTopLayer<HTMLSpanElement>(showTip);
  const flyoutRef = useTopLayer<HTMLDivElement>(flyoutOpen);
  const Icon = p.icon;
  const tipId = `rail-tip-${p.label.replace(/\W+/g, "-").toLowerCase()}`;

  const measure = () => {
    const r = wrap.current?.getBoundingClientRect();
    if (r) setAnchor({ top: r.top, right: r.right, height: r.height });
  };
  const openFlyout = () => {
    window.clearTimeout(timer.current);
    measure();
    setOpen(true);
  };
  const closeSoon = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(false), 140);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const className = cn(
    "relative flex h-[52px] w-[60px] flex-col items-center justify-center gap-[3px] rounded-xl text-[10.5px] leading-none font-medium outline-none",
    "motion-safe:transition-colors motion-safe:duration-150 motion-reduce:transition-none",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white",
    p.lit
      ? "bg-[rgba(0,109,255,.22)] font-semibold text-white before:absolute before:inset-y-2.5 before:-left-2 before:w-[3px] before:rounded-r-[3px] before:bg-[#006dff] before:content-['']"
      : "text-[#dbe4f0] hover:bg-[#16304f]"
  );

  const inner = (
    <>
      <Icon className="size-[21px]" aria-hidden />
      <span>{p.label}</span>
      {p.badge ? <AttentionDot badge={p.badge} /> : null}
    </>
  );

  return (
    <div
      ref={wrap}
      className="relative mx-auto mb-1 w-[60px]"
      onMouseEnter={() => {
        setHover(true);
        measure();
        if (p.flyout) openFlyout();
      }}
      onMouseLeave={() => {
        setHover(false);
        if (p.flyout) closeSoon();
      }}
      onFocus={(e) => {
        // Keyboard focus (not a mouse/touch press) opens flyouts and tooltips.
        const visible = !pointerFocus.current;
        if ((e.target as Node) === control.current) {
          setFocusVisible(visible);
          measure();
        }
        if (p.flyout && visible) openFlyout();
      }}
      onBlur={(e) => {
        const next = e.relatedTarget as Node | null;
        if (next && wrap.current?.contains(next)) return;
        setFocusVisible(false);
        pointerFocus.current = false;
        if (p.flyout) closeSoon();
      }}
      onPointerDown={() => {
        pointerFocus.current = true;
      }}
      onKeyDown={(e: ReactKeyboardEvent) => {
        if (e.key !== "Escape") return;
        if (open || showTip) {
          e.stopPropagation();
          setOpen(false);
          setHover(false);
          setFocusVisible(false);
          control.current?.focus();
        }
      }}
    >
      {p.href ? (
        <Link
          ref={control}
          href={rangeHref(p.href)}
          onClick={p.onNavigate}
          aria-current={p.current ? "page" : undefined}
          aria-describedby={showTip ? tipId : undefined}
          data-lit={p.lit ? "true" : undefined}
          className={className}
        >
          {inner}
        </Link>
      ) : (
        <button
          ref={control}
          type="button"
          onClick={() => {
            if (p.flyout) openFlyout();
            p.onPress?.();
          }}
          aria-label={p.ariaLabel}
          aria-expanded={p.flyout ? open : p.ariaExpanded}
          aria-haspopup={p.flyout ? "true" : undefined}
          aria-describedby={showTip ? tipId : undefined}
          data-lit={p.lit ? "true" : undefined}
          className={className}
        >
          {inner}
        </button>
      )}

      {showTip && anchor ? (
        <span
          ref={tipRef}
          popover="manual"
          id={tipId}
          role="tooltip"
          style={{ left: anchor.right + 10, top: anchor.top + anchor.height / 2, right: "auto", bottom: "auto", margin: 0, display: "block" }}
          className="pointer-events-none fixed inset-auto z-[80] m-0 -translate-y-1/2 rounded-lg border-0 bg-[#0b1f3b] px-2.5 py-1.5 text-xs font-medium whitespace-nowrap text-white shadow-lg motion-safe:animate-in motion-safe:fade-in motion-safe:duration-150"
        >
          {p.tip}
        </span>
      ) : null}

      {p.flyout && open && anchor ? (
        <div
          ref={flyoutRef}
          popover="manual"
          role="group"
          aria-label={`${p.label} pages`}
          data-flyout=""
          style={{
            left: anchor.right + 16,
            top: Math.max(8, anchor.top),
            maxHeight: `calc(100dvh - ${Math.max(8, anchor.top)}px - 8px)`,
            right: "auto",
            bottom: "auto",
            margin: 0,
            display: "block",
          }}
          className="fixed inset-auto z-[70] m-0 min-w-[210px] overflow-y-auto rounded-[14px] border border-[#d5dde6] bg-white p-2 shadow-[0_16px_40px_-12px_rgba(11,31,59,.35)] motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-left-1 motion-safe:duration-150"
        >
          <p className="px-3 pt-2 pb-1 text-[11px] font-semibold tracking-[0.06em] text-[#5a6b82] uppercase">
            {p.label}
          </p>
          {p.flyout.items.map((item) => (
            <PageRow
              key={item.href}
              item={item}
              lit={isRowLit(item.href, p.flyout!.active)}
              current={p.flyout!.active.href === item.href}
              badge={badgeFor(p.flyout!.badges, item.href)}
              onNavigate={() => {
                setOpen(false);
                p.onNavigate?.();
              }}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function DesktopSidebar({ onNavigate, badges }: AppSidebarProps) {
  const pathname = usePathname();
  const [filter, setFilter] = useState("");
  const [railCollapsed, toggleRail] = useRailCollapsed(true);
  const nav = useVisibleNav(pathname, filter);
  const { active } = nav;
  const listRef = useRef<HTMLDivElement>(null);
  const canScrollMore = useCanScrollMore(listRef, [
    railCollapsed,
    nav.filteredSections.length,
    nav.filteredPins.length,
  ]);

  const scrollToGroup = (id: string) => {
    const el = listRef.current?.querySelector(`#nav-group-${id}`);
    (el as HTMLElement | null)?.scrollIntoView?.({ block: "start" });
  };

  const settings = nav.settings[0];

  return (
    <>
    {/* In-flow spacer: the rail itself is fixed so it never moves when the page
        scrolls (e.g. into the demo bar reserved space on short pages). */}
    <div
      aria-hidden
      data-nav-spacer=""
      className={cn("shrink-0 print:hidden", railCollapsed ? "w-[76px]" : "w-[308px]")}
    />
    <aside
      data-collapsed={railCollapsed ? "true" : undefined}
      className="fixed inset-y-0 left-0 z-30 flex h-dvh font-sans print:hidden"
    >
      {/* Navy rail: 76px */}
      <div className="flex h-full w-[76px] shrink-0 flex-col" style={{ background: NAVY }}>
        <div className="grid h-14 shrink-0 place-items-center border-b border-white/10">
          <Link
            href="/dashboard"
            onClick={onNavigate}
            aria-label="GoOps dashboard"
            className="inline-flex rounded-md outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            <GoOpsSymbol size={24} />
          </Link>
        </div>

        <nav
          aria-label="Primary"
          className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto py-2 [scrollbar-width:none]"
        >
          {nav.pins.length > 0 ? (
            <>
              <div role="group" aria-label="Pinned">
                {nav.pins.map((item) => (
                  <RailItem
                    key={item.href}
                    label={item.title}
                    icon={item.icon}
                    href={item.href}
                    lit={isPinLit(item.href, active)}
                    current={active.href === item.href}
                    badge={badgeFor(badges, item.href)}
                    tip={item.title}
                    onNavigate={onNavigate}
                  />
                ))}
              </div>
              <div aria-hidden className="mx-3.5 mt-1.5 mb-2.5 h-px bg-[#9fb3cc]/45" />
            </>
          ) : null}

          {nav.sections.map((section) => {
            const lit = isSectionLit(section, active);
            if (section.items.length === 1) {
              const only = section.items[0];
              return (
                <RailItem
                  key={section.id}
                  label={section.label}
                  icon={section.icon}
                  href={only.href}
                  lit={lit}
                  current={active.href === only.href}
                  badge={badgeFor(badges, only.href)}
                  tip={`Opens ${only.title}`}
                  onNavigate={onNavigate}
                />
              );
            }
            return (
              <RailItem
                key={section.id}
                label={section.label}
                icon={section.icon}
                lit={lit}
                tip={railCollapsed ? undefined : `${section.label}: jump to its pages`}
                ariaLabel={section.label}
                onNavigate={onNavigate}
                onPress={railCollapsed ? undefined : () => scrollToGroup(section.id)}
                flyout={
                  railCollapsed ? { items: section.items, active, badges } : undefined
                }
              />
            );
          })}
        </nav>

        <div className="shrink-0 border-t border-white/10 py-2">
          {railCollapsed ? (
            <RailItem
              label="Expand"
              icon={PanelLeftOpen}
              lit={false}
              tip="Expand sidebar (Ctrl+B)"
              ariaLabel="Expand sidebar"
              ariaExpanded={false}
              onPress={toggleRail}
            />
          ) : null}
          {settings ? (
            <RailItem
              label={settings.title}
              icon={settings.icon}
              href={settings.href}
              lit={isRowLit(settings.href, active)}
              current={active.href === settings.href}
              tip={settings.title}
              onNavigate={onNavigate}
            />
          ) : null}
        </div>
      </div>

      {/* Pinned white "All pages" panel: 232px */}
      {railCollapsed ? null : (
        <div className="flex h-full w-[232px] shrink-0 flex-col border-r border-[#d5dde6] bg-white text-[#0b1f3b] motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-left-2 motion-safe:duration-200">
          <div className="flex h-14 shrink-0 items-center justify-between border-b border-[#e6ecf2] pr-1.5 pl-4">
            <GoOpsLogo href="/dashboard" onClick={onNavigate} />
            <button
              type="button"
              onClick={toggleRail}
              aria-label="Collapse sidebar"
              aria-expanded
              title="Collapse sidebar (Ctrl+B)"
              className="grid size-11 place-items-center rounded-[10px] text-[#5a6b82] outline-none hover:bg-[#f1f5f9] focus-visible:ring-2 focus-visible:ring-[#006dff] focus-visible:ring-inset motion-safe:transition-colors motion-safe:duration-150 motion-reduce:transition-none"
            >
              <PanelLeftClose className="size-[18px]" />
            </button>
          </div>

          <div className="shrink-0 px-3 py-2">
            <Input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter pages…"
              aria-label="Filter pages"
              className="h-11"
            />
          </div>

          <div className="relative min-h-0 flex-1">
            <div ref={listRef} className="h-full overflow-y-auto px-2 pb-9" data-nav-list="">
              <nav aria-label="All pages">
                {nav.filteredPins.length > 0 ? (
                  <div role="group" aria-label="Pinned pages">
                    <GroupLabel>Pinned</GroupLabel>
                    {nav.filteredPins.map((item) => (
                      <PageRow
                        key={`pin-${item.href}`}
                        item={item}
                        lit={false}
                        current={active.href === item.href}
                        badge={badgeFor(badges, item.href)}
                        onNavigate={onNavigate}
                      />
                    ))}
                  </div>
                ) : null}
                {nav.filteredSections.map((section) => (
                  <div
                    key={section.id}
                    role="group"
                    aria-labelledby={`nav-group-${section.id}`}
                  >
                    <GroupLabel id={`nav-group-${section.id}`}>{section.label}</GroupLabel>
                    {section.items.map((item) => (
                      <PageRow
                        key={item.href}
                        item={item}
                        lit={isRowLit(item.href, active)}
                        current={active.href === item.href}
                        badge={badgeFor(badges, item.href)}
                        onNavigate={onNavigate}
                      />
                    ))}
                  </div>
                ))}
                {nav.query &&
                !nav.filteredSections.length &&
                !nav.filteredSettings.length ? (
                  <p className="px-3 py-6 text-sm text-[#5a6b82]">
                    No pages match “{filter.trim()}”.
                  </p>
                ) : null}
              </nav>
            </div>
            <ScrollHint show={canScrollMore} />
          </div>

          {nav.filteredSettings.length > 0 ? (
            <div className="shrink-0 border-t border-[#e6ecf2] p-2">
              {nav.filteredSettings.map((item) => (
                <PageRow
                  key={item.href}
                  item={item}
                  lit={isRowLit(item.href, active)}
                  current={active.href === item.href}
                  onNavigate={onNavigate}
                />
              ))}
            </div>
          ) : null}
        </div>
      )}
    </aside>
    </>
  );
}

export function AppSidebar({ onNavigate, rail = false, badges }: AppSidebarProps) {
  if (rail) return <DesktopSidebar onNavigate={onNavigate} badges={badges} />;
  return <MobileNavContent onNavigate={onNavigate} badges={badges} />;
}
