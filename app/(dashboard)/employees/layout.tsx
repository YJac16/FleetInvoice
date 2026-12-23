import { guardModulePage } from "@/lib/auth/module-guard";

export const dynamic = "force-dynamic";

/**
 * Admin Passengers (/employees, nav label "Passengers"). Not hidden.
 * Gated like the other admin screens: a role permission (passengers:view:
 * platform owner, organisation admin, manager; dispatcher and supervisor get
 * 404 first, like the finance pages) plus plan entitlement (passengers or
 * attendance, see lib/auth/module-access.ts).
 * Row access is unchanged: RLS (00109) limits who can read passenger records.
 * The /employee and /company portals stay hidden (lib/hidden-routes.ts).
 */
export default async function EmployeesLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await guardModulePage(["passengers", "attendance"], undefined, "passengers:view");
  return <>{children}</>;
}
