"use client";

import { OrganisationSwitcher } from "@/components/layout/organisation-switcher";
import { PortalClock } from "@/components/layout/portal-clock";
import { UserNav } from "@/components/layout/user-nav";
import { AdminNotificationBell } from "@/features/compliance/components/admin-notification-bell";

export function AppHeader() {
  return (
    <header className="sticky top-0 z-30 flex h-14 min-w-0 items-center gap-2 border-b bg-background/90 px-3 backdrop-blur sm:gap-3 sm:px-4 md:px-6">
      <div className="min-w-0 flex-1 md:flex-none">
        <OrganisationSwitcher />
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1">
        <PortalClock className="mr-1 hidden sm:inline-flex" />
        <AdminNotificationBell />
        <UserNav />
      </div>
    </header>
  );
}
