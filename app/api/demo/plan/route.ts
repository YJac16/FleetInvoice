import { revalidatePath } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";

import { assertBillingManageAccess } from "@/lib/auth/billing-access";
import { DEMO_ORG_SLUG, isDemoEmail } from "@/lib/demo/accounts";
import { isDemoEnabled } from "@/lib/demo/guard";
import { demoSwitchRateLimited } from "@/lib/demo/rate-limit";
import { DEMO_PLAN_CODES, isDemoPlanCode } from "@/lib/demo/plans";
import { createServiceClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

function notFound() {
  return NextResponse.json({ error: "Not found" }, { status: 404 });
}

/**
 * DEMO ONLY. Moves the demo organisation to Starter, Growth or Scale so every
 * tier can be tried without a payment provider. Same guard as
 * /api/demo/switch: 404 (and zero DB access) wherever isDemoEnabled() is off,
 * i.e. live. Beyond the guard: signed-in demo account, and organisation admin
 * of the demo org or platform owner. Only the demo org is ever touched.
 */
export async function POST(request: NextRequest) {
  if (!isDemoEnabled()) return notFound();

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }
  if (!isDemoEmail(user.email)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  let body: unknown = null;
  try {
    body = await request.json();
  } catch {
    body = null;
  }
  const plan = body && typeof body === "object" ? (body as { plan?: unknown }).plan : null;
  if (!isDemoPlanCode(plan)) {
    return NextResponse.json(
      { error: `plan must be one of: ${DEMO_PLAN_CODES.join(", ")}` },
      { status: 400 }
    );
  }

  if (demoSwitchRateLimited(`plan:${user.id}`)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const admin = createServiceClient();
  if (!admin) {
    return NextResponse.json({ error: "Demo not configured" }, { status: 500 });
  }

  const { data: org } = await admin
    .from("organisations")
    .select("id")
    .eq("slug", DEMO_ORG_SLUG)
    .maybeSingle();
  const orgId = (org as { id?: string } | null)?.id;
  if (!orgId) {
    return NextResponse.json({ error: "Demo not configured" }, { status: 500 });
  }

  try {
    await assertBillingManageAccess(supabase, orgId);
  } catch {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { data: planRow } = await admin
    .from("plans")
    .select("id")
    .eq("code", plan)
    .eq("is_active", true)
    .maybeSingle();
  const planId = (planRow as { id?: string } | null)?.id;
  if (!planId) {
    return NextResponse.json({ error: "Plan not found" }, { status: 404 });
  }

  const { error } = await admin.from("subscriptions").upsert(
    {
      organisation_id: orgId,
      plan_id: planId,
      status: "active",
      updated_at: new Date().toISOString(),
    },
    { onConflict: "organisation_id" }
  );
  if (error) {
    return NextResponse.json({ error: "Plan change failed" }, { status: 500 });
  }

  // Sidebar, module guards and vehicle-cap nudges are all server-rendered from
  // the entitlements, so drop the cached layout tree.
  revalidatePath("/", "layout");

  return NextResponse.json({ ok: true, plan });
}
