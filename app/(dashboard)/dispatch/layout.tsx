import { guardModulePage } from "@/lib/auth/module-guard";
import { guardHiddenRoute } from "@/lib/auth/hidden-route-guard";

export const dynamic = "force-dynamic";

/** Server guard for /dispatch (gps). Not entitled -> 404 (see lib/auth/module-guard.ts). */
export default async function DispatchLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // GoOps v2 hide package: hidden -> /app/no-access before any other guard.
  await guardHiddenRoute("/dispatch");
  await guardModulePage("gps");
  return <>{children}</>;
}
