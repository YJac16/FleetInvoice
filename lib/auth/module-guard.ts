import { NextResponse } from "next/server";
import { notFound, redirect } from "next/navigation";

import {
  assertAnyModuleAccess,
  type ModuleAccessGranted,
} from "@/lib/auth/module-access";
import { hubModuleForRole, NO_ACCESS_PATH, UNAVAILABLE_PATH } from "@/lib/auth/hub-redirect";
import { getSessionContext } from "@/lib/auth/session";
import type { AppModule } from "@/lib/entitlements";
import { hasPermission, type Permission } from "@/lib/permissions";
import type { SessionContext } from "@/types";

/**
 * Server-side module guards for layouts and API routes. The sidebar only
 * hides links; these refuse a direct URL or API call too.
 *
 * Pages are gated on the module only (no permission argument), so roles that
 * can reach a page today keep reaching it while the org is entitled.
 * Maintenance keeps its own wrapper (lib/auth/maintenance-access.ts), which
 * also checks maintenance:view / maintenance:manage.
 */

export type ModuleList = AppModule | readonly [AppModule, ...AppModule[]];

function toList(modules: ModuleList): readonly [AppModule, ...AppModule[]] {
  return typeof modules === "string" ? [modules] : modules;
}

/**
 * For layouts. Same outcomes as app/(dashboard)/maintenance/layout.tsx:
 *
 *   - no session                      -> /login
 *   - no active org                   -> 404
 *   - platform owner with active org  -> allowed (entitlement bypassed)
 *   - not a member of the org         -> 404 (don't reveal anything)
 *   - member, org not entitled        -> /app/no-access ("not on your plan")
 *   - service role missing            -> /app/unavailable
 *
 *   - `permission` given, role lacks it -> 404, checked FIRST (before the
 *     org/module checks), so finance pages 404 for dispatcher/supervisor
 *     whatever the plan (main #87 requirePermissionOrNotFound semantics)
 *
 * Pass `session` when the layout already resolved it (e.g. via requireRole).
 */
export async function guardModulePage(
  modules: ModuleList,
  resolvedSession?: SessionContext,
  permission?: Permission
): Promise<ModuleAccessGranted> {
  const session = resolvedSession ?? (await getSessionContext());
  if (!session) redirect("/login");

  if (
    permission &&
    !hasPermission(session.activeRole, permission, session.isPlatformOwner)
  ) {
    notFound();
  }

  const organisationId = session.activeOrganisationId;
  if (!organisationId) notFound();

  const access = await assertAnyModuleAccess(toList(modules), {
    organisationId,
    userId: session.userId,
  });
  if (!access.ok) {
    if (access.status === 401) redirect("/login");
    if (access.status === 503) redirect(UNAVAILABLE_PATH);
    if (access.error === "module_not_entitled") redirect(NO_ACCESS_PATH);
    notFound();
  }
  return access;
}

/**
 * For API routes. Returns null when allowed, otherwise a JSON response:
 * 401 unauthenticated, 403 forbidden / module_not_entitled, 503
 * service_unavailable.
 */
export async function guardModuleApi(
  modules: ModuleList,
  input: { organisationId: string; userId: string | null }
): Promise<NextResponse | null> {
  const access = await assertAnyModuleAccess(toList(modules), input);
  if (access.ok) return null;
  const res = NextResponse.json({ error: access.error }, { status: access.status });
  res.headers.set("Cache-Control", "no-store");
  return res;
}

/**
 * True only when the user's own hub (company manager -> portal, employee ->
 * passengers) is blocked because the active org's plan lacks that module.
 * Any other outcome (granted, not a member, 503) is false: the hub layout
 * guard decides. Drivers, ops roles and platform owners skip the query.
 */
export async function isHubNotEntitled(session: SessionContext): Promise<boolean> {
  const hubModule = hubModuleForRole(session.activeRole, session.isPlatformOwner);
  if (!hubModule || !session.activeOrganisationId) return false;
  const access = await assertAnyModuleAccess([hubModule], {
    organisationId: session.activeOrganisationId,
    userId: session.userId,
  });
  return !access.ok && access.error === "module_not_entitled";
}
