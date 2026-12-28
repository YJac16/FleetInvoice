import { NextResponse } from "next/server";

import { guardPlatformApi, loadPlatformOverview } from "@/lib/platform/server";

export const dynamic = "force-dynamic";

/** GET /api/platform/overview: platform_owner only (401 not signed in, 404 for everyone else). */
export async function GET() {
  const gate = await guardPlatformApi();
  if (!gate.ok) return gate.response;
  try {
    const data = await loadPlatformOverview(gate.access.supabase);
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Could not load overview" }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
