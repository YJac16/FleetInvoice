import { guardHiddenRoute } from "@/lib/auth/hidden-route-guard";

export const dynamic = "force-dynamic";

/** GoOps v2 hide package: /routes is hidden -> /app/no-access (lib/hidden-routes.ts). */
export default async function RoutesLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await guardHiddenRoute("/routes");
  return <>{children}</>;
}
