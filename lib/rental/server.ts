import "server-only";

import { notFound, redirect } from "next/navigation";

import { getSessionContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { SessionContext } from "@/types";

type ServerSupabase = Awaited<ReturnType<typeof createClient>>;

export type RentalAccess =
  | { status: "ok"; session: SessionContext; organisationId: string; supabase: ServerSupabase }
  | { status: "unauthenticated" }
  | { status: "forbidden" };

/**
 * The one server gate for Rental fleet (pages, actions, nav): signed in, admin of the active
 * org or platform owner (cheap, no DB), then rental_access(org) = same role rule AND Scale plan
 * AND the rental_fleet_module flag. Any error fails closed. RPCs and RLS re-check it.
 */
export async function resolveRentalAccess(resolvedSession?: SessionContext | null): Promise<RentalAccess> {
  let session: SessionContext | null;
  try {
    session = resolvedSession ?? (await getSessionContext());
  } catch {
    return { status: "forbidden" };
  }
  if (!session) return { status: "unauthenticated" };
  const organisationId = session.activeOrganisationId;
  if (!organisationId) return { status: "forbidden" };
  if (!session.isPlatformOwner && session.activeRole !== "organisation_admin") return { status: "forbidden" };
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("rental_access", { p_org: organisationId });
    if (error || data !== true) return { status: "forbidden" };
    return { status: "ok", session, organisationId, supabase };
  } catch {
    return { status: "forbidden" };
  }
}

export async function guardRentalPage(resolvedSession?: SessionContext | null) {
  const access = await resolveRentalAccess(resolvedSession);
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status !== "ok") notFound();
  return access;
}
