import { CompanyShell } from "@/components/layout/company-shell";
import { guardModulePage } from "@/lib/auth/module-guard";
import { requireRole } from "@/lib/auth/require-permission";
import { guardHiddenRoute } from "@/lib/auth/hidden-route-guard";

export const dynamic = "force-dynamic";

export default async function CompanyLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await requireRole("company_manager");
  // GoOps v2 hide package: the portal is hidden -> /app/no-access.
  await guardHiddenRoute("/company", session);
  // The company manager hub is the "portal" module (NEVER_FAIL_OPEN): /app/no-access unless a plan lists it.
  await guardModulePage("portal", session);

  return (
    <CompanyShell
      profile={session.profile}
      memberships={session.memberships}
      activeOrganisationId={session.activeOrganisationId}
      isPlatformOwner={session.isPlatformOwner}
    >
      {children}
    </CompanyShell>
  );
}
