import { createClient } from "@/lib/supabase/client";

/** Company profile row (admin and manager can read; RLS). No row = null. Never reads banking or pricing. */
export async function getOrgCompanyRow(organisationId: string): Promise<Record<string, unknown> | null> {
  const { data, error } = await createClient()
    .from("org_settings")
    .select("company_legal_name, company_registration_number, company_vat_number, company_address_lines, company_phone, company_email")
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (error) throw error;
  return (data as Record<string, unknown> | null) ?? null;
}

export async function patchOrgCompany(organisationId: string, patch: Record<string, unknown>): Promise<void> {
  const { error } = await createClient().rpc("settings_patch_org_settings", { p_organisation_id: organisationId, p_patch: patch });
  if (error) throw error;
}

export async function getDriverExpiryRows(organisationId: string) {
  const { data, error } = await createClient()
    .from("drivers")
    .select("license_expires_on, pdp_expires_on")
    .eq("organisation_id", organisationId)
    .is("deleted_at", null);
  if (error) throw error;
  return (data ?? []) as { license_expires_on: string | null; pdp_expires_on: string | null }[];
}

export async function getVehicleExpiryRows(organisationId: string) {
  const supabase = createClient();
  const [v, d] = await Promise.all([
    supabase.from("vehicles").select("id, operating_permit_expires_on, license_disc_expires_on").eq("organisation_id", organisationId).is("deleted_at", null),
    supabase.from("vehicle_documents").select("vehicle_id, doc_type, expires_at").eq("organisation_id", organisationId).eq("doc_type", "insurance").is("deleted_at", null),
  ]);
  if (v.error) throw v.error;
  if (d.error) throw d.error;
  return {
    vehicles: (v.data ?? []) as { id: string; operating_permit_expires_on: string | null; license_disc_expires_on: string | null }[],
    docs: (d.data ?? []) as { vehicle_id: string; doc_type: string; expires_at: string | null }[],
  };
}

export async function getOrgThresholdRow(organisationId: string): Promise<{ reminder_lead_days: number; maintenance_due_soon_days: number } | null> {
  const { data, error } = await createClient()
    .from("org_settings")
    .select("reminder_lead_days, maintenance_due_soon_days")
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (error) throw error;
  return (data as { reminder_lead_days: number; maintenance_due_soon_days: number } | null) ?? null;
}

/** Invoice footer and payment terms (org_settings; admin and manager can read, RLS). Never reads banking, numbering or pricing. */
export async function getOrgInvoiceTextRow(organisationId: string): Promise<Record<string, unknown> | null> {
  const { data, error } = await createClient()
    .from("org_settings")
    .select("invoice_footer_text, invoice_payment_terms_days, invoice_payment_terms_text")
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (error) throw error;
  return (data as Record<string, unknown> | null) ?? null;
}

/** Supplier VAT number plus the live VAT setting, for a draft preview only. Admin and manager can read (RLS); others get null. */
export async function getOrgInvoiceTaxRow(organisationId: string): Promise<{ company_vat_number: string | null; invoice_vat_enabled: boolean; invoice_vat_rate: number } | null> {
  const { data, error } = await createClient()
    .from("org_settings")
    .select("company_vat_number, invoice_vat_enabled, invoice_vat_rate")
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (error) return null;
  return (data as { company_vat_number: string | null; invoice_vat_enabled: boolean; invoice_vat_rate: number } | null) ?? null;
}

/** Locked switches in Settings (display only): numbering, VAT, week start, pay-run cut-off. */
export async function getOrgInvoiceLocksRow(organisationId: string): Promise<Record<string, unknown> | null> {
  const { data, error } = await createClient()
    .from("org_settings")
    .select("invoice_numbering_enabled, invoice_vat_enabled, invoice_vat_rate, invoice_vat_inclusive, week_starts_on, pay_run_cutoff_dow")
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (error) throw error;
  return (data as Record<string, unknown> | null) ?? null;
}
