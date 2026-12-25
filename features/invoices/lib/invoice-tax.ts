import type { Invoice } from "@/types";

export type InvoiceTaxSplit = {
  /** Rate in percent, e.g. 15. */
  rate: number;
  /** Total minus VAT. */
  subtotalExVat: number;
  vatAmount: number;
  /** The invoice total, unchanged (prices are VAT-inclusive). */
  total: number;
};

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * VAT split for printing, from the invoice's own issue snapshot ONLY (never the
 * live setting). null unless vat_enabled is exactly true, so invoices issued
 * before 00118 (NULL) and invoices issued with VAT off (false) print as before.
 */
export function invoiceTaxSplit(
  invoice: Pick<Invoice, "total" | "vat_enabled" | "vat_rate" | "vat_amount">
): InvoiceTaxSplit | null {
  if (invoice.vat_enabled !== true) return null;
  if (invoice.vat_rate == null || invoice.vat_amount == null) return null;
  const total = Number(invoice.total);
  const vatAmount = Number(invoice.vat_amount);
  return { rate: Number(invoice.vat_rate), subtotalExVat: round2(total - vatAmount), vatAmount, total };
}

/** Draft preview from the current setting. Display only: nothing is stored. */
export function draftTaxPreview(total: number, rate: number): InvoiceTaxSplit {
  const t = Number(total);
  const vatAmount = round2((t * rate) / (100 + rate));
  return { rate, subtotalExVat: round2(t - vatAmount), vatAmount, total: t };
}

/** "15" for 15 or 15.00, "14.5" for 14.5. */
export function formatVatRate(rate: number): string {
  return String(Number(rate));
}

/** Printed invoice number: only when one was assigned. */
export function printedInvoiceNumber(invoice: Pick<Invoice, "invoice_number">): string | null {
  const n = invoice.invoice_number?.trim();
  return n ? n : null;
}
