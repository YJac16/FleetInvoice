import { redirect } from "next/navigation";

import { NO_ACCESS_PATH } from "@/lib/auth/hub-redirect";
import { getSessionContext } from "@/lib/auth/session";
import { isHiddenRoute } from "@/lib/hidden-routes";
import type { SessionContext } from "@/types";

/**
 * For layouts of hidden segments (lib/hidden-routes.ts): redirect to
 * /app/no-access when the route is hidden for this viewer. No session ->
 * /login (same as guardModulePage). Call it before any other guard.
 */
export async function guardHiddenRoute(
  prefix: string,
  resolvedSession?: SessionContext | null
): Promise<void> {
  const session = resolvedSession ?? (await getSessionContext());
  if (!session) redirect("/login");
  if (isHiddenRoute(prefix, { isPlatformOwner: session.isPlatformOwner })) {
    redirect(NO_ACCESS_PATH);
  }
}
