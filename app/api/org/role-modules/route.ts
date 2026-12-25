import { NextResponse } from "next/server";

import { roleDisabledModules } from "@/lib/auth/role-modules";
import { getSessionUserId } from "@/lib/auth/module-access";
import { createServiceClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * Modules switched off for the signed-in user's own role(s) in an org (feature_role_modules).
 * Only describes the caller's own access, so any active member may ask. Empty when the flag is off.
 */
export async function GET(request: Request) {
  const organisationId = new URL(request.url).searchParams.get("organisationId");
  const userId = await getSessionUserId();
  const none = () => NextResponse.json({ disabled: [] }, { headers: { "Cache-Control": "no-store" } });
  if (!userId || !organisationId) return none();
  const admin = createServiceClient();
  if (!admin) return none();
  const { data } = await admin
    .from("organisation_members")
    .select("role")
    .eq("organisation_id", organisationId)
    .eq("user_id", userId)
    .eq("status", "active");
  const roles = (data ?? []).map((m: { role: string }) => String(m.role));
  if (roles.length === 0) return none();
  const disabled = await roleDisabledModules(admin, organisationId, roles);
  return NextResponse.json({ disabled }, { headers: { "Cache-Control": "no-store" } });
}
