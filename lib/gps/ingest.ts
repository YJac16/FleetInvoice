import type { SupabaseClient } from "@supabase/supabase-js";

import { isMissingRpcError } from "@/features/trips/lib/waybill-billing-readiness";
import { HIDDEN_MODULE_JOBS_ENABLED } from "@/lib/hidden-routes";

/**
 * GPS ingest (GO.md 7.4): ingest always runs; geofence events and geofence
 * alerts only when HIDDEN_MODULE_JOBS_ENABLED (false in the GoOps v2 hide
 * package). 00112 adds p_detect_geofences; until it is applied the RPC only
 * has the 2-arg form (PGRST202 / 42883), so retry without the switch.
 */
export async function rpcIngestGpsPoints(
  supabase: Pick<SupabaseClient, "rpc">,
  organisationId: string,
  points: unknown[]
): Promise<{ data: unknown; error: unknown }> {
  const first = await supabase.rpc("ingest_gps_points", {
    p_organisation_id: organisationId,
    p_points: points,
    p_detect_geofences: HIDDEN_MODULE_JOBS_ENABLED,
  });
  if (!first.error || !isMissingRpcError(first.error)) return first;
  return supabase.rpc("ingest_gps_points", {
    p_organisation_id: organisationId,
    p_points: points,
  });
}
