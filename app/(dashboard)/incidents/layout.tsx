import { notFound, redirect } from "next/navigation";

import { getSessionContext } from "@/lib/auth/session";
import { hasPermission } from "@/lib/permissions";

export const dynamic = "force-dynamic";

/** Server guard: drivers go to their own portal, roles without incidents:view get a 404. */
export default async function IncidentsLayout({ children }: { children: React.ReactNode }) {
  const session = await getSessionContext();
  if (!session) redirect("/login");
  if (!session.isPlatformOwner && session.activeRole === "driver") redirect("/driver/incidents");
  if (!hasPermission(session.activeRole, "incidents:view", session.isPlatformOwner)) notFound();
  return <>{children}</>;
}
