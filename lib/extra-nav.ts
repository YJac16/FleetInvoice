import "server-only";

import { resolveProfitabilityAccess } from "@/lib/profitability/server";
import type { SessionContext } from "@/types";

export type ExtraNavAccess = { profitability: boolean };

/**
 * Whether to render the gated Profitability sidebar link (the Developer Hub has no link in the client app). Decided on the server with the same rules
 * as the pages, so a link is only ever drawn for someone who can open it. Hiding a link is
 * not access control: the routes, actions and RPCs enforce the rules themselves.
 */
export async function resolveExtraNav(session: SessionContext): Promise<ExtraNavAccess> {
  // Cheap role check first so only admins / the owner cost a database round trip.
  if (!session.isPlatformOwner && session.activeRole !== "organisation_admin") {
    return { profitability: false };
  }
  const access = await resolveProfitabilityAccess(session);
  return { profitability: access.status === "ok" };
}
