"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import {
  CalendarDays,
  CircleUser,
  Fuel,
  Home,
  ListChecks,
  LogOut,
  PenLine,
  TriangleAlert,
} from "lucide-react";

import { GoOpsLogo } from "@/components/brand/goops-logo";
import { OrgProvider } from "@/components/layout/org-context";
import { PortalClock } from "@/components/layout/portal-clock";
import { PreferencesApplier } from "@/features/settings/components/preferences-applier";
import { PageFadeIn } from "@/components/shared/page-fade-in";
import { DriverThemeControl } from "@/features/driver-portal/components/driver-theme-control";
import { AlertsBell } from "@/features/notifications/components/alerts-bell";
import { StaffTripGpsTracker } from "@/features/driver-portal/components/staff-trip-gps-tracker";
import {
  DriverPresenceProvider,
  useDriverPresence,
} from "@/features/driver-portal/hooks/use-driver-heartbeat";
import { driverHeaderName } from "@/features/driver-portal/lib/driver-header-name";
import { presenceStateLabel } from "@/features/driver-portal/lib/presence";
import { removeThisDevice } from "@/lib/push/client";
import { createClient } from "@/lib/supabase/client";
import type { MembershipWithOrg, Profile } from "@/types";
import { cn } from "@/lib/utils";

const DRIVER_TABS = [
  { href: "/driver", label: "Today", icon: Home, exact: true },
  { href: "/driver/log", label: "Log", icon: PenLine },
  { href: "/driver/submissions", label: "Mine", icon: ListChecks },
  { href: "/driver/week", label: "Week", icon: CalendarDays },
  { href: "/driver/fuel", label: "Fuel", icon: Fuel },
  { href: "/driver/profile", label: "Profile", icon: CircleUser },
] as const;

function PresenceDot() {
  const { state } = useDriverPresence();

  return (
    <span
      className={cn(
        "size-2.5 shrink-0 rounded-full ring-2 ring-background",
        state === "online" && "bg-emerald-500",
        state === "offline" && "bg-muted-foreground",
        state === "signing_out" && "bg-red-500"
      )}
      title={presenceStateLabel(state)}
      aria-label={presenceStateLabel(state)}
    />
  );
}

function DriverHeader({ profile }: { profile: Profile }) {
  const { markSigningOut } = useDriverPresence();

  async function signOut() {
    markSigningOut();
    await removeThisDevice();
    const supabase = createClient();
    await supabase.auth.signOut();
    window.location.href = "/login";
  }

  const displayName = driverHeaderName(profile.full_name);

  return (
    <header className="sticky top-0 z-30 border-b bg-background/95 backdrop-blur">
      <div className="mx-auto flex max-w-lg flex-col px-3 pt-1 pb-1.5 md:px-6">
        <div className="flex min-h-11 items-center gap-1">
          <div className="shrink-0 [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center">
            <GoOpsLogo size="sm" href="/driver" />
          </div>
          <div className="ml-auto flex shrink-0 items-center">
            <Link
              href="/driver/incidents"
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label="Report an accident or incident"
              title="Accidents and incidents"
            >
              <TriangleAlert className="size-4" aria-hidden />
            </Link>
            <DriverThemeControl variant="icon" />
            <AlertsBell tone="driver" />
            <button
              type="button"
              onClick={() => void signOut()}
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label="Sign out"
            >
              <LogOut className="size-4" />
            </button>
          </div>
        </div>
        {/* Clock shares this row with the name so the 44px controls stay on screen at 320px. */}
        <div className="flex min-w-0 items-center gap-2">
          <PresenceDot />
          <span
            className="min-w-0 truncate text-[11px] font-medium text-muted-foreground"
            title={displayName}
          >
            {displayName}
          </span>
          <PortalClock className="ml-auto" />
        </div>
      </div>
    </header>
  );
}

/**
 * Floating navy dock. Same six tabs and routes as before. No prices, rates or
 * amounts anywhere in here. The Mine unread badge is intentionally absent:
 * the shell loads no unread count for submissions.
 */
function DriverBottomNav() {
  const pathname = usePathname();

  return (
    <nav
      data-bottom-nav=""
      data-dock=""
      aria-label="Driver"
      className="fixed inset-x-2.5 bottom-[calc(12px+env(safe-area-inset-bottom,0px))] z-30 mx-auto grid h-[66px] max-w-lg grid-cols-6 gap-0.5 rounded-[22px] bg-[#0b1f3b] p-1.5 font-sans shadow-[0_12px_28px_-8px_rgba(11,31,59,.55)]"
    >
      {DRIVER_TABS.map((tab) => {
        const Icon = tab.icon;
        const active =
          "exact" in tab && tab.exact
            ? pathname === tab.href
            : pathname === tab.href || pathname.startsWith(`${tab.href}/`);
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative flex min-h-[54px] min-w-0 flex-col items-center justify-center gap-1 rounded-2xl text-[10.5px] leading-none outline-none",
              "motion-safe:transition-colors motion-safe:duration-150 motion-reduce:transition-none",
              "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white",
              active
                ? "bg-[rgba(0,109,255,.22)] font-semibold text-white after:absolute after:bottom-[3px] after:left-1/2 after:h-[3px] after:w-[18px] after:-translate-x-1/2 after:rounded-sm after:bg-[#006dff] after:content-['']"
                : "font-medium text-[#dbe4f0] hover:bg-[#16304f]"
            )}
          >
            <Icon className="size-[22px]" aria-hidden />
            <span className="max-w-full truncate">{tab.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

type DriverShellProps = {
  children: ReactNode;
  profile: Profile;
  memberships: MembershipWithOrg[];
  activeOrganisationId: string | null;
  isPlatformOwner: boolean;
};

export function DriverShell({
  children,
  profile,
  memberships,
  activeOrganisationId,
  isPlatformOwner,
}: DriverShellProps) {
  const pathname = usePathname();
  return (
    <OrgProvider
      profile={profile}
      memberships={memberships}
      initialOrganisationId={activeOrganisationId}
      isPlatformOwner={isPlatformOwner}
    >
      <PreferencesApplier />
      <div className="driver-portal flex min-h-screen min-w-0 flex-col overflow-x-clip bg-background text-foreground [color-scheme:light] dark:[color-scheme:dark]">
        <DriverPresenceProvider>
          <DriverHeader profile={profile} />
          <main className="driver-tab-clearance mx-auto w-full min-w-0 max-w-lg flex-1 px-4 pt-4 md:px-6">
            <StaffTripGpsTracker />
            <PageFadeIn key={pathname}>{children}</PageFadeIn>
          </main>
          <DriverBottomNav />
        </DriverPresenceProvider>
      </div>
    </OrgProvider>
  );
}
