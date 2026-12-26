"use client";

import { MobileNav } from "@/components/layout/mobile-nav";
import { OrganisationSwitcher } from "@/components/layout/organisation-switcher";
import { PortalClock } from "@/components/layout/portal-clock";
import { UserNav } from "@/components/layout/user-nav";
import { AlertsBell } from "@/features/notifications/components/alerts-bell";

export function AppHeader() {
  return (
    <header className="sticky top-0 z-30 flex h-14 min-w-0 items-center gap-2 border-b bg-background/90 px-3 pr-[calc(0.75rem+env(safe-area-inset-right,0px))] backdrop-blur sm:gap-3 sm:px-4 sm:pr-[calc(1rem+env(safe-area-inset-right,0px))] md:px-6 md:pr-[calc(1.5rem+env(safe-area-inset-right,0px))]">
      <MobileNav />
      <div className="min-w-0 flex-1 md:flex-none">
        <OrganisationSwitcher />
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <PortalClock className="mr-1 hidden sm:inline-flex" />
        <AlertsBell />
        <UserNav />
      </div>
    </header>
  );
}
