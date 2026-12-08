import { guardHiddenRoute } from "@/lib/auth/hidden-route-guard";

export const dynamic = "force-dynamic";

/** GoOps v2 hide package: /pickup-points is hidden -> /app/no-access (lib/hidden-routes.ts). */
export default async function PickupPointsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await guardHiddenRoute("/pickup-points");
  return <>{children}</>;
}
