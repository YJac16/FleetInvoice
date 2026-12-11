import { guardHiddenRoute } from "@/lib/auth/hidden-route-guard";

export const dynamic = "force-dynamic";

/** GoOps v2 hide package: /schedules is hidden -> /app/no-access (lib/hidden-routes.ts). */
export default async function SchedulesLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await guardHiddenRoute("/schedules");
  return <>{children}</>;
}
