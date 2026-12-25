import type { SupabaseClient } from "@supabase/supabase-js";

import { DUE_SOON_DAYS } from "@/features/maintenance/lib/service-status";

const clamp = (n: unknown, d: number) => (typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 365 ? n : d);

/** org_settings thresholds. No row, no access (RLS) or any error = today's 30 and 30. */
export async function getOrgThresholds(client: SupabaseClient, organisationId: string): Promise<{ reminderLeadDays: number; dueSoonDays: number }> {
  try {
    const { data } = await client.from("org_settings").select("reminder_lead_days, maintenance_due_soon_days").eq("organisation_id", organisationId).maybeSingle();
    const row = data as { reminder_lead_days?: unknown; maintenance_due_soon_days?: unknown } | null;
    return { reminderLeadDays: clamp(row?.reminder_lead_days, 30), dueSoonDays: clamp(row?.maintenance_due_soon_days, DUE_SOON_DAYS) };
  } catch {
    return { reminderLeadDays: 30, dueSoonDays: DUE_SOON_DAYS };
  }
}
