import { NextResponse } from "next/server";

import { isPushUnavailableError } from "@/lib/push/db-errors";
import { getPushContext, isContext, notConfigured, readJson } from "@/lib/push/context";
import { validateSubscribeBody } from "@/lib/push/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const ctx = await getPushContext();
  if (!isContext(ctx)) return ctx;
  const parsed = validateSubscribeBody(await readJson(request));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { endpoint, p256dh, auth, deviceLabel } = parsed.value;

  const { data, error } = await ctx.supabase.rpc("push_register_device", {
    p_organisation_id: ctx.organisationId,
    p_endpoint: endpoint,
    p_p256dh: p256dh,
    p_auth: auth,
    p_user_agent: (request.headers.get("user-agent") ?? "").slice(0, 300) || null,
    p_device_label: deviceLabel,
  });
  if (error) {
    if (isPushUnavailableError(error)) return notConfigured();
    return NextResponse.json({ error: "Could not save this device" }, { status: 400 });
  }
  return NextResponse.json({ configured: true, ok: true, id: typeof data === "string" ? data : null });
}
