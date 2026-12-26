import { notFound, redirect } from "next/navigation";

import { getSessionContext } from "@/lib/auth/session";
import { hasPermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";

/**
 * Admin Passengers (/employees, nav label "Passengers"). Platform owner,
 * organisation admin and manager only, on EVERY plan (no module requirement,
 * so Starter keeps it). Dispatcher, supervisor and everyone else get a 404;
 * drivers never reach this layout (the dashboard layout redirects them to
 * their hub first).
 * Row access is enforced again by RLS (00115).
 * The /employee and /company portals stay hidden (lib/hidden-routes.ts).
 */
export default async function EmployeesLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getSessionContext();
  if (!session) redirect("/login");
  if (!hasPermission(session.activeRole, "employees:view", session.isPlatformOwner)) {
    notFound();
  }
  if (!session.activeOrganisationId) notFound();
  return <>{children}</>;
}
