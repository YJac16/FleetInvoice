import { randomUUID } from "node:crypto";

import { NextResponse } from "next/server";

import { createServiceClient } from "@/lib/supabase/admin";
import { callerHash, lookupCheckin } from "@/lib/rental/public";
import { hashToken, isPlausibleToken } from "@/lib/rental/token";

export const dynamic = "force-dynamic";

const TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const MAX = 10 * 1024 * 1024;
const KINDS = ["dash_odometer", "selfie", "exterior", "damage", "payment_proof"] as const;

const neutral = () => NextResponse.json({ status: "invalid" }, { status: 404, headers: { "Cache-Control": "no-store" } });

/**
 * Public check-in submit. The token is checked first (service-role-only RPC), photos are uploaded
 * server-side to the private bucket under the check-in's own folder, then the submit RPC validates
 * everything again and locks the link. Bad tokens get one neutral answer and are rate limited.
 */
export async function POST(req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (!isPlausibleToken(token)) {
    await lookupCheckin(token); // counts as a bad attempt
    return neutral();
  }
  const info = await lookupCheckin(token);
  if (info.status === "locked") return NextResponse.json({ status: "locked" }, { status: 409 });
  if (info.status !== "ok") return neutral();

  const svc = createServiceClient();
  if (!svc) return NextResponse.json({ status: "error" }, { status: 503 });

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ status: "bad_request" }, { status: 400 });
  }
  const checkinId = randomUUID();
  const photos: { kind: string; path: string; taken_at: string }[] = [];
  for (const kind of KINDS) {
    const f = form.get(kind);
    if (!(f instanceof File) || f.size === 0) continue;
    const ext = TYPES[f.type];
    if (!ext || f.size > MAX) return NextResponse.json({ status: "bad_request", error: "invalid_photo" }, { status: 400 });
    const path = `${info.organisation_id}/checkins/${checkinId}/${kind}.${ext}`;
    const { error } = await svc.storage.from("rental-files").upload(path, f, { contentType: f.type, upsert: false });
    if (error) return NextResponse.json({ status: "error" }, { status: 500 });
    photos.push({ kind, path, taken_at: new Date().toISOString() });
  }

  const payload = {
    checkin_id: checkinId,
    odometer: Number(form.get("odometer")),
    issues: form.getAll("issues").map(String),
    notes: String(form.get("notes") ?? "").slice(0, 1000),
    photos,
    payment: Number(form.get("payment_amount")) > 0 ? { amount: Number(form.get("payment_amount")), reference: String(form.get("payment_reference") ?? "").slice(0, 80) } : null,
  };
  const { data, error } = await svc.rpc("rental_public_checkin_submit", {
    p_token_hash: hashToken(token), p_ip_hash: await callerHash(), p_payload: payload,
  });
  if (error || !data) {
    // Remove files of a rejected submission.
    if (photos.length) await svc.storage.from("rental-files").remove(photos.map((p) => p.path));
    return NextResponse.json({ status: "error" }, { status: 500 });
  }
  const res = data as { status: string; error?: string; flagged?: boolean };
  if (res.status !== "ok") {
    if (photos.length) await svc.storage.from("rental-files").remove(photos.map((p) => p.path));
    return NextResponse.json(res.status === "invalid" ? { status: "invalid" } : res, { status: res.status === "bad_request" ? 400 : res.status === "locked" ? 409 : 404 });
  }
  return NextResponse.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
}
