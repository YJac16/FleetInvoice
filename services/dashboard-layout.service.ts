import { createClient } from "@/lib/supabase/client";
import {
  APP_DEFAULT_LAYOUT,
  parseLayoutRow,
  type DashboardLayout,
  type DashboardRole,
} from "@/features/dashboard/lib/card-catalogue";

/**
 * The caller's layout. Any error (RPC missing, not a member) falls back to the
 * app default, i.e. today's dashboard.
 */
export async function getMyDashboardLayout(
  organisationId: string,
  role: DashboardRole | null
): Promise<DashboardLayout> {
  try {
    const supabase = createClient();
    const { data, error } = await supabase.rpc("dashboard_get_my_layout", {
      p_organisation_id: organisationId,
    });
    if (error) return APP_DEFAULT_LAYOUT;
    return parseLayoutRow(role, data);
  } catch {
    return APP_DEFAULT_LAYOUT;
  }
}

export async function saveMyDashboardLayout(organisationId: string, cards: string[]): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.rpc("dashboard_save_user_prefs", {
    p_organisation_id: organisationId,
    p_card_order: cards,
  });
  if (error) throw error;
}

export async function resetMyDashboardLayout(organisationId: string): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.rpc("dashboard_reset_user_prefs", { p_organisation_id: organisationId });
  if (error) throw error;
}

/** Org-admin role default (only the saved row; null when none, so the app default applies). */
export async function getRoleDefault(organisationId: string, role: string): Promise<string[] | null> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("dashboard_role_defaults")
    .select("card_order")
    .eq("organisation_id", organisationId)
    .eq("role", role)
    .maybeSingle();
  if (error) throw error;
  return (data?.card_order as string[] | undefined) ?? null;
}

export async function saveRoleDefault(organisationId: string, role: string, cards: string[]): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.rpc("dashboard_save_role_default", {
    p_organisation_id: organisationId,
    p_role: role,
    p_card_order: cards,
  });
  if (error) throw error;
}

export async function resetRoleDefault(organisationId: string, role: string): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.rpc("dashboard_reset_role_default", {
    p_organisation_id: organisationId,
    p_role: role,
  });
  if (error) throw error;
}
