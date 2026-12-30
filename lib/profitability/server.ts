import "server-only";

import { notFound, redirect } from "next/navigation";
import { NextResponse } from "next/server";

import { getSessionContext } from "@/lib/auth/session";
import {
  monthToDateRange,
  driverPayByVehicle,
  evaluateProfitability,
  evaluateVehicles,
  todayInSast,
  type CostItem,
  type DateRange,
  type EvaluationResult,
  type IncidentRow,
  type PayConfig,
  type VehicleEvaluation,
} from "@/lib/profitability/engine";
import { pickCardVehicles, type CardPick } from "@/lib/profitability/card";
import {
  mapCostItem,
  mapIncident,
  mapRpcRow,
  mapVehicleRow,
  splitPayConfigs,
  type CostItemRow,
  type IncidentRpcRow,
  type PayConfigRow,
  type ProfitabilityRpcRow,
  type VehicleRpcRow,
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
  /** Per-vehicle view: every active vehicle, with all cost lines. */
  vehicles: VehicleEvaluation;
  /** Every cost item of the organisation (for the editor, not only those in the range). */
  costItems: CostItem[];
  /** Accidents in the range, for the fault editor. */
  incidents: IncidentRow[];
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

  const rpcArgs = { p_organisation_id: organisationId, p_from: range.from, p_to: range.to };
  const [rowsRes, payRes, driversRes, vehicleRes, itemsRes, incidentsRes] = await Promise.all([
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
      .eq("fleet_label", "staff_travel")
      .is("deleted_at", null)
      .order("full_name"),
    supabase.rpc("profitability_vehicle_rows", { ...rpcArgs, p_include_drafts: includeDrafts }),
    supabase
      .from("vehicle_cost_items")
      .select("id, vehicle_id, kind, name, frequency, amount, start_date, end_date")
      .eq("organisation_id", organisationId)
      .order("created_at"),
    supabase.rpc("profitability_incidents", rpcArgs),
  ]);

  if (rowsRes.error) throw new Error(rowsRes.error.message);
  if (payRes.error) throw new Error(payRes.error.message);
  if (driversRes.error) throw new Error(driversRes.error.message);
  if (vehicleRes.error) throw new Error(vehicleRes.error.message);
  if (itemsRes.error) throw new Error(itemsRes.error.message);
  if (incidentsRes.error) throw new Error(incidentsRes.error.message);

  const { orgDefault, overrides } = splitPayConfigs((payRes.data ?? []) as PayConfigRow[]);
  const costItems = ((itemsRes.data ?? []) as CostItemRow[]).map(mapCostItem);
  const incidents = ((incidentsRes.data ?? []) as IncidentRpcRow[]).map(mapIncident);
  const evaluation = evaluateProfitability({
    rows: ((rowsRes.data ?? []) as ProfitabilityRpcRow[]).map(mapRpcRow),
    range,
    incidents,
    payOverrides: overrides,
    orgDefault,
  });
  const vehicles = evaluateVehicles({
    vehicles: ((vehicleRes.data ?? []) as VehicleRpcRow[]).map(mapVehicleRow),
    items: costItems,
    incidents,
    driverPay: driverPayByVehicle(evaluation.rows),
    range,
  });

  return {
    evaluation,
    vehicles,
    costItems,
    incidents,
    includeDrafts,
    orgDefault,
    overrides,
    drivers: ((driversRes.data ?? []) as { id: string; full_name: string }[]).map((d) => ({
      id: d.id,
      name: d.full_name,
    })),
  };
}

export type DashboardProfitabilityCard = {
  /** Month to date: the 1st through today (SAST). The card links to /profitability with this exact range. */
  range: DateRange;
  summary: VehicleEvaluation["summary"];
  vehicles: CardPick;
};

/**
 * Data for the /dashboard Profitability card: the current month to date (SAST), drawn from
 * the same loadProfitability() as the full page (same range, so the totals match). Same gate
 * (Scale + organisation admin / platform owner). Returns null for anyone else and on any
 * error: it must never slow down or break the dashboard.
 */
export async function getDashboardProfitability(
  resolvedSession?: SessionContext | null
): Promise<DashboardProfitabilityCard | null> {
  try {
    const access = await resolveProfitabilityAccess(resolvedSession);
    if (access.status !== "ok") return null;
    const range = monthToDateRange(todayInSast());
    const data = await loadProfitability(access, range, false);
    return {
      range,
      summary: data.vehicles.summary,
      vehicles: pickCardVehicles(
        data.vehicles.rows.map((v) => ({
          id: v.vehicleId,
          name: v.vehicleName,
          registration: v.vehicleRegistration,
          profit: v.profit,
          revenue: v.revenue,
          totalCosts: v.totalCosts,
        }))
      ),
    };
  } catch {
    return null;
  }
}
