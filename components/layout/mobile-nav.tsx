"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState } from "react";
import { X } from "lucide-react";

import { GoOpsLogo } from "@/components/brand/goops-logo";
import { GoOpsSymbol } from "@/components/brand/goops-symbol";
import {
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
} from "@/components/layout/nav-parts";
import { Input } from "@/components/ui/input";
import { usePreservedRangeHref } from "@/hooks/use-preserved-range-href";
import type { NavBadgeMap } from "@/lib/nav-model";
import { cn } from "@/lib/utils";

type MobileNavProps = {
  /** Called after a page is chosen and by the close button (closes the sheet). */
  onNavigate?: () => void;
  badges?: NavBadgeMap;
};

/**
 * Two-pane phone drawer: 72px navy rail of sections, then "All pages" with a
 * 2x2 grid of pinned tiles, the full page list and Settings pinned at the
 * bottom. Rendered inside the existing left Sheet (focus trap, Esc/scrim and
 * focus return come from the Sheet).
 */
export function MobileNavContent({ onNavigate, badges }: MobileNavProps) {
  const pathname = usePathname();
  const rangeHref = usePreservedRangeHref();
  const [filter, setFilter] = useState("");
  const nav = useVisibleNav(pathname, filter);
  const { active } = nav;
  const listRef = useRef<HTMLDivElement>(null);
  const more = useCanScrollMore(listRef, [
    nav.filteredSections.length,
    nav.filteredPins.length,
  ]);
  const settings = nav.filteredSettings;

  const scrollToGroup = (id: string) => {
    const el = listRef.current?.querySelector(`#m-nav-group-${id}`) as HTMLElement | null;
    if (!el) return;
    const reduce =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView?.({ block: "start", behavior: reduce ? "auto" : "smooth" });
  };

  return (
    <div className="flex h-full min-h-0 w-full font-sans">
      <div className="flex h-full w-[72px] shrink-0 flex-col" style={{ background: NAVY }}>
        <div className="grid h-14 shrink-0 place-items-center border-b border-white/10">
          <GoOpsSymbol size={22} />
        </div>
        <nav
          aria-label="Sections"
          className="min-h-0 flex-1 overflow-y-auto py-2 [scrollbar-width:none]"
        >
          {nav.sections.map((section) => {
            const Icon = section.icon;
            const lit = isSectionLit(section, active);
            return (
              <button
                key={section.id}
                type="button"
                onClick={() => scrollToGroup(section.id)}
                aria-label={`${section.label}: jump to pages`}
                data-lit={lit ? "true" : undefined}
                className={cn(
                  "relative mx-auto mb-1 flex h-[52px] w-[60px] flex-col items-center justify-center gap-[3px] rounded-xl text-[10px] leading-none font-medium outline-none",
                  "motion-safe:transition-colors motion-safe:duration-150 motion-reduce:transition-none",
                  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white",
                  lit
                    ? "bg-[rgba(0,109,255,.22)] font-semibold text-white before:absolute before:inset-y-2.5 before:-left-1.5 before:w-[3px] before:rounded-r-[3px] before:bg-[#006dff] before:content-['']"
                    : "text-[#dbe4f0] hover:bg-[#16304f]"
                )}
              >
                <Icon className="size-[21px]" aria-hidden />
                <span aria-hidden>{section.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="flex h-full min-w-0 flex-1 flex-col bg-white text-[#0b1f3b]">
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-[#e6ecf2] pr-1 pl-4">
          <GoOpsLogo href="/dashboard" onClick={onNavigate} />
          <button
            type="button"
            onClick={onNavigate}
            aria-label="Close menu"
            className="grid size-11 place-items-center rounded-[10px] text-[#5a6b82] outline-none hover:bg-[#f1f5f9] focus-visible:ring-2 focus-visible:ring-[#006dff] focus-visible:ring-inset"
          >
            <X className="size-[18px]" />
          </button>
        </div>

        <div className="relative min-h-0 flex-1">
          <div ref={listRef} className="h-full overflow-y-auto px-2 pb-9" data-nav-list="">
            <h2 className="px-2 pt-3 pb-1 text-[17px] font-semibold">All pages</h2>
            <div className="px-1 pb-2">
              <Input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter pages…"
                aria-label="Filter pages"
                className="h-11"
              />
            </div>

            <nav aria-label="All pages">
              {nav.filteredPins.length > 0 ? (
                <div
                  role="group"
                  aria-label="Pinned pages"
                  className="grid grid-cols-2 gap-2 px-1 pb-1"
                >
                  {nav.filteredPins.map((item) => {
                    const Icon = item.icon;
                    const lit = isPinLit(item.href, active);
                    const badge = badgeFor(badges, item.href);
                    return (
                      <Link
                        key={`tile-${item.href}`}
                        href={rangeHref(item.href)}
                        onClick={onNavigate}
                        aria-current={active.href === item.href ? "page" : undefined}
                        data-lit={lit ? "true" : undefined}
                        className={cn(
                          "relative flex min-h-[76px] flex-col justify-center gap-0.5 rounded-xl border px-3 py-2.5 outline-none",
                          "focus-visible:ring-2 focus-visible:ring-[#006dff] focus-visible:ring-inset",
                          "motion-safe:transition-colors motion-safe:duration-150 motion-reduce:transition-none",
                          lit
                            ? "border-[#e6f0ff] bg-[#e6f0ff] text-[#0050c8] before:absolute before:inset-y-2.5 before:left-0 before:w-[3px] before:rounded-r-[3px] before:bg-[#006dff] before:content-['']"
                            : "border-[#e6ecf2] bg-[#f1f5f9] text-[#3d4d66]"
                        )}
                      >
                        <Icon className="mb-1 size-5" aria-hidden />
                        <b className={cn("text-sm font-semibold", lit ? "text-[#0050c8]" : "text-[#0b1f3b]")}>
                          {item.title}
                        </b>
                        {badge ? (
                          <small className="flex items-center gap-1.5 text-xs text-[#5a6b82]">
                            <span aria-hidden className="size-2 rounded-full bg-[#ffb020]" />
                            {badge.label}
                          </small>
                        ) : null}
                      </Link>
                    );
                  })}
                </div>
              ) : null}

              {nav.filteredSections.map((section) => (
                <div key={section.id} role="group" aria-labelledby={`m-nav-group-${section.id}`}>
                  <GroupLabel id={`m-nav-group-${section.id}`}>{section.label}</GroupLabel>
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
              {nav.query && !nav.filteredSections.length && !settings.length ? (
                <p className="px-3 py-6 text-sm text-[#5a6b82]">
                  No pages match “{filter.trim()}”.
                </p>
              ) : null}
            </nav>
          </div>
          <ScrollHint show={more} />
        </div>

        {settings.length > 0 ? (
          <div className="shrink-0 border-t border-[#e6ecf2] p-2">
            {settings.map((item) => (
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
    </div>
  );
}
