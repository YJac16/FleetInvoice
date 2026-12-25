/** Read-only completeness counts for the Settings > Organisation links. No data is copied or edited. */

type DriverRow = { license_expires_on: string | null; pdp_expires_on: string | null };
type VehicleRow = { id: string; operating_permit_expires_on: string | null; license_disc_expires_on: string | null };
type VehicleDocRow = { vehicle_id: string; doc_type: string; expires_at: string | null };

export const countDriversMissingExpiry = (rows: readonly DriverRow[]) =>
  rows.filter((d) => !d.license_expires_on || !d.pdp_expires_on).length;

/** Missing licence disc, operating permit, or an insurance document with an expiry date. */
export function countVehiclesMissingExpiry(vehicles: readonly VehicleRow[], docs: readonly VehicleDocRow[]): number {
  const insured = new Set(docs.filter((d) => d.doc_type === "insurance" && d.expires_at).map((d) => d.vehicle_id));
  return vehicles.filter((v) => !v.license_disc_expires_on || !v.operating_permit_expires_on || !insured.has(v.id)).length;
}

export type CompanyProfile = {
  company_legal_name: string;
  company_registration_number: string;
  company_vat_number: string;
  company_address_lines: string;
  company_phone: string;
  company_email: string;
};

export const EMPTY_COMPANY: CompanyProfile = {
  company_legal_name: "", company_registration_number: "", company_vat_number: "", company_address_lines: "", company_phone: "", company_email: "",
};

/** org_settings row -> form values. No row = empty fields. Address lines are one per line. */
export function companyFromRow(row: Record<string, unknown> | null | undefined): CompanyProfile {
  if (!row) return { ...EMPTY_COMPANY };
  const s = (k: string) => (typeof row[k] === "string" ? (row[k] as string) : "");
  const lines = row.company_address_lines;
  return {
    company_legal_name: s("company_legal_name"),
    company_registration_number: s("company_registration_number"),
    company_vat_number: s("company_vat_number"),
    company_address_lines: Array.isArray(lines) ? lines.filter((l) => typeof l === "string").join("\n") : "",
    company_phone: s("company_phone"),
    company_email: s("company_email"),
  };
}

/** Form values -> p_patch for settings_patch_org_settings. Only the six company keys. */
export function companyPatch(v: CompanyProfile): Record<string, unknown> {
  const t = (x: string) => (x.trim() ? x.trim() : null);
  const lines = v.company_address_lines.split("\n").map((l) => l.trim()).filter(Boolean);
  return {
    company_legal_name: t(v.company_legal_name),
    company_registration_number: t(v.company_registration_number),
    company_vat_number: t(v.company_vat_number),
    company_address_lines: lines.length ? lines : null,
    company_phone: t(v.company_phone),
    company_email: t(v.company_email),
  };
}
