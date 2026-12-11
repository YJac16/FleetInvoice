import { guardHiddenRoute } from "@/lib/auth/hidden-route-guard";

export const dynamic = "force-dynamic";

/** GoOps v2 hide package: /white-label is hidden for everyone except the platform owner -> /app/no-access (lib/hidden-routes.ts). */
export default async function WhiteLabelLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  await guardHiddenRoute("/white-label");
  return <>{children}</>;
}
