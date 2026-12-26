import { createClient } from "@/lib/supabase/client";
import { isMissingColumnError } from "@/lib/postgrest-errors";
import type {
  Frequency,
  OrgDefaultRow,
  PrefRow,
  UserSettings,
} from "@/features/notifications/lib/alert-types";

export const PHONE_UNAVAILABLE_MESSAGE = "Phone alerts are not available yet.";

/** All reads/writes use the signed-in user's session; RLS limits them to their own rows (org defaults: admin writes). */

export async function listMyPrefs(orgId: string, userId: string): Promise<PrefRow[]> {
  const read = (cols: string) =>
    createClient().from("notification_user_prefs").select(cols).eq("organisation_id", orgId).eq("user_id", userId);
  let res = await read("alert_type, in_app, email, push");
  // Before migration 00121 there is no push column: read without it (phone stays off).
  if (res.error && isMissingColumnError(res.error)) res = await read("alert_type, in_app, email");
  if (res.error) throw res.error;
  return (res.data ?? []) as unknown as PrefRow[];
}

export async function getMySettings(orgId: string, userId: string): Promise<Partial<UserSettings> | null> {
  const { data, error } = await createClient()
    .from("notification_user_settings")
    .select("email_frequency, digest_time, digest_weekday, quiet_start, quiet_end")
    .eq("organisation_id", orgId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return (data as Partial<UserSettings> | null) ?? null;
}

export async function listOrgDefaults(orgId: string): Promise<OrgDefaultRow[]> {
  const read = (cols: string) => createClient().from("notification_org_defaults").select(cols).eq("organisation_id", orgId);
  let res = await read("alert_type, in_app, email, push, email_frequency");
  if (res.error && isMissingColumnError(res.error)) res = await read("alert_type, in_app, email, email_frequency");
  if (res.error) throw res.error;
  return (res.data ?? []) as unknown as OrgDefaultRow[];
}

/**
 * Without the push column (00121 not applied) a save that leaves phone off still works (the column is
 * simply left out); turning phone on reports that it is not available yet.
 */
function withoutPushColumn<T extends { push?: boolean | null }>(row: T): Omit<T, "push"> {
  const { push: _push, ...rest } = row;
  void _push;
  return rest;
}

export async function saveMyPref(orgId: string, userId: string, row: PrefRow): Promise<void> {
  const write = (r: Record<string, unknown>) =>
    createClient()
      .from("notification_user_prefs")
      .upsert(
        { organisation_id: orgId, user_id: userId, ...r, updated_at: new Date().toISOString() },
        { onConflict: "organisation_id,user_id,alert_type" }
      );
  let { error } = await write({ ...row, push: row.push ?? false });
  if (error && isMissingColumnError(error)) {
    if (row.push) throw new Error(PHONE_UNAVAILABLE_MESSAGE);
    ({ error } = await write(withoutPushColumn(row)));
  }
  if (error) throw error;
}

export async function saveMySettings(orgId: string, userId: string, s: UserSettings): Promise<void> {
  const { error } = await createClient()
    .from("notification_user_settings")
    .upsert(
      {
        organisation_id: orgId,
        user_id: userId,
        email_frequency: s.email_frequency,
        digest_time: s.digest_time,
        digest_weekday: s.digest_weekday,
        quiet_start: s.quiet_start || null,
        quiet_end: s.quiet_end || null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "organisation_id,user_id" }
    );
  if (error) throw error;
}

/** "Reset to organisation defaults": deletes the user's pref rows and settings row. */
export async function resetMyPrefs(orgId: string, userId: string): Promise<void> {
  const supabase = createClient();
  const a = await supabase.from("notification_user_prefs").delete().eq("organisation_id", orgId).eq("user_id", userId);
  if (a.error) throw a.error;
  const b = await supabase.from("notification_user_settings").delete().eq("organisation_id", orgId).eq("user_id", userId);
  if (b.error) throw b.error;
}

export async function saveOrgDefault(
  orgId: string,
  userId: string,
  row: PrefRow & { email_frequency?: Frequency | null }
): Promise<void> {
  const base = {
    organisation_id: orgId,
    alert_type: row.alert_type,
    in_app: row.in_app,
    email: row.email,
    email_frequency: row.email_frequency ?? null,
    updated_by: userId,
    updated_at: new Date().toISOString(),
  };
  const write = (r: Record<string, unknown>) =>
    createClient().from("notification_org_defaults").upsert(r, { onConflict: "organisation_id,alert_type" });
  let { error } = await write({ ...base, push: row.push ?? false });
  if (error && isMissingColumnError(error)) {
    if (row.push) throw new Error(PHONE_UNAVAILABLE_MESSAGE);
    ({ error } = await write(base));
  }
  if (error) throw error;
}

export async function setOrgDefaultFrequency(orgId: string, userId: string, freq: Frequency, types: string[]): Promise<void> {
  // Frequency lives on the org-default rows; make sure each type has a row, then set them all.
  const supabase = createClient();
  const existing = await listOrgDefaults(orgId);
  const rows = types.map((t) => {
    const e = existing.find((r) => r.alert_type === t);
    return {
      organisation_id: orgId,
      alert_type: t,
      in_app: e?.in_app ?? true,
      email: e?.email ?? false,
      ...(e?.push != null ? { push: e.push } : {}),
      email_frequency: freq,
      updated_by: userId,
      updated_at: new Date().toISOString(),
    };
  });
  const { error } = await supabase.from("notification_org_defaults").upsert(rows, { onConflict: "organisation_id,alert_type" });
  if (error) throw error;
}

/* ---------- cross-device read state ---------- */

export async function listMyReads(orgId: string, userId: string): Promise<string[]> {
  const { data, error } = await createClient()
    .from("notification_reads")
    .select("alert_key")
    .eq("organisation_id", orgId)
    .eq("user_id", userId)
    .limit(2000);
  if (error) throw error;
  return ((data ?? []) as { alert_key: string }[]).map((r) => r.alert_key);
}

export async function upsertMyReads(orgId: string, userId: string, keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  const { error } = await createClient()
    .from("notification_reads")
    .upsert(
      keys.map((k) => ({ organisation_id: orgId, user_id: userId, alert_key: k.slice(0, 200) })),
      { onConflict: "organisation_id,user_id,alert_key", ignoreDuplicates: true }
    );
  if (error) throw error;
}
