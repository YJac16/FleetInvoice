import { NextResponse } from "next/server";

import { isPushUnavailableError } from "@/lib/push/db-errors";
import { getPushContext, isContext, notConfigured, readJson } from "@/lib/push/context";
import { allowTestPush } from "@/lib/push/rate-limit";
import { isPushSendConfigured, sendPush } from "@/lib/push/send";
import { isValidEndpoint } from "@/lib/push/validate";
import { createServiceClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Sends one fixed test notification to the caller's own enabled device matching `endpoint`. */
export async function POST(request: Request) {
  const ctx = await getPushContext();
  if (!isContext(ctx)) return ctx;
  const body = (await readJson(request)) as { endpoint?: unknown } | null;
  if (!isValidEndpoint(body?.endpoint)) return NextResponse.json({ error: "Invalid endpoint" }, { status: 400 });
  if (!isPushSendConfigured()) return NextResponse.json({ configured: false, sending: false }, { status: 503 });
  if (!allowTestPush(ctx.user.id)) {
    return NextResponse.json({ error: "Wait a few seconds before sending another test." }, { status: 429 });
  }

  // Keys are read server-side only, filtered to the caller's own enabled row for this endpoint.
  const reader = createServiceClient() ?? ctx.supabase;
  const { data, error } = await reader
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth, failure_count")
    .eq("user_id", ctx.user.id)
    .eq("endpoint", body!.endpoint)
    .eq("enabled", true)
    .maybeSingle();
  if (error) {
    if (isPushUnavailableError(error)) return notConfigured();
    return NextResponse.json({ error: "Could not find this device" }, { status: 400 });
  }
  if (!data) return NextResponse.json({ error: "Device not found or switched off" }, { status: 404 });

  const result = await sendPush(data, {
    title: "GoOps",
    body: "GoOps test: phone notifications are on.",
    url: "/",
    tag: "goops-test",
  });
  if (result === "sent") return NextResponse.json({ configured: true, ok: true });
  if (result === "removed") return NextResponse.json({ error: "This device is no longer registered. Enable notifications again." }, { status: 410 });
  return NextResponse.json({ error: "Could not send the test right now." }, { status: 502 });
}
