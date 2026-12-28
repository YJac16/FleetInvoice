"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { loadPlatformOrgDetail, resolvePlatformAccess, type PlatformOrgDetail } from "@/lib/platform/server";

export type PlatformActionResult = { ok: true } | { ok: false; error: string };

const reason = z.string().trim().min(5, "Give a reason (at least 5 characters).").max(500);

const planSchema = z.object({
  organisationId: z.string().uuid(),
  planCode: z.enum(["starter", "growth", "scale"]),
  reason,
});

const flagSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]{2,63}$/),
  organisationId: z.string().uuid().nullable(),
  /** null with an organisation clears that organisation's override. */
  enabled: z.boolean().nullable(),
  reason,
});

const MESSAGES: Record<string, string> = {
  plan_unchanged: "That organisation is already on this plan.",
  reason_required: "Give a reason (at least 5 characters).",
  organisation_not_found: "Organisation not found.",
  flag_not_found: "Feature flag not found.",
  enabled_required: "Choose on or off.",
};

function failure(message: string, code?: string): PlatformActionResult {
  if (code === "42501") return { ok: false, error: "Not allowed." };
  return { ok: false, error: MESSAGES[message] ?? "Could not save the change." };
}

/** Audited plan switch. Platform owner only: checked here and inside platform_set_org_plan. */
export async function setOrgPlanAction(input: unknown): Promise<PlatformActionResult> {
  const access = await resolvePlatformAccess();
  if (access.status !== "ok") return { ok: false, error: "Not allowed." };

  const parsed = planSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid request." };

  const { error } = await access.supabase.rpc("platform_set_org_plan", {
    p_organisation_id: parsed.data.organisationId,
    p_plan_code: parsed.data.planCode,
    p_reason: parsed.data.reason,
  });
  if (error) return failure(error.message, error.code);
  revalidatePath("/platform");
  return { ok: true };
}

/** Audited flag change. The one and only editor for platform feature flags. */
export async function setFeatureFlagAction(input: unknown): Promise<PlatformActionResult> {
  const access = await resolvePlatformAccess();
  if (access.status !== "ok") return { ok: false, error: "Not allowed." };

  const parsed = flagSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid request." };

  const { error } = await access.supabase.rpc("platform_set_feature_flag", {
    p_key: parsed.data.key,
    p_organisation_id: parsed.data.organisationId,
    p_enabled: parsed.data.enabled,
    p_reason: parsed.data.reason,
  });
  if (error) return failure(error.message, error.code);
  revalidatePath("/platform");
  return { ok: true };
}

export type OrgDetailResult = { ok: true; data: PlatformOrgDetail } | { ok: false; error: string };

/** Org Detail drawer data. Platform owner only: checked here and inside platform_org_detail. */
export async function getOrgDetailAction(organisationId: unknown): Promise<OrgDetailResult> {
  const access = await resolvePlatformAccess();
  if (access.status !== "ok") return { ok: false, error: "Not allowed." };
  const id = z.string().uuid().safeParse(organisationId);
  if (!id.success) return { ok: false, error: "Invalid organisation." };
  try {
    return { ok: true, data: await loadPlatformOrgDetail(access.supabase, id.data) };
  } catch {
    return { ok: false, error: "Could not load this organisation." };
  }
}
