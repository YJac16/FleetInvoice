import { NextResponse } from "next/server";

import { getPushContext, isContext } from "@/lib/push/context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const ctx = await getPushContext();
  if (!isContext(ctx)) return ctx;
  const key = process.env.NEXT_PUBLIC_WEB_PUSH_PUBLIC_KEY?.trim();
  if (!key) return NextResponse.json({ configured: false }, { status: 503 });
  return NextResponse.json({ configured: true, publicKey: key });
}
