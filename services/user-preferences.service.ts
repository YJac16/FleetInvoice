import { prefsFromRow, type UserPrefs } from "@/features/settings/lib/user-preferences";
import { createClient } from "@/lib/supabase/client";

/** The signed-in user's own row (RLS: own row only). No row, no table access or no session = defaults. */
export async function getMyPreferences(): Promise<UserPrefs> {
  const supabase = createClient();
  const { data: auth } = await supabase.auth.getUser();
  const uid = auth.user?.id;
  if (!uid) return prefsFromRow(null);
  const { data, error } = await supabase
    .from("user_preferences")
    .select("theme, table_density, default_landing_path")
    .eq("user_id", uid)
    .maybeSingle();
  if (error) return prefsFromRow(null);
  return prefsFromRow(data as Record<string, unknown> | null);
}

export async function saveMyPreferences(patch: Partial<UserPrefs>): Promise<void> {
  const supabase = createClient();
  const { data: auth } = await supabase.auth.getUser();
  const uid = auth.user?.id;
  if (!uid) throw new Error("Not signed in");
  const { error } = await supabase
    .from("user_preferences")
    .upsert({ user_id: uid, ...patch, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  if (error) throw error;
}
