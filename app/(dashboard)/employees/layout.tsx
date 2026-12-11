import { guardModulePage } from "@/lib/auth/module-guard";

export const dynamic = "force-dynamic";

/**
 * Admin Passengers (/employees, nav label "Passengers"). Pass B: not hidden.
 * Gated like the other core screens: employees:view, any plan (core module).
 * Row access is unchanged: RLS (00109) limits who can read passenger records.
 * The /employee and /company portals stay hidden (lib/hidden-routes.ts).
 */
export default async function EmployeesLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await guardModulePage("core", undefined, "employees:view");
  return <>{children}</>;
}
