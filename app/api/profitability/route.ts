import { NextResponse, type NextRequest } from "next/server";

import { isRangePreset, resolveRange, todayInSast } from "@/lib/profitability/engine";
import { guardProfitabilityApi, loadProfitability } from "@/lib/profitability/server";

export const dynamic = "force-dynamic";

/**
 * GET /api/profitability?preset=monthly|weekly|daily|custom&from=&to=&drafts=1
 * 401 not signed in, 403 unless organisation_admin / platform_owner on a Scale organisation.
 */
export async function GET(request: NextRequest) {
  const gate = await guardProfitabilityApi();
  if (!gate.ok) return gate.response;

  const q = request.nextUrl.searchParams;
  const presetParam = q.get("preset");
  const preset = isRangePreset(presetParam) ? presetParam : "monthly";
  const range = resolveRange(preset, todayInSast(), { from: q.get("from"), to: q.get("to") });

  try {
    const data = await loadProfitability(gate.access, range, q.get("drafts") === "1");
    return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "Could not load profitability" }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
