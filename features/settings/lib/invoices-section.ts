/** Pure helpers for the Settings > Organisation > Invoices section (S5). No I/O. */

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);

export const BANK_FIELDS = ["bank", "account_type", "account_name", "account_number", "branch_code"] as const;
export type BankField = (typeof BANK_FIELDS)[number];
export type BankValues = Record<BankField, string>;
export const EMPTY_BANK: BankValues = { bank: "", account_type: "", account_name: "", account_number: "", branch_code: "" };
export const BANK_FIELD_MAX = 80;

/** Bank block from the merged (safe path) settings: the org default, or one owner's block. */
export function bankFromSettings(settings: unknown, ownerTag: string | null): BankValues {
  const print = isRec(settings) && isRec(settings.invoice_print) ? settings.invoice_print : {};
  let block: unknown = print.banking;
  if (ownerTag) {
    const owners = isRec(print.owners) ? print.owners : {};
    const o = owners[ownerTag];
    block = isRec(o) ? o.banking : undefined;
  }
  const b = isRec(block) ? block : {};
  const out = { ...EMPTY_BANK };
  for (const k of BANK_FIELDS) out[k] = typeof b[k] === "string" ? (b[k] as string) : "";
  return out;
}

/** p_banking for settings_update_invoice_banking: trimmed, non-empty fields only. {} clears the block. */
export function bankingPayload(v: BankValues): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of BANK_FIELDS) {
    const t = v[k].trim();
    if (t) out[k] = t;
  }
  return out;
}

/** Same rules as the database: account name and number go together; fields at most 80 characters. */
export function validateBank(v: BankValues): string | null {
  const p = bankingPayload(v);
  for (const k of BANK_FIELDS) if ((p[k] ?? "").length > BANK_FIELD_MAX) return `Keep each bank field under ${BANK_FIELD_MAX} characters.`;
  if (Object.keys(p).length > 0 && (!p.account_name || !p.account_number)) {
    return "Account name and account number go together. Fill in both, or clear the whole block.";
  }
  return null;
}

export const FOOTER_MAX = 500;
export const TERMS_TEXT_MAX = 200;
export const TERMS_DAYS_MAX = 365;

export type InvoiceTextValues = { footer: string; termsDays: string; termsText: string };
export const EMPTY_INVOICE_TEXT: InvoiceTextValues = { footer: "", termsDays: "", termsText: "" };

/** org_settings row -> form values. No row = empty. */
export function invoiceTextFromRow(row: Rec | null | undefined): InvoiceTextValues {
  if (!row) return { ...EMPTY_INVOICE_TEXT };
  const days = row.invoice_payment_terms_days;
  return {
    footer: typeof row.invoice_footer_text === "string" ? row.invoice_footer_text : "",
    termsDays: typeof days === "number" ? String(days) : "",
    termsText: typeof row.invoice_payment_terms_text === "string" ? row.invoice_payment_terms_text : "",
  };
}

export function validateFooter(footer: string): string | null {
  return footer.trim().length > FOOTER_MAX ? `Footer text is at most ${FOOTER_MAX} characters.` : null;
}

export function validateTerms(termsDays: string, termsText: string): string | null {
  const d = termsDays.trim();
  if (d !== "" && !(/^\d+$/.test(d) && Number(d) <= TERMS_DAYS_MAX)) return `Payment terms days must be a whole number from 0 to ${TERMS_DAYS_MAX}.`;
  if (termsText.trim().length > TERMS_TEXT_MAX) return `Payment terms text is at most ${TERMS_TEXT_MAX} characters.`;
  return null;
}

/** p_patch for settings_patch_org_settings: only invoice_footer_text. */
export function footerPatch(footer: string): Rec {
  const t = footer.trim();
  return { invoice_footer_text: t ? t : null };
}

/** p_patch for settings_patch_org_settings: only the two payment-terms keys. */
export function termsPatch(termsDays: string, termsText: string): Rec {
  const d = termsDays.trim();
  const t = termsText.trim();
  return { invoice_payment_terms_days: d === "" ? null : Number(d), invoice_payment_terms_text: t ? t : null };
}
