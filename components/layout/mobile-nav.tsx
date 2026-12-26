"use client";

import { Menu } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { GoOpsLogo } from "@/components/brand/goops-logo";
import { useNavBadges } from "@/components/layout/nav-badges";
import { NavGroups, NavRow, useVisibleNav } from "@/components/layout/nav-parts";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

/**
 * Phone navigation (below md / 768px): a top-bar menu button that opens the same labelled, grouped
 * navigation as the desktop sidebar in a left drawer. There is no persistent icon rail on phones, so
 * page content runs full width. Closes on route change, backdrop tap, Escape (Dialog behaviour) and
 * when the viewport grows to md or wider.
 */
export function MobileNav() {
  const pathname = usePathname();
  const badges = useNavBadges();
  const nav = useVisibleNav(pathname);
  const settings = nav.settings[0];
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(min-width: 768px)");
    const onChange = (e: MediaQueryListEvent) => {
      if (e.matches) setOpen(false);
    };
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  const close = () => setOpen(false);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        data-mobile-nav-trigger=""
        aria-label="Open menu"
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 motion-safe:transition-colors motion-reduce:transition-none md:hidden print:hidden"
      >
        <Menu className="size-5" aria-hidden />
      </SheetTrigger>
      <SheetContent
        side="left"
        data-mobile-nav=""
        className="w-[min(20rem,calc(100vw-2rem))] gap-0 border-[var(--rail-border)] bg-[var(--rail-bg)] p-0 font-sans text-[var(--rail-fg)] motion-reduce:transition-none motion-reduce:duration-0 md:hidden print:hidden"
      >
        <SheetHeader className="h-14 shrink-0 justify-center border-b border-[var(--rail-border)] py-0 pl-4">
          <SheetTitle className="sr-only">Main menu</SheetTitle>
          <SheetDescription className="sr-only">Pages in GoOps, grouped by section</SheetDescription>
          <GoOpsLogo variant="on-dark" href="/dashboard" onClick={close} />
        </SheetHeader>
        <nav
          aria-label="Main"
          className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-2 pb-2 [&_a]:min-h-11 [scrollbar-width:thin]"
        >
          <NavGroups sections={nav.sections} active={nav.active} badges={badges} onNavigate={close} idPrefix="mnav" />
        </nav>
        {settings ? (
          <div className="shrink-0 border-t border-[var(--rail-border)] p-2 pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))] [&_a]:min-h-11">
            <NavRow item={settings} active={nav.active.href === settings.href} onNavigate={close} />
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
