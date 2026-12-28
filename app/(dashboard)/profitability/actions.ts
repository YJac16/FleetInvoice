"use server";

import { revalidatePath } from "next/cache";

import { payConfigInputSchema } from "@/lib/profitability/pay-schema";
import { resolveProfitabilityAccess } from "@/lib/profitability/server";

export type SaveResult = { ok: true } | { ok: false; error: string };

/**
 * Saves a driver's pay mode (or the organisation default when driverId is null).
 * The organisation comes from the session, never from the request; access is checked
 * here (role + Scale plan) and again inside profitability_set_driver_pay.
 */
export async function savePayConfigAction(input: unknown): Promise<SaveResult> {
  const access = await resolveProfitabilityAccess();
  if (access.status !== "ok") return { ok: false, error: "Not allowed." };

  const parsed = payConfigInputSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid pay settings." };
  }
  const v = parsed.data;

  const { error } = await access.supabase.rpc("profitability_set_driver_pay", {
    p_organisation_id: access.organisationId,
    p_driver_id: v.driverId,
    p_mode: v.mode,
    p_per_trip_amount: v.mode === "per_trip" ? v.perTripAmount ?? null : null,
    p_percent_revenue: v.mode === "percent_revenue" ? v.percentRevenue ?? null : null,
    p_flat_period_amount: v.mode === "flat_period" ? v.flatPeriodAmount ?? null : null,
  });
  if (error) {
    return { ok: false, error: error.code === "42501" ? "Not allowed." : "Could not save pay settings." };
  }
  revalidatePath("/profitability");
  return { ok: true };
}
