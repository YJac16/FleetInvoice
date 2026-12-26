import { guardHiddenRoute } from "@/lib/auth/hidden-route-guard";

export const dynamic = "force-dynamic";

/** GoOps v2 hide package: /sites is hidden -> /app/no-access (lib/hidden-routes.ts). */
export default async function SitesLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await guardHiddenRoute("/sites");
  return <>{children}</>;
}
