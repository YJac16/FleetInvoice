"use server";

import { revalidatePath } from "next/cache";

import { z } from "zod";

import { costItemInputSchema, faultInputSchema } from "@/lib/profitability/cost-schema";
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

const GENERIC = "Could not save. Please try again.";

/** Adds or edits a finance, insurance or custom cost for one vehicle. Re-checked in the RPC. */
export async function saveCostItemAction(input: unknown): Promise<SaveResult> {
  const access = await resolveProfitabilityAccess();
  if (access.status !== "ok") return { ok: false, error: "Not allowed." };

  const parsed = costItemInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid cost." };
  const v = parsed.data;

  const { error } = await access.supabase.rpc("profitability_save_cost_item", {
    p_organisation_id: access.organisationId,
    p_id: v.id ?? null,
    p_vehicle_id: v.vehicleId,
    p_kind: v.kind,
    p_name: v.name ?? "",
    p_frequency: v.kind === "custom" ? v.frequency : "monthly",
    p_amount: v.amount,
    p_start_date: v.startDate ?? null,
    p_end_date: v.kind === "custom" && v.frequency === "once_off" ? null : v.endDate ?? null,
  });
  if (error) return { ok: false, error: error.code === "42501" ? "Not allowed." : GENERIC };
  revalidatePath("/profitability");
  revalidatePath("/dashboard");
  return { ok: true };
}

export async function deleteCostItemAction(id: unknown): Promise<SaveResult> {
  const access = await resolveProfitabilityAccess();
  if (access.status !== "ok") return { ok: false, error: "Not allowed." };
  const parsed = z.string().uuid().safeParse(id);
  if (!parsed.success) return { ok: false, error: "Invalid cost." };
  const { error } = await access.supabase.rpc("profitability_delete_cost_item", {
    p_organisation_id: access.organisationId,
    p_id: parsed.data,
  });
  if (error) return { ok: false, error: error.code === "42501" ? "Not allowed." : GENERIC };
  revalidatePath("/profitability");
  revalidatePath("/dashboard");
  return { ok: true };
}

/** Admin-set "driver at fault" for an accident (yes / no / unknown). */
export async function setIncidentFaultAction(input: unknown): Promise<SaveResult> {
  const access = await resolveProfitabilityAccess();
  if (access.status !== "ok") return { ok: false, error: "Not allowed." };
  const parsed = faultInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Invalid fault value." };
  const { error } = await access.supabase.rpc("profitability_set_incident_fault", {
    p_organisation_id: access.organisationId,
    p_incident_id: parsed.data.incidentId,
    p_value: parsed.data.value,
  });
  if (error) return { ok: false, error: error.code === "42501" ? "Not allowed." : GENERIC };
  revalidatePath("/profitability");
  revalidatePath("/dashboard");
  return { ok: true };
}
