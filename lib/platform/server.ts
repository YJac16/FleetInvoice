import "server-only";

import { notFound, redirect } from "next/navigation";
import { NextResponse } from "next/server";

import { getSessionContext } from "@/lib/auth/session";
import { canAccessPlatform } from "@/lib/profitability/access";
import { createClient } from "@/lib/supabase/server";
import type { SessionContext } from "@/types";

type ServerSupabase = Awaited<ReturnType<typeof createClient>>;

export type PlatformAccess =
  | { status: "ok"; session: SessionContext; supabase: ServerSupabase }
  | { status: "unauthenticated" }
  | { status: "forbidden" };

/**
 * Platform Control Centre gate: strictly profiles.is_platform_owner. Org admins,
 * managers and drivers are "forbidden" whatever their org or plan. Every platform
 * RPC and table policy checks is_platform_owner() again in the database.
 */
export async function resolvePlatformAccess(
  resolvedSession?: SessionContext | null
): Promise<PlatformAccess> {
  let session: SessionContext | null;
  try {
    session = resolvedSession ?? (await getSessionContext());
  } catch {
    return { status: "forbidden" };
  }
  if (!session) return { status: "unauthenticated" };
  if (!canAccessPlatform({ isPlatformOwner: session.isPlatformOwner })) return { status: "forbidden" };
  try {
    return { status: "ok", session, supabase: await createClient() };
  } catch {
    return { status: "forbidden" };
  }
}

/** Pages: not signed in -> /platform/login; everyone but the platform owner -> 404. */
export async function guardPlatformPage(
  resolvedSession?: SessionContext | null
): Promise<Extract<PlatformAccess, { status: "ok" }>> {
  const access = await resolvePlatformAccess(resolvedSession);
  if (access.status === "unauthenticated") redirect("/platform/login");
  if (access.status !== "ok") notFound();
  return access;
}

/** API routes: 401 not signed in, 404 for anyone but the platform owner (route not disclosed). */
export async function guardPlatformApi(): Promise<
  { ok: true; access: Extract<PlatformAccess, { status: "ok" }> } | { ok: false; response: NextResponse }
> {
  const access = await resolvePlatformAccess();
  if (access.status === "ok") return { ok: true, access };
  const unauth = access.status === "unauthenticated";
  const response = NextResponse.json(
    { error: unauth ? "Not signed in" : "Not found" },
    { status: unauth ? 401 : 404 }
  );
  response.headers.set("Cache-Control", "no-store");
  return { ok: false, response };
}

export type PlatformOverview = {
  organisations: number;
  active_organisations: number;
  active_users: number;
  vehicles: number;
  drivers: number;
  trips_total: number;
  trips_30d: number;
  invoices_total: number;
  invoices_30d: number;
  plan_distribution: Record<string, number>;
};

export type PlatformOrg = {
  id: string;
  name: string;
  slug: string;
  status: string;
  plan_code: string | null;
  subscription_status: string | null;
  vehicle_count: number;
  user_count: number;
  created_at: string;
};

export type PlatformFlag = {
  key: string;
  label: string;
  description: string | null;
  default_enabled: boolean;
  overrides: { organisation_id: string; organisation_name: string; enabled: boolean }[];
};

export type PlatformAuditEntry = {
  id: string;
  actor_email: string | null;
  action: string;
  target_organisation_id: string | null;
  target_organisation_name: string | null;
  target_type: string | null;
  target_key: string | null;
  before_state: Record<string, unknown> | null;
  after_state: Record<string, unknown> | null;
  reason: string;
  created_at: string;
};

export type OrgCounts = { members: number; drivers: number; vehicles: number; trips: number; invoices: number };

/** Shape of the platform_org_detail RPC (migration 00124). Counts only: no money figures. */
export type PlatformOrgDetail = {
  organisation: { id: string; name: string; slug: string; status: string; created_at: string };
  subscription: {
    status: string;
    plan_code: string;
    plan_name: string;
    current_period_end: string | null;
    cancel_at_period_end: boolean;
  } | null;
  counts: { total: OrgCounts; last_30d: OrgCounts };
  flags: { key: string; label: string; default_enabled: boolean; override: boolean | null; effective: boolean }[];
  audit: Omit<PlatformAuditEntry, "target_organisation_id" | "target_organisation_name">[];
};

export async function loadPlatformOrgDetail(supabase: ServerSupabase, orgId: string): Promise<PlatformOrgDetail> {
  const { data, error } = await supabase.rpc("platform_org_detail", { p_org_id: orgId });
  if (error) throw new Error(error.message);
  return data as PlatformOrgDetail;
}

export type PlatformData = {
  overview: PlatformOverview;
  orgs: PlatformOrg[];
  flags: PlatformFlag[];
  audit: PlatformAuditEntry[];
};

export async function loadPlatformOverview(
  supabase: ServerSupabase
): Promise<{ overview: PlatformOverview; orgs: PlatformOrg[] }> {
  const [ov, orgs] = await Promise.all([
    supabase.rpc("platform_overview"),
    supabase.rpc("platform_list_orgs"),
  ]);
  if (ov.error) throw new Error(ov.error.message);
  if (orgs.error) throw new Error(orgs.error.message);
  return { overview: ov.data as PlatformOverview, orgs: (orgs.data ?? []) as PlatformOrg[] };
}

export async function loadPlatformData(supabase: ServerSupabase): Promise<PlatformData> {
  const [base, flags, audit] = await Promise.all([
    loadPlatformOverview(supabase),
    supabase.rpc("platform_list_feature_flags"),
    supabase
      .from("platform_audit_logs")
      .select(
        "id, actor_email, action, target_organisation_id, target_organisation_name, target_type, target_key, before_state, after_state, reason, created_at"
      )
      .order("created_at", { ascending: false })
      .limit(100),
  ]);
  if (flags.error) throw new Error(flags.error.message);
  if (audit.error) throw new Error(audit.error.message);
  return {
    ...base,
    flags: (flags.data ?? []) as PlatformFlag[],
    audit: (audit.data ?? []) as PlatformAuditEntry[],
  };
}
