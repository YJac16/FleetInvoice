import type { RoleModuleRow } from "@/features/settings/lib/role-modules";
import { createClient } from "@/lib/supabase/client";

export type RoleModulesState = { flagOn: boolean; rows: RoleModuleRow[] };

/** Flag (org_settings.feature_role_modules; admin and manager can read) plus the org's role-module rows (members read). */
export async function getRoleModulesState(organisationId: string): Promise<RoleModulesState> {
  const supabase = createClient();
  const [flag, rows] = await Promise.all([
    supabase.from("org_settings").select("feature_role_modules").eq("organisation_id", organisationId).maybeSingle(),
    supabase.from("org_role_modules").select("role, module_key, enabled").eq("organisation_id", organisationId),
  ]);
  if (flag.error) throw flag.error;
  if (rows.error) throw rows.error;
  return {
    flagOn: (flag.data as { feature_role_modules?: boolean } | null)?.feature_role_modules === true,
    rows: (rows.data ?? []) as RoleModuleRow[],
  };
}

/** Admin write (RLS). One cell at a time. */
export async function saveRoleModule(organisationId: string, role: string, moduleKey: string, enabled: boolean): Promise<void> {
  const { error } = await createClient()
    .from("org_role_modules")
    .upsert(
      { organisation_id: organisationId, role, module_key: moduleKey, enabled, updated_at: new Date().toISOString() },
      { onConflict: "organisation_id,role,module_key" }
    );
  if (error) throw error;
}
