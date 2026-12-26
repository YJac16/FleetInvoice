import type { SupabaseClient } from "@supabase/supabase-js";

import { disabledModulesForRoles, type RoleModuleRow } from "@/features/settings/lib/role-modules";
import type { AppModule } from "@/lib/entitlements";

/**
 * Modules narrowed away for a user holding `roles` in an org. Empty unless org_settings.feature_role_modules
 * is true (default false = behaviour exactly as before). Any read problem means no narrowing, so a database
 * hiccup never locks anyone out. Uses the service client (the flag is not readable by every role under RLS).
 */
export async function roleDisabledModules(
  admin: SupabaseClient,
  organisationId: string,
  roles: readonly string[]
): Promise<AppModule[]> {
  try {
    const { data: flag, error: flagError } = await admin
      .from("org_settings")
      .select("feature_role_modules")
      .eq("organisation_id", organisationId)
      .maybeSingle();
    if (flagError || !flag || flag.feature_role_modules !== true) return [];
    const { data: rows, error } = await admin
      .from("org_role_modules")
      .select("role, module_key, enabled")
      .eq("organisation_id", organisationId)
      .in("role", [...roles]);
    if (error) return [];
    return disabledModulesForRoles((rows ?? []) as RoleModuleRow[], roles);
  } catch {
    return [];
  }
}
