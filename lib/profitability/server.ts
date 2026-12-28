import "server-only";

import { notFound, redirect } from "next/navigation";
import { NextResponse } from "next/server";

import { getSessionContext } from "@/lib/auth/session";
import {
  evaluateProfitability,
  type DateRange,
  type EvaluationResult,
  type PayConfig,
} from "@/lib/profitability/engine";
import {
  mapRpcRow,
  splitPayConfigs,
  type PayConfigRow,
  type ProfitabilityRpcRow,
} from "@/lib/profitability/mappers";
import { createClient } from "@/lib/supabase/server";
import type { SessionContext } from "@/types";

type ServerSupabase = Awaited<ReturnType<typeof createClient>>;

export type ProfitabilityAccess =
  | { status: "ok"; session: SessionContext; organisationId: string; supabase: ServerSupabase }
  | { status: "unauthenticated" }
  | { status: "forbidden" };

/**
 * The one server-side gate for Profitability (pages, server actions, API routes).
 * The organisation always comes from the session, never from the request.
 *
 *  1. signed in
 *  2. role: organisation_admin of the active org, or platform_owner (cheap, no DB)
 *  3. database: profitability_access(org) = same role rule AND plan = 'scale'
 *     AND the profitability_module flag is on. Any error fails closed.
 *
 * Every data RPC and RLS policy re-checks profitability_access, so this is one of
 * two independent layers, not the only one.
 */
export async function resolveProfitabilityAccess(
  resolvedSession?: SessionContext | null
): Promise<ProfitabilityAccess> {
  let session: SessionContext | null;
  try {
    session = resolvedSession ?? (await getSessionContext());
  } catch {
    return { status: "forbidden" };
  }
  if (!session) return { status: "unauthenticated" };

  const organisationId = session.activeOrganisationId;
  if (!organisationId) return { status: "forbidden" };
  if (!session.isPlatformOwner && session.activeRole !== "organisation_admin") {
    return { status: "forbidden" };
  }

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("profitability_access", {
      p_org: organisationId,
    });
    if (error || data !== true) return { status: "forbidden" };
    return { status: "ok", session, organisationId, supabase };
  } catch {
    return { status: "forbidden" };
  }
}

/** Pages / layouts: no session -> /login, anything not allowed -> 404 (nothing is disclosed). */
export async function guardProfitabilityPage(
  resolvedSession?: SessionContext | null
): Promise<Extract<ProfitabilityAccess, { status: "ok" }>> {
  const access = await resolveProfitabilityAccess(resolvedSession);
  if (access.status === "unauthenticated") redirect("/login");
  if (access.status !== "ok") notFound();
  return access;
}

/** API routes: 401 not signed in, 403 not allowed. Never caches. */
export async function guardProfitabilityApi(): Promise<
  { ok: true; access: Extract<ProfitabilityAccess, { status: "ok" }> } | { ok: false; response: NextResponse }
> {
  const access = await resolveProfitabilityAccess();
  if (access.status === "ok") return { ok: true, access };
  const unauth = access.status === "unauthenticated";
  const response = NextResponse.json(
    { error: unauth ? "Not signed in" : "Forbidden" },
    { status: unauth ? 401 : 403 }
  );
  response.headers.set("Cache-Control", "no-store");
  return { ok: false, response };
}

export type ProfitabilityData = {
  evaluation: EvaluationResult;
  includeDrafts: boolean;
  orgDefault: PayConfig | null;
  overrides: Record<string, PayConfig>;
  /** Every active driver, so pay can be set before they have any trips. */
  drivers: { id: string; name: string }[];
};

/**
 * Loads and evaluates one range. Runs only after a successful gate: the RPC re-checks
 * access in the database and the pay-config / driver reads go through RLS as the user.
 */
export async function loadProfitability(
  access: Extract<ProfitabilityAccess, { status: "ok" }>,
  range: DateRange,
  includeDrafts: boolean
): Promise<ProfitabilityData> {
  const { supabase, organisationId } = access;

  const [rowsRes, payRes, driversRes] = await Promise.all([
    supabase.rpc("profitability_rows", {
      p_organisation_id: organisationId,
      p_from: range.from,
      p_to: range.to,
      p_include_drafts: includeDrafts,
    }),
    supabase
      .from("driver_pay_configs")
      .select("driver_id, pay_mode, per_trip_amount, percent_revenue, flat_period_amount")
      .eq("organisation_id", organisationId),
    supabase
      .from("drivers")
      .select("id, full_name")
      .eq("organisation_id", organisationId)
      .eq("status", "active")
      .is("deleted_at", null)
      .order("full_name"),
  ]);

  if (rowsRes.error) throw new Error(rowsRes.error.message);
  if (payRes.error) throw new Error(payRes.error.message);
  if (driversRes.error) throw new Error(driversRes.error.message);

  const { orgDefault, overrides } = splitPayConfigs((payRes.data ?? []) as PayConfigRow[]);
  const evaluation = evaluateProfitability({
    rows: ((rowsRes.data ?? []) as ProfitabilityRpcRow[]).map(mapRpcRow),
    range,
    payOverrides: overrides,
    orgDefault,
  });

  return {
    evaluation,
    includeDrafts,
    orgDefault,
    overrides,
    drivers: ((driversRes.data ?? []) as { id: string; full_name: string }[]).map((d) => ({
      id: d.id,
      name: d.full_name,
    })),
  };
}
