import { createClient } from "@/lib/supabase/client";
import { INVOICE_WINDOW_DAYS, type InvoiceAlertInput } from "@/features/notifications/lib/alerts";

/** Invoices issued or paid in the last 7 days. Status and dates only: no amounts are selected. */
export async function listRecentInvoiceEvents(organisationId: string): Promise<InvoiceAlertInput[]> {
  const since = new Date(Date.now() - INVOICE_WINDOW_DAYS * 86_400_000).toISOString();
  const supabase = createClient();
  const { data, error } = await supabase
    .from("invoices")
    .select("id, issued_at, paid_at, period_start, period_end, companies:company_id(name)")
    .eq("organisation_id", organisationId)
    .is("deleted_at", null)
    .neq("status", "void")
    .or(`issued_at.gte.${since},paid_at.gte.${since}`)
    .limit(50);
  if (error) throw error;
  return ((data ?? []) as unknown[]).map((r) => {
    const row = r as unknown as InvoiceAlertInput & { companies?: { name: string } | { name: string }[] | null };
    const c = Array.isArray(row.companies) ? row.companies[0] : row.companies;
    return { ...row, companies: c ?? null };
  });
}
