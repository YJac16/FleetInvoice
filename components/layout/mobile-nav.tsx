"use client";

import { usePathname } from "next/navigation";
import { X } from "lucide-react";

import { GoOpsLogo } from "@/components/brand/goops-logo";
import {
  NAVY,
  NavGroups,
  NavRow,
  useVisibleNav,
} from "@/components/layout/nav-parts";
import type { NavBadgeMap } from "@/lib/nav-model";

type MobileNavProps = {
  /** Called after a page is chosen and by the close button (closes the sheet). */
  onNavigate?: () => void;
  badges?: NavBadgeMap;
};

/**
 * Phone drawer: one navy menu. Logo + close on top, the page list grouped by
 * section, Settings at the bottom. Rendered inside the existing left Sheet
 * (focus trap, Esc/scrim and focus return come from the Sheet).
 */
export function MobileNavContent({ onNavigate, badges }: MobileNavProps) {
  const pathname = usePathname();
  const nav = useVisibleNav(pathname);

  return (
    <div className="flex h-full min-h-0 w-full flex-col font-sans" style={{ background: NAVY }}>
      <div className="flex h-14 shrink-0 items-center justify-between pr-1 pl-4">
        <GoOpsLogo variant="on-dark" href="/dashboard" onClick={onNavigate} />
        <button
          type="button"
          onClick={onNavigate}
          aria-label="Close menu"
          className="grid size-11 place-items-center rounded-lg text-[#dbe4f0] outline-none hover:bg-[#16304f] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white"
        >
          <X className="size-[18px]" aria-hidden />
        </button>
      </div>

      <nav aria-label="Main" className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <NavGroups
          sections={nav.sections}
          active={nav.active}
          badges={badges}
          onNavigate={onNavigate}
          idPrefix="m-nav"
        />
      </nav>

      {nav.settings.length > 0 ? (
        <div className="shrink-0 border-t border-white/10 p-2">
          {nav.settings.map((item) => (
            <NavRow
              key={item.href}
              item={item}
              active={nav.active.href === item.href}
              onNavigate={onNavigate}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
