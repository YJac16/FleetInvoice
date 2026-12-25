"use client";

import { useEffect, useMemo } from "react";

import {
  resolvePrintSupplierName,
  type InvoicePrintSettings,
} from "@/features/invoices/lib/invoice-print-settings";
import { InvoiceDeliveryPanel } from "@/features/invoices/components/invoice-delivery-panel";
import {
  buildInvoiceCoverMetaLines,
  formatInvoicePeriod,
  formatZarAmount,
  resolveInvoicePrintDate,
} from "@/features/invoices/lib/invoice-print-format";
import {
  buildInvoicePdfFilename,
  invoicePdfDocumentTitle,
} from "@/features/invoices/lib/invoice-pdf-filename";
import { toast } from "sonner";

import {
  fetchInvoicePdfFile,
  InvoicePdfFallbackError,
} from "@/features/invoices/lib/fetch-invoice-pdf";
import {
  formatVatRate,
  invoiceTaxSplit,
  printedInvoiceNumber,
  type InvoiceTaxSplit,
} from "@/features/invoices/lib/invoice-tax";
import { buildInvoicePrintRows } from "@/features/invoices/lib/invoice-print-rows";
import {
  resolveDriverLabel,
  resolveVehicleReg,
} from "@/features/invoices/lib/invoice-trip-row";
import type { InvoiceLineWithTrip } from "@/services/invoices.service";
import type { Company, Invoice, Organisation } from "@/types";

type PrintSupplier = NonNullable<InvoicePrintSettings["supplier"]>;

/** Supplier letterhead (logo, name, address, phone). Shared with the Settings preview. */
export function InvoicePrintSupplierBlock({
  logoUrl,
  logoAlt,
  supplier,
}: {
  logoUrl?: string | null;
  logoAlt: string;
  supplier: PrintSupplier;
}) {
  return (
    <div className="space-y-0.5 leading-snug">
      {logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={logoUrl}
          alt={logoAlt}
          className="mb-2 h-12 w-auto max-w-[220px] object-contain object-left"
        />
      ) : (
        <p className="text-lg font-semibold">{supplier.name}</p>
      )}
      {logoUrl ? <p className="text-base font-semibold">{supplier.name}</p> : null}
      {supplier.address_lines?.map((line) => (
        <p key={line}>{line}</p>
      ))}
      {supplier.phone ? <p>{supplier.phone}</p> : null}
    </div>
  );
}

/** Banking details block. Shared with the Settings preview. */
export function InvoicePrintBankingBlock({
  banking,
}: {
  banking: InvoicePrintSettings["banking"];
}) {
  if (
    !banking ||
    !(
      banking.bank ||
      banking.account_name ||
      banking.account_number ||
      banking.branch_code ||
      banking.account_type
    )
  ) {
    return null;
  }
  return (
    <div className="space-y-1 leading-snug">
      <p className="text-xs font-semibold tracking-wide">BANKING DETAILS</p>
      {banking.bank ? <p>Bank: {banking.bank}</p> : null}
      {banking.account_name ? <p>Account Name: {banking.account_name}</p> : null}
      {banking.account_number ? (
        <p>Account Number: {banking.account_number}</p>
      ) : null}
      {banking.branch_code ? <p>Branch Code: {banking.branch_code}</p> : null}
      {banking.account_type ? <p>Account Type: {banking.account_type}</p> : null}
    </div>
  );
}

/** Contact footer: details are screen only, the Thank You line also prints. Shared with the Settings preview. */
export function InvoicePrintContactBlock({
  contact,
}: {
  contact: InvoicePrintSettings["contact"];
}) {
  return (
    <div className="space-y-0.5 leading-snug">
      <div className="space-y-0.5 print:hidden">
        {contact?.name ? <p className="font-medium">{contact.name}</p> : null}
        {contact?.phone ? <p>{contact.phone}</p> : null}
        {contact?.email ? <p>{contact.email}</p> : null}
      </div>
      <p className="pt-2">Thank You</p>
    </div>
  );
}

/**
 * Fallback when the PDF service fails. window.print() runs synchronously in
 * the click (Safari only honours it as a user gesture), after the toaster is
 * hidden instantly so no fading toast can be captured on the printout.
 */
export function showPrintFallbackToast(): void {
  const id = toast.message(
    "PDF service unavailable. Use your browser's print dialog instead.",
    {
      duration: 15_000,
      action: {
        label: "Print",
        onClick: () => {
          const toaster = document.querySelector<HTMLElement>(
            "[data-sonner-toaster]"
          );
          const previous = toaster?.style.display ?? "";
          if (toaster) toaster.style.display = "none";
          toast.dismiss(id);
          try {
            window.print();
          } finally {
            if (toaster) toaster.style.display = previous;
          }
        },
      },
    }
  );
}

export function InvoicePrintView({
  organisation,
  company,
  invoice,
  lines,
  printSettings,
  backHref,
  portal = "ops",
  autoPrint = false,
  emailDeliveryConfigured = false,
  canSendEmail = false,
  omitDriverAndVehicle = false,
  tax,
}: {
  organisation: Pick<Organisation, "id" | "name" | "logo_url" | "settings">;
  company: Company | null;
  invoice: Invoice;
  lines: InvoiceLineWithTrip[];
  printSettings: InvoicePrintSettings;
  backHref: string;
  /** Which portal renders this page. The PDF route only serves "ops". */
  portal?: "ops" | "company";
  autoPrint?: boolean;
  emailDeliveryConfigured?: boolean;
  canSendEmail?: boolean;
  omitDriverAndVehicle?: boolean;
  /**
   * Supplier VAT number (org_settings.company_vat_number) for a tax invoice, and a
   * draft-only preview rate from the current setting. The split itself comes only
   * from the invoice's issue snapshot.
   */
  tax?: { supplierVatNumber?: string | null; draftPreview?: InvoiceTaxSplit | null };
}) {
  const tripEmbeds = useMemo(
    () =>
      lines
        .map((line) => line.trips)
        .filter((trip): trip is NonNullable<typeof trip> => Boolean(trip)),
    [lines]
  );

  const pdfFilename = useMemo(
    () =>
      buildInvoicePdfFilename({
        period_start: invoice.period_start,
        period_end: invoice.period_end,
        settingsDriverLabel: printSettings.driver_label,
        trips: tripEmbeds,
      }),
    [
      invoice.period_start,
      invoice.period_end,
      printSettings.driver_label,
      tripEmbeds,
    ]
  );

  useEffect(() => {
    const previousTitle = document.title;
    document.title = invoicePdfDocumentTitle(pdfFilename);
    return () => {
      document.title = previousTitle;
    };
  }, [pdfFilename]);

  useEffect(() => {
    if (!autoPrint) return;
    const t = window.setTimeout(() => window.print(), 400);
    return () => window.clearTimeout(t);
  }, [autoPrint]);

  const rows = useMemo(() => buildInvoicePrintRows(lines), [lines]);

  const supplierName = resolvePrintSupplierName(printSettings, organisation.name);
  const supplier = {
    ...printSettings.supplier,
    name: supplierName,
  };
  const banking = printSettings.banking;
  const contact = printSettings.contact;
  const driverLabel = omitDriverAndVehicle
    ? null
    : resolveDriverLabel(printSettings.driver_label, tripEmbeds);
  const vehicleReg = omitDriverAndVehicle
    ? null
    : resolveVehicleReg(printSettings.vehicle_reg, tripEmbeds);
  const coverMeta = buildInvoiceCoverMetaLines(driverLabel, vehicleReg);
  const invoiceDate = resolveInvoicePrintDate({
    issued_at: invoice.issued_at,
    period_end: invoice.period_end,
  });
  const servicePeriod = formatInvoicePeriod(
    invoice.period_start,
    invoice.period_end
  );
  const taxSplit = invoiceTaxSplit(invoice);
  const draftSplit = !taxSplit && invoice.status === "draft" ? tax?.draftPreview ?? null : null;
  const shownSplit = taxSplit ?? draftSplit;
  const invoiceNumber = printedInvoiceNumber(invoice);
  const supplierVatNumber = tax?.supplierVatNumber?.trim();
  const companyName = company?.name ?? invoice.companies?.name ?? "—";
  const companyAddress = company?.address?.trim();
  const companyPhone = company?.contact_phone?.trim();

  return (
    <div className="invoice-print-root invoice-print-flow mx-auto max-w-3xl px-4 py-6 print:max-w-none print:p-0">
      <InvoiceDeliveryPanel
        onDownloadPdf={async () => {
          // The company portal print page is not served by the PDF route
          // (ops roles only); fall back to the browser's print dialog there.
          if (portal === "company") {
            window.print();
            return;
          }
          try {
            await fetchInvoicePdfFile(invoice.id, pdfFilename);
          } catch (error) {
            if (!(error instanceof InvoicePdfFallbackError)) throw error;
            // Safari can block window.print() after a long await, so hand
            // it to a click.
            showPrintFallbackToast();
          }
        }}
        organisationId={organisation.id}
        invoiceId={invoice.id}
        backHref={backHref}
        defaultToEmail={company?.contact_email}
        emailDeliveryConfigured={emailDeliveryConfigured}
        canSendEmail={canSendEmail}
      />

      <article className="invoice-print-sheet invoice-print-flow rounded-xl border border-border bg-background p-8 font-sans text-sm text-foreground shadow-none print:rounded-none print:border-0 print:shadow-none">
        <header className="grid gap-6 border-b border-black/20 pb-4 sm:grid-cols-2">
          <InvoicePrintSupplierBlock
            logoUrl={organisation.logo_url}
            logoAlt={organisation.name}
            supplier={supplier}
          />
          <div className="space-y-1 sm:text-right">
            {taxSplit ? <p className="text-lg font-semibold">Tax Invoice</p> : null}
            {invoiceNumber ? (
              <p>
                <span className="font-medium">Invoice No:</span> {invoiceNumber}
              </p>
            ) : null}
            {taxSplit && supplierVatNumber ? (
              <p>
                <span className="font-medium">VAT No:</span> {supplierVatNumber}
              </p>
            ) : null}
            <p>
              <span className="font-medium">Date:</span> {invoiceDate}
            </p>
            <p>
              <span className="font-medium">Service from</span> {servicePeriod}
            </p>
          </div>
        </header>

        <section className="mt-5 space-y-1 leading-snug">
          <p className="text-xs font-semibold tracking-wide">INVOICE TO</p>
          <p className="text-base font-semibold">{companyName}</p>
          {companyAddress ? (
            companyAddress.split(/\n+/).map((line) => <p key={line}>{line}</p>)
          ) : null}
          {companyPhone ? <p>{companyPhone}</p> : null}
          {coverMeta.length > 0 ? (
            <div className="space-y-0.5 pt-1 text-xs uppercase tracking-wide">
              {coverMeta.map((line) => (
                <p key={line.label}>
                  {line.label}: {line.value}
                </p>
              ))}
            </div>
          ) : null}
          <p>{servicePeriod}</p>
        </section>

        <div className="mt-6 space-y-3 md:hidden print:hidden">
          {rows.length === 0 ? (
            <p className="py-6 text-center text-muted-foreground">No line items</p>
          ) : (
            rows.map((row) => (
              <div
                key={row.lineNumber}
                className="min-w-0 rounded-lg border border-black/15 p-3 text-sm leading-snug"
              >
                <div className="flex items-start justify-between gap-3">
                  <p className="font-medium tabular-nums">#{row.lineNumber}</p>
                  <p className="font-semibold tabular-nums whitespace-nowrap">
                    {row.amount}
                  </p>
                </div>
                <dl className="mt-2 grid grid-cols-[4.25rem_minmax(0,1fr)] gap-x-3 gap-y-1">
                  <dt className="text-xs text-muted-foreground">Date</dt>
                  <dd className="min-w-0 tabular-nums">{row.date}</dd>
                  <dt className="text-xs text-muted-foreground">Time</dt>
                  <dd className="min-w-0 tabular-nums">{row.time}</dd>
                  <dt className="text-xs text-muted-foreground">Company</dt>
                  <dd className="min-w-0 break-words font-medium">{row.company}</dd>
                  <dt className="text-xs text-muted-foreground">Pax</dt>
                  <dd className="min-w-0 tabular-nums">{row.pax}</dd>
                  <dt className="text-xs text-muted-foreground">Area</dt>
                  <dd className="min-w-0 break-words">{row.area}</dd>
                </dl>
              </div>
            ))
          )}
        </div>

        <table className="mt-6 hidden w-full border-collapse text-sm md:table print:table">
          <thead>
            <tr className="border-b border-black/30 text-left text-xs uppercase">
              <th className="w-10 py-2 pr-2 font-semibold">N0.</th>
              <th className="py-2 pr-2 font-semibold">DATE</th>
              <th className="py-2 pr-2 font-semibold">TIME</th>
              <th className="py-2 pr-2 font-semibold">COMPANY</th>
              <th className="w-12 py-2 pr-2 font-semibold">PAX</th>
              <th className="py-2 pr-2 font-semibold">Area</th>
              <th className="py-2 text-right font-semibold">AMOUNT</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-6 text-center text-muted-foreground">
                  No line items
                </td>
              </tr>
            ) : (
              rows.map((row) => (
                <tr key={row.lineNumber} className="border-b border-black/10 align-top">
                  <td className="py-2 pr-2 tabular-nums">{row.lineNumber}</td>
                  <td className="py-2 pr-2 whitespace-nowrap">{row.date}</td>
                  <td className="py-2 pr-2 whitespace-nowrap">{row.time}</td>
                  <td className="py-2 pr-2">{row.company}</td>
                  <td className="py-2 pr-2 tabular-nums">{row.pax}</td>
                  <td className="py-2 pr-2">{row.area}</td>
                  <td className="py-2 text-right tabular-nums whitespace-nowrap">
                    {row.amount}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>

        <footer className="mt-4 space-y-6">
          <div
            className={
              shownSplit
                ? "flex flex-col items-end gap-1 border-t border-black/20 pt-3"
                : "flex justify-end border-t border-black/20 pt-3"
            }
          >
            {shownSplit ? (
              <div className="space-y-0.5 text-sm tabular-nums" data-invoice-vat={taxSplit ? "snapshot" : "draft-preview"}>
                {draftSplit ? <p className="text-right text-xs text-muted-foreground">VAT preview (draft, not stored)</p> : null}
                <p className="flex justify-end gap-6">
                  <span>Subtotal (excl. VAT)</span>
                  <span>{formatZarAmount(shownSplit.subtotalExVat)}</span>
                </p>
                <p className="flex justify-end gap-6">
                  <span>VAT {formatVatRate(shownSplit.rate)}%</span>
                  <span>{formatZarAmount(shownSplit.vatAmount)}</span>
                </p>
              </div>
            ) : null}
            <p className="text-base font-semibold">
              Total:{" "}
              <span className="ml-6 tabular-nums">
                {formatZarAmount(invoice.total)}
              </span>
            </p>
          </div>

          <InvoicePrintBankingBlock banking={banking} />

          <InvoicePrintContactBlock contact={contact} />
        </footer>
      </article>
    </div>
  );
}
