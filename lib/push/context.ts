import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import type { SupabaseClient, User } from "@supabase/supabase-js";

import { ORG_COOKIE_NAME } from "@/lib/constants";
import { isSupabaseConfigured } from "@/lib/env";
import { createClient } from "@/lib/supabase/server";

export type PushContext = { supabase: SupabaseClient; user: User; organisationId: string };

export function notConfigured() {
  return NextResponse.json({ configured: false });
}

/** Signed-in user plus their active organisation (cookie if it is a membership, else first). */
export async function getPushContext(): Promise<PushContext | NextResponse> {
  if (!isSupabaseConfigured()) return NextResponse.json({ error: "Unavailable" }, { status: 503 });
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorised" }, { status: 401 });

  const { data: rows } = await supabase
    .from("organisation_members")
    .select("organisation_id")
    .eq("user_id", user.id)
    .is("deleted_at", null)
    .eq("status", "active");
  const ids = (rows ?? []).map((r: { organisation_id: string }) => r.organisation_id);
  const cookieOrg = (await cookies()).get(ORG_COOKIE_NAME)?.value ?? null;
  const organisationId = ids.find((id) => id === cookieOrg) ?? ids[0] ?? null;
  if (!organisationId) return NextResponse.json({ error: "No active organisation" }, { status: 403 });
  return { supabase, user, organisationId };
}

export function isContext(v: PushContext | NextResponse): v is PushContext {
  return !(v instanceof NextResponse);
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}
