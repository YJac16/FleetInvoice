"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";

import { GoOpsLogo } from "@/components/brand/goops-logo";
import { GoOpsSymbol } from "@/components/brand/goops-symbol";
import {
  NavGroups,
  NavRow,
  useVisibleNav,
} from "@/components/layout/nav-parts";
import {
  RAIL_BTN,
  RailSections,
  RailSettingsLink,
} from "@/components/layout/rail-nav";
import { useNavBadges } from "@/components/layout/nav-badges";
import type { NavBadgeMap } from "@/lib/nav-model";
import { cn } from "@/lib/utils";

/** Desktop collapse preference. Not used by the phone drawer. */
export const SIDEBAR_COLLAPSED_STORAGE_KEY = "goops.sidebar.collapsed.v1";

type AppSidebarProps = {
  onNavigate?: () => void;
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


const ICON_BTN = RAIL_BTN;

function DesktopSidebar({ onNavigate, badges }: AppSidebarProps) {
  const pathname = usePathname();
  const [collapsed, toggle] = useRailCollapsed(true);
  const nav = useVisibleNav(pathname);
  const { active } = nav;
  const settings = nav.settings[0];

  return (
    <>
      {/* In-flow spacer: the sidebar itself is fixed so it never moves when the page scrolls. */}
      <div
        aria-hidden
        data-nav-spacer=""
        className={cn("shrink-0 print:hidden", collapsed ? "w-16" : "w-60")}
      />
      <aside
        data-collapsed={collapsed ? "true" : undefined}
        className={cn(
          "fixed inset-y-0 left-0 z-30 flex h-dvh flex-col border-r border-[var(--rail-border)] bg-[var(--rail-bg)] font-sans text-[var(--rail-fg)] print:hidden",
          "motion-safe:transition-[width] motion-safe:duration-200 motion-reduce:transition-none",
          collapsed ? "w-16" : "w-60"
        )}
      >
        <div
          className={cn(
            "flex h-14 shrink-0 items-center",
            collapsed ? "justify-center" : "justify-between pr-1.5 pl-4"
          )}
        >
          {collapsed ? (
            <Link
              href="/dashboard"
              onClick={onNavigate}
              aria-label="GoOps dashboard"
              className="inline-flex rounded-md outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rail-focus)]"
            >
              <GoOpsSymbol size={24} />
            </Link>
          ) : (
            <>
              <GoOpsLogo variant="on-dark" href="/dashboard" onClick={onNavigate} />
              <button
                type="button"
                onClick={toggle}
                aria-label="Collapse sidebar"
                aria-expanded
                title="Collapse sidebar (Ctrl+B)"
                className={ICON_BTN}
              >
                <PanelLeftClose className="size-[18px]" aria-hidden />
              </button>
            </>
          )}
        </div>

        <nav
          aria-label="Main"
          className={cn(
            "min-h-0 flex-1 overflow-x-hidden overflow-y-auto pb-2 [scrollbar-width:thin]",
            collapsed ? "flex flex-col items-center gap-1 px-0 pt-1" : "px-2"
          )}
        >
          {collapsed ? (
            <RailSections
              sections={nav.sections}
              active={active}
              badges={badges}
              onNavigate={onNavigate}
            />
          ) : (
            <NavGroups
              sections={nav.sections}
              active={active}
              badges={badges}
              onNavigate={onNavigate}
              idPrefix="nav"
            />
          )}
        </nav>

        <div
          className={cn(
            "flex shrink-0 flex-col gap-1 border-t border-[var(--rail-border)] p-2",
            collapsed && "items-center"
          )}
        >
          {collapsed ? (
            <button
              type="button"
              onClick={toggle}
              aria-label="Expand sidebar"
              aria-expanded={false}
              title="Expand sidebar (Ctrl+B)"
              className={ICON_BTN}
            >
              <PanelLeftOpen className="size-[18px]" aria-hidden />
            </button>
          ) : null}
          {settings ? (
            collapsed ? (
              <RailSettingsLink item={settings} active={active} onNavigate={onNavigate} />
            ) : (
              <NavRow
                item={settings}
                active={active.href === settings.href}
                onNavigate={onNavigate}
              />
            )
          ) : null}
        </div>
      </aside>
    </>
  );
}

/** Desktop sidebar (md and up): expanded navy list, or the collapsed icon rail with pop-outs. */
export function AppSidebar({ onNavigate, badges: override }: AppSidebarProps) {
  const live = useNavBadges();
  return <DesktopSidebar onNavigate={onNavigate} badges={override ?? live} />;
}

/** Phone (below md): the same slim navy rail, always visible, same pop-out per section. */
export function PhoneRail({ onNavigate, badges: override }: AppSidebarProps) {
  const pathname = usePathname();
  const live = useNavBadges();
  const badges = override ?? live;
  const nav = useVisibleNav(pathname);
  const settings = nav.settings[0];
  return (
    <>
      <div aria-hidden data-nav-spacer="" className="w-[var(--phone-rail-total)] shrink-0 md:hidden print:hidden" />
      <aside
        data-phone-rail=""
        className="fixed inset-y-0 left-0 z-40 box-border flex h-dvh w-[var(--phone-rail-total)] flex-col items-center pl-[env(safe-area-inset-left,0px)] border-r border-[var(--rail-border)] bg-[var(--rail-bg)] font-sans text-[var(--rail-fg)] md:hidden print:hidden"
      >
        <div className="grid h-14 shrink-0 place-items-center">
          <Link
            href="/dashboard"
            onClick={onNavigate}
            aria-label="GoOps dashboard"
            className="grid size-11 place-items-center rounded-md outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rail-focus)]"
          >
            <GoOpsSymbol size={22} />
          </Link>
        </div>
        <nav
          aria-label="Main"
          className="flex min-h-0 flex-1 flex-col items-center gap-1 overflow-x-hidden overflow-y-auto pb-2 [scrollbar-width:none]"
        >
          <RailSections sections={nav.sections} active={nav.active} badges={badges} onNavigate={onNavigate} />
        </nav>
        {settings ? (
          <div className="flex shrink-0 justify-center border-t border-[var(--rail-border)] p-1.5">
            <RailSettingsLink item={settings} active={nav.active} onNavigate={onNavigate} />
          </div>
        ) : null}
      </aside>
    </>
  );
}
