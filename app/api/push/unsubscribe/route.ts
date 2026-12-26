import { NextResponse } from "next/server";

import { isPushUnavailableError } from "@/lib/push/db-errors";
import { getPushContext, isContext, notConfigured, readJson } from "@/lib/push/context";
import { isValidEndpoint } from "@/lib/push/validate";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const ctx = await getPushContext();
  if (!isContext(ctx)) return ctx;
  const body = (await readJson(request)) as { endpoint?: unknown } | null;
  if (!isValidEndpoint(body?.endpoint)) return NextResponse.json({ error: "Invalid endpoint" }, { status: 400 });
  const { error } = await ctx.supabase.rpc("push_remove_device", { p_endpoint: body!.endpoint });
  if (error) {
    if (isPushUnavailableError(error)) return notConfigured();
    return NextResponse.json({ error: "Could not remove this device" }, { status: 400 });
  }
  return NextResponse.json({ configured: true, ok: true });
}
