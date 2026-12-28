import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { AppShell } from "@/components/layout/app-shell";
import { requireRole } from "@/lib/auth/require-permission";
import { resolveExtraNav } from "@/lib/extra-nav";

export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const path = (await headers()).get("x-goops-path") ?? "";
  if (path === "/incidents" || path.startsWith("/incidents/")) {
    // Drivers report from their own portal; everyone else falls through to the role guard below.
    const { getSessionContext } = await import("@/lib/auth/session");
    const s = await getSessionContext();
    if (s && !s.isPlatformOwner && s.activeRole === "driver") redirect("/driver/incidents");
  }
  const session = await requireRole(
    "organisation_admin",
    "manager",
    "dispatcher",
    "supervisor",
    "platform_owner"
  );

  const extraNav = await resolveExtraNav(session);

  return (
    <AppShell
      profile={session.profile}
      memberships={session.memberships}
      activeOrganisationId={session.activeOrganisationId}
      isPlatformOwner={session.isPlatformOwner}
      extraNav={extraNav}
    >
      {children}
    </AppShell>
  );
}
