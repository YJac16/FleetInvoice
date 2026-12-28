"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { AppHeader } from "@/components/layout/app-header";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { NavBadgesProvider } from "@/components/layout/nav-badges";
import { OrgProvider } from "@/components/layout/org-context";
import { BrandAccentApplier } from "@/features/settings/components/brand-accent-applier";
import { LandingRedirect, PreferencesApplier } from "@/features/settings/components/preferences-applier";
import { NavigationPendingRegion } from "@/components/navigation/navigation-pending";
import { PageFadeIn } from "@/components/shared/page-fade-in";
import type { MembershipWithOrg, Profile } from "@/types";

type AppShellProps = {
  children: ReactNode;
  profile: Profile;
  memberships: MembershipWithOrg[];
  activeOrganisationId: string | null;
  isPlatformOwner: boolean;
  /** Gated sidebar links (Profitability, Platform), decided on the server. */
  extraNav?: { profitability: boolean; platform: boolean };
};

export function AppShell({
  children,
  profile,
  memberships,
  activeOrganisationId,
  isPlatformOwner,
  extraNav,
}: AppShellProps) {
  const pathname = usePathname();
  return (
    <OrgProvider
      profile={profile}
      memberships={memberships}
      initialOrganisationId={activeOrganisationId}
      isPlatformOwner={isPlatformOwner}
      extraNav={extraNav}
    >
      <NavBadgesProvider>
      <PreferencesApplier />
      <BrandAccentApplier />
      <LandingRedirect />
      {/* overflow-x-clip: nothing wider than the screen can scroll the page sideways and slide the header under the fixed rail. */}
      <div className="invoice-print-flow flex min-h-screen overflow-x-clip bg-background">
        <div className="hidden shrink-0 self-stretch md:flex print:hidden">
          <AppSidebar />
        </div>
        <div className="invoice-print-flow flex min-w-0 flex-1 flex-col">
          <div className="print:hidden">
            <AppHeader />
          </div>
          <main className="invoice-print-flow flex-1 px-4 py-8 md:px-8 print:p-0">
            {/* key = route: the content area re-animates on each navigation, the nav and rail do not. */}
            <NavigationPendingRegion>
              <PageFadeIn key={pathname}>{children}</PageFadeIn>
            </NavigationPendingRegion>
          </main>
        </div>
      </div>
      </NavBadgesProvider>
    </OrgProvider>
  );
}
