import { redirect } from "next/navigation";

import { getSessionContext } from "@/lib/auth/session";
import type { SessionContext } from "@/types";

/**
 * Server guard for platform-owner-only segments (e.g. /organisations).
 * No session -> /login; any non-platform-owner -> /dashboard. Fails closed:
 * only an explicit isPlatformOwner === true passes.
 */
export async function guardPlatformOwner(
  resolvedSession?: SessionContext | null
): Promise<void> {
  const session = resolvedSession ?? (await getSessionContext());
  if (!session) redirect("/login");
  if (session.isPlatformOwner !== true) redirect("/dashboard");
}
