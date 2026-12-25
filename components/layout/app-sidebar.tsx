"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";

import { GoOpsLogo } from "@/components/brand/goops-logo";
import { GoOpsSymbol } from "@/components/brand/goops-symbol";
import { MobileNavContent } from "@/components/layout/mobile-nav";
import {
  AttentionDot,
  NAVY,
  NavGroups,
  NavRow,
  rowClass,
  useVisibleNav,
} from "@/components/layout/nav-parts";
import { useNavBadges } from "@/components/layout/nav-badges";
import { usePreservedRangeHref } from "@/hooks/use-preserved-range-href";
import type { NavBadgeMap } from "@/lib/nav-model";
import { cn } from "@/lib/utils";

/** Desktop collapse preference. Not used by the phone drawer. */
export const SIDEBAR_COLLAPSED_STORAGE_KEY = "goops.sidebar.collapsed.v1";

type AppSidebarProps = {
  onNavigate?: () => void;
  /** Desktop sidebar only: enables the collapse control and persists the state. */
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


const ICON_BTN =
  "relative grid size-11 place-items-center rounded-lg text-[#dbe4f0] outline-none hover:bg-[#16304f] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white motion-safe:transition-colors motion-safe:duration-150 motion-reduce:transition-none";

function DesktopSidebar({ onNavigate, badges }: AppSidebarProps) {
  const pathname = usePathname();
  const rangeHref = usePreservedRangeHref();
  const [collapsed, toggle] = useRailCollapsed(true);
  const nav = useVisibleNav(pathname);
  const { active } = nav;
  const listRef = useRef<HTMLElement>(null);
  const [pendingSection, setPendingSection] = useState<string | null>(null);

  // After a collapsed-rail section click expands the sidebar, bring that section into view.
  useEffect(() => {
    if (collapsed || !pendingSection) return;
    const el = listRef.current?.querySelector(`#nav-${pendingSection}`) as HTMLElement | null;
    el?.scrollIntoView?.({ block: "start" });
    setPendingSection(null);
  }, [collapsed, pendingSection]);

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
        style={{ background: NAVY }}
        className={cn(
          "fixed inset-y-0 left-0 z-30 flex h-dvh flex-col font-sans print:hidden",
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
              className="inline-flex rounded-md outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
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
          ref={listRef}
          aria-label="Main"
          className={cn(
            "min-h-0 flex-1 overflow-x-hidden overflow-y-auto pb-2 [scrollbar-width:thin]",
            collapsed ? "flex flex-col items-center gap-1 px-0 pt-1" : "px-2"
          )}
        >
          {collapsed ? (
            <>
              {nav.sections.map((section) => {
                const Icon = section.icon;
                const only = section.items.length === 1 ? section.items[0] : null;
                const dotBadge = section.items
                  .map((i) => badges?.[i.href])
                  .find((b) => b !== undefined);
                const sectionActive = section.id === active.sectionId;
                const cls = cn(
                  ICON_BTN,
                  sectionActive &&
                    "bg-[rgba(0,109,255,.22)] text-white before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-r-[3px] before:bg-[#006dff] before:content-['']"
                );
                const inner = (
                  <>
                    <Icon className="size-5" aria-hidden />
                    {dotBadge ? <AttentionDot label={dotBadge.label} /> : null}
                  </>
                );
                // A one-page section is just that page; otherwise expand to the section.
                return only ? (
                  <Link
                    key={section.id}
                    href={rangeHref(only.href)}
                    onClick={onNavigate}
                    aria-label={only.title}
                    title={only.title}
                    aria-current={active.href === only.href ? "page" : undefined}
                    className={cls}
                  >
                    {inner}
                  </Link>
                ) : (
                  <button
                    key={section.id}
                    type="button"
                    aria-label={`${section.label}: expand sidebar`}
                    title={section.label}
                    onClick={() => {
                      setPendingSection(section.id);
                      toggle();
                    }}
                    className={cls}
                  >
                    {inner}
                  </button>
                );
              })}
            </>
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
            "flex shrink-0 flex-col gap-1 border-t border-white/10 p-2",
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
              <Link
                href={rangeHref(settings.href)}
                onClick={onNavigate}
                aria-label={settings.title}
                title={settings.title}
                aria-current={active.href === settings.href ? "page" : undefined}
                className={cn(
                  rowClass(active.href === settings.href),
                  "size-11 justify-center px-0"
                )}
              >
                <settings.icon className="size-5" aria-hidden />
              </Link>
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

export function AppSidebar({ onNavigate, rail = false, badges: override }: AppSidebarProps) {
  const live = useNavBadges();
  const badges = override ?? live;
  if (rail) return <DesktopSidebar onNavigate={onNavigate} badges={badges} />;
  return <MobileNavContent onNavigate={onNavigate} badges={badges} />;
}
