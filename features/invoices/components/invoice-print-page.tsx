"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";

import { AdminLoadError, AdminLoading } from "@/components/admin/admin-loading";
import { useOrg } from "@/components/layout/org-context";
import { EmptyState } from "@/components/shared/empty-state";
import { InvoicePrintView } from "@/features/invoices/components/invoice-print-view";
import { canReadInvoiceBanking } from "@/features/settings/lib/org-settings-merge";
import { resolveInvoicePrintSettings } from "@/features/invoices/lib/invoice-print-settings";
import { useActiveOrgId } from "@/hooks/use-active-org-id";
import { getCompany } from "@/services/companies.service";
import { getDriverInvoicePrintOverride } from "@/services/driver-invoice-print-override.service";
import {
  getInvoice,
  listInvoiceLinesWithTrips,
} from "@/services/invoices.service";
import { getOrganisationWithBanking } from "@/services/organisations.service";
import { getOrgInvoiceTaxRow } from "@/services/org-company.service";
import { draftTaxPreview } from "@/features/invoices/lib/invoice-tax";
import { queryKeys } from "@/utils/query";

export function InvoicePrintPage({
  invoiceId,
  backHref,
  portal = "ops",
  autoPrint = false,
  emailDeliveryConfigured = false,
  rejectDriverInvoice = false,
  omitDriverAndVehicle = false,
}: {
  invoiceId: string;
  backHref: string;
  portal?: "ops" | "company";
  autoPrint?: boolean;
  emailDeliveryConfigured?: boolean;
  /** Company portal: a driver invoice is not this user's document. */
  rejectDriverInvoice?: boolean;
  /** Company portal: do not print driver name or vehicle registration. */
  omitDriverAndVehicle?: boolean;
}) {
  const { can, activeRole, isPlatformOwner } = useOrg();
  const bankingAllowed = canReadInvoiceBanking(activeRole, isPlatformOwner);
  const organisationId = useActiveOrgId();
  const canView = can("invoices:view");
  const canSendEmail = can("invoices:manage");

  const orgQuery = useQuery({
    queryKey: organisationId
      ? ["organisation", organisationId, "print", bankingAllowed]
      : ["organisation", "none"],
    queryFn: () => getOrganisationWithBanking(organisationId!, bankingAllowed),
    enabled: Boolean(organisationId) && canView,
  });

  const invoiceQuery = useQuery({
    queryKey:
      organisationId && invoiceId
        ? [...queryKeys.invoices(organisationId), invoiceId]
        : ["invoice", "none"],
    queryFn: () => getInvoice(organisationId!, invoiceId),
    enabled: Boolean(organisationId && invoiceId) && canView,
  });

  const companyQuery = useQuery({
    queryKey:
      organisationId && invoiceQuery.data?.company_id
        ? ["company", organisationId, invoiceQuery.data.company_id]
        : ["company", "none"],
    queryFn: () =>
      getCompany(organisationId!, invoiceQuery.data!.company_id),
    enabled: Boolean(organisationId && invoiceQuery.data?.company_id) && canView,
  });

  const driverId = rejectDriverInvoice ? null : invoiceQuery.data?.driver_id ?? null;
  const driverOverrideQuery = useQuery({
    queryKey:
      organisationId && driverId
        ? ["driver-invoice-print-override", organisationId, driverId]
        : ["driver-invoice-print-override", "none"],
    queryFn: () => getDriverInvoicePrintOverride(organisationId!, driverId!),
    enabled: Boolean(organisationId && driverId) && canView,
    retry: false,
  });

  // Supplier VAT number (tax invoices) and the live setting (draft preview only). Not fetched for
  // invoices that print as today. Admin and manager only (RLS); anyone else gets null.
  const wantsTax =
    invoiceQuery.data?.vat_enabled === true || invoiceQuery.data?.status === "draft";
  const taxQuery = useQuery({
    queryKey: ["org-invoice-tax", organisationId],
    queryFn: () => getOrgInvoiceTaxRow(organisationId!),
    enabled: Boolean(organisationId) && canView && wantsTax,
    retry: false,
  });

  const linesQuery = useQuery({
    queryKey:
      organisationId && invoiceId
        ? queryKeys.invoiceLines(organisationId, invoiceId)
        : ["invoice-lines", "none"],
    queryFn: () => listInvoiceLinesWithTrips(organisationId!, invoiceId),
    enabled: Boolean(organisationId && invoiceId) && canView,
  });

  if (!canView) {
    return (
      <div data-invoice-print-state="no_access">
        <EmptyState
          title="No access"
          description="You do not have permission to view invoices."
        />
      </div>
    );
  }

  if (!organisationId) {
    return (
      <div data-invoice-print-state="no_access">
        <EmptyState
          title="No organisation"
          description="Select an organisation to print invoices."
        />
      </div>
    );
  }

  const hasPreview =
    orgQuery.data != null &&
    invoiceQuery.data != null &&
    linesQuery.data != null;
  const companyStillNeeded =
    Boolean(invoiceQuery.data?.company_id) &&
    companyQuery.data == null &&
    companyQuery.isLoading;
  const previewLoading =
    companyStillNeeded ||
    (!hasPreview &&
      (orgQuery.isLoading ||
        invoiceQuery.isLoading ||
        linesQuery.isLoading ||
        companyQuery.isLoading)) ||
    driverOverrideQuery.isLoading;
  const previewFailed =
    !hasPreview &&
    (orgQuery.isError || invoiceQuery.isError || linesQuery.isError);
  const previewRetrying =
    previewFailed &&
    (orgQuery.isFetching || invoiceQuery.isFetching || linesQuery.isFetching);

  if (previewLoading || previewRetrying) {
    return (
      <div className="p-6">
        <AdminLoading label="Loading invoice preview" rows={8} />
      </div>
    );
  }

  if (previewFailed) {
    return (
      <div className="space-y-4 p-6" data-invoice-print-state="load_error">
        <AdminLoadError
          error={invoiceQuery.error ?? orgQuery.error ?? linesQuery.error}
          onRetry={() => {
            void orgQuery.refetch();
            void invoiceQuery.refetch();
            void linesQuery.refetch();
          }}
        />
        <Link href={backHref} className="text-sm underline">
          Back to invoices
        </Link>
      </div>
    );
  }

  // Never print with org banking when the driver override could not be read:
  // that could put the wrong party's account on the invoice.
  if (driverOverrideQuery.isError) {
    return (
      <div className="space-y-4 p-6" data-invoice-print-state="issuer_error">
        <EmptyState
          title="Could not load invoice issuer"
          description="The driver's invoice issuer details could not be loaded, so this invoice cannot be printed. Try again, or contact an administrator."
        />
        <Link href={backHref} className="text-sm underline">
          Back to invoices
        </Link>
      </div>
    );
  }

  const invoice = invoiceQuery.data;
  const organisation = orgQuery.data;

  if (!invoice || !organisation || (rejectDriverInvoice && invoice.driver_id)) {
    return (
      <div className="space-y-4 p-6" data-invoice-print-state="not_found">
        <EmptyState
          title="Not found"
          description="This invoice is missing or you cannot access it."
        />
        <Link href={backHref} className="text-sm underline">
          Back to invoices
        </Link>
      </div>
    );
  }

  return (
    <InvoicePrintView
      organisation={organisation}
      company={companyQuery.data ?? null}
      invoice={invoice}
      lines={linesQuery.data ?? []}
      printSettings={resolveInvoicePrintSettings(
        organisation,
        driverOverrideQuery.data ?? null,
        invoice
      )}
      backHref={backHref}
      portal={portal}
      autoPrint={autoPrint}
      emailDeliveryConfigured={emailDeliveryConfigured}
      canSendEmail={canSendEmail}
      omitDriverAndVehicle={omitDriverAndVehicle}
      tax={
        wantsTax
          ? {
              supplierVatNumber: taxQuery.data?.company_vat_number ?? null,
              draftPreview:
                taxQuery.data?.invoice_vat_enabled && invoice.status === "draft"
                  ? draftTaxPreview(invoice.total, Number(taxQuery.data.invoice_vat_rate))
                  : null,
            }
          : undefined
      }
    />
  );
}
