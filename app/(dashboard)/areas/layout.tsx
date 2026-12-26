import { guardHiddenRoute } from "@/lib/auth/hidden-route-guard";

export const dynamic = "force-dynamic";

/** GoOps v2 hide package: /areas is hidden -> /app/no-access (lib/hidden-routes.ts). */
export default async function AreasLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await guardHiddenRoute("/areas");
  return <>{children}</>;
}
