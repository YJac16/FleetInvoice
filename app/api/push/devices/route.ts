import { NextResponse } from "next/server";

import { isPushUnavailableError } from "@/lib/push/db-errors";
import { getPushContext, isContext, notConfigured, readJson } from "@/lib/push/context";
import { cleanLabel } from "@/lib/push/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Own devices only. p256dh and auth are never selected, so they cannot be returned. */
export async function GET() {
  const ctx = await getPushContext();
  if (!isContext(ctx)) return ctx;
  const { data, error } = await ctx.supabase
    .from("push_subscriptions")
    .select("id, endpoint, device_label, enabled, created_at, last_success_at")
    .eq("user_id", ctx.user.id)
    .order("created_at", { ascending: false });
  if (error) {
    if (isPushUnavailableError(error)) return notConfigured();
    return NextResponse.json({ error: "Could not load devices" }, { status: 400 });
  }
  return NextResponse.json({ configured: true, devices: data ?? [] });
}

export async function PATCH(request: Request) {
  const ctx = await getPushContext();
  if (!isContext(ctx)) return ctx;
  const body = (await readJson(request)) as { id?: unknown; enabled?: unknown; device_label?: unknown } | null;
  if (!body || typeof body.id !== "string" || !UUID.test(body.id)) {
    return NextResponse.json({ error: "Invalid id" }, { status: 400 });
  }
  if (typeof body.enabled === "boolean") {
    const { error } = await ctx.supabase.rpc("push_set_device_enabled", { p_id: body.id, p_enabled: body.enabled });
    if (error) {
      if (isPushUnavailableError(error)) return notConfigured();
      return NextResponse.json({ error: "Could not update this device" }, { status: 400 });
    }
    return NextResponse.json({ configured: true, ok: true });
  }
  if (typeof body.device_label === "string") {
    const label = cleanLabel(body.device_label);
    if (!label) return NextResponse.json({ error: "Invalid label" }, { status: 400 });
    const { error } = await ctx.supabase
      .from("push_subscriptions")
      .update({ device_label: label })
      .eq("id", body.id)
      .eq("user_id", ctx.user.id);
    if (error) {
      if (isPushUnavailableError(error)) return notConfigured();
      return NextResponse.json({ error: "Could not rename this device" }, { status: 400 });
    }
    return NextResponse.json({ configured: true, ok: true });
  }
  return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
}
