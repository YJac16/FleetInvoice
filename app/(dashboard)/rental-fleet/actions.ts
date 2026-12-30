"use server";

import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { createServiceClient } from "@/lib/supabase/admin";
import { checkinMessage, whatsappShareUrl, weekStart, sastNow } from "@/lib/rental/logic";
import { hashToken, newCheckinToken } from "@/lib/rental/token";
import { resolveRentalAccess } from "@/lib/rental/server";

export type ActionResult<T = unknown> = { ok: true; data?: T } | { ok: false; error: string };

/** Admin RPCs the UI may call. The organisation always comes from the session, never from the client. */
const ALLOWED = new Set([
  "rental_save_settings", "rental_set_fleet_label", "rental_save_vehicle_profile", "rental_set_vehicle_status",
  "rental_save_driver_profile", "rental_set_driver_status", "rental_save_compliance_item", "rental_save_insurance",
  "rental_save_agreement", "rental_sign_agreement", "rental_add_reduction", "rental_gate_check", "rental_record_handover",
  "rental_handover_compare", "rental_who_had_vehicle", "rental_generate_charges", "rental_add_charge",
  "rental_record_payment", "rental_confirm_payment", "rental_reject_payment", "rental_reallocate", "rental_review_cap",
  "rental_save_fine", "rental_set_fine_status", "rental_charge_fine", "rental_save_impound", "rental_save_deactivation",
  "rental_end_agreement", "rental_settle_deposit", "rental_collect_closed_debt", "rental_writeoff_closed_debt",
  "rental_revoke_checkin_token", "rental_review_checkin", "rental_acknowledge_checkin",
]);

const callSchema = z.object({ fn: z.string().max(60), args: z.record(z.string(), z.unknown()) });

export async function rentalCall(input: z.infer<typeof callSchema>): Promise<ActionResult> {
  const parsed = callSchema.safeParse(input);
  if (!parsed.success || !ALLOWED.has(parsed.data.fn)) return { ok: false, error: "Not allowed" };
  const access = await resolveRentalAccess();
  if (access.status !== "ok") return { ok: false, error: "Not allowed" };
  const { data, error } = await access.supabase.rpc(parsed.data.fn, { ...parsed.data.args, p_org: access.organisationId });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/rental-fleet", "layout");
  return { ok: true, data };
}

const ALLOWED_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf" };
const MAX_BYTES = 10 * 1024 * 1024;

/** Admin uploads (documents, proofs, handover photos): server-side via the service client; the bucket has no client write policy. */
export async function uploadRentalFile(formData: FormData): Promise<ActionResult<{ path: string }>> {
  const access = await resolveRentalAccess();
  if (access.status !== "ok") return { ok: false, error: "Not allowed" };
  const file = formData.get("file");
  const folder = String(formData.get("folder") ?? "documents").replace(/[^a-z0-9_-]/gi, "").slice(0, 40) || "documents";
  if (!(file instanceof File)) return { ok: false, error: "No file" };
  const ext = ALLOWED_TYPES[file.type];
  if (!ext) return { ok: false, error: "Only images or PDF" };
  if (file.size > MAX_BYTES) return { ok: false, error: "File is over 10 MB" };
  const svc = createServiceClient();
  if (!svc) return { ok: false, error: "Storage is not configured" };
  const path = `${access.organisationId}/${folder}/${randomUUID()}.${ext}`;
  const { error } = await svc.storage.from("rental-files").upload(path, file, { contentType: file.type, upsert: false });
  if (error) return { ok: false, error: "Upload failed" };
  return { ok: true, data: { path } };
}

/** Short-lived signed link for an admin to open a private file; the path must sit under their organisation. */
export async function rentalFileUrl(path: string): Promise<ActionResult<{ url: string }>> {
  const access = await resolveRentalAccess();
  if (access.status !== "ok") return { ok: false, error: "Not allowed" };
  if (!path.startsWith(`${access.organisationId}/`) || path.includes("..")) return { ok: false, error: "Not allowed" };
  const { data, error } = await access.supabase.storage.from("rental-files").createSignedUrl(path, 120);
  if (error || !data) return { ok: false, error: "Could not open file" };
  return { ok: true, data: { url: data.signedUrl } };
}

/** Creates a private check-in link for this week and returns the wa.me share URL. The plain token is never stored. */
export async function shareCheckin(input: { agreementId: string; driverId: string; origin: string }): Promise<ActionResult<{ waUrl: string; link: string }>> {
  const access = await resolveRentalAccess();
  if (access.status !== "ok") return { ok: false, error: "Not allowed" };
  const token = newCheckinToken();
  const week = weekStart(sastNow(new Date()).date);
  const { error } = await access.supabase.rpc("rental_create_checkin_token", {
    p_org: access.organisationId, p_agreement: input.agreementId, p_driver: input.driverId, p_week: week, p_token_hash: hashToken(token),
  });
  if (error) return { ok: false, error: error.message };
  const { data: d } = await access.supabase.from("drivers").select("full_name,phone").eq("id", input.driverId).maybeSingle();
  const link = `${input.origin.replace(/\/$/, "")}/check-in/${token}`;
  const waUrl = whatsappShareUrl(d?.phone as string | null, checkinMessage(String(d?.full_name ?? "").split(" ")[0] || "there", link));
  return { ok: true, data: { waUrl, link } };
}
