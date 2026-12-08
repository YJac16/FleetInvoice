import type { ResolvedDateRange } from "@/lib/date-range/sast-range";
import { invoicePeriodOverlapBoundsForRange } from "@/lib/date-range/supabase-bounds";
import { createClient } from "@/lib/supabase/client";
import { sortInvoiceLinesChronologically } from "@/features/invoices/lib/invoice-line-sort";
import type { InvoiceTripEmbed } from "@/features/invoices/lib/invoice-trip-row";
import {
  listTenantRows,
  type ListTenantOptions,
} from "@/services/tenant-entity.service";
import { isMissingRpcError } from "@/features/trips/lib/waybill-billing-readiness";
import type { Invoice, InvoiceLine } from "@/types";

export { mondayOfWeek, weekPeriodEnd, isFilledAtInWeek } from "@/features/invoices/lib/week";

const TABLE = "invoices";

const INVOICE_SELECT =
  "*, companies:company_id (id, name), drivers:driver_id (id, full_name, owner_tag)";

export type ListInvoicesOptions = ListTenantOptions & {
  dateRange?: ResolvedDateRange;
};

export function listInvoices(
  organisationId: string,
  options?: ListInvoicesOptions
) {
  const { dateRange, ...listOptions } = options ?? {};
  return listTenantRows<Invoice>(TABLE, organisationId, {
    orderBy: "period_start",
    orderAscending: false,
    select: INVOICE_SELECT,
    ...listOptions,
    ...(dateRange
      ? (() => {
          const bounds = invoicePeriodOverlapBoundsForRange(dateRange);
          return {
            periodEndGte: bounds.periodEndGte,
            periodStartLte: bounds.periodStartLte,
          };
        })()
      : {}),
  });
}

export async function getInvoice(
  organisationId: string,
  invoiceId: string
): Promise<Invoice | null> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from(TABLE)
    .select(INVOICE_SELECT)
    .eq("organisation_id", organisationId)
    .eq("id", invoiceId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw error;
  return data as Invoice | null;
}

export async function listInvoiceLines(
  organisationId: string,
  invoiceId: string
): Promise<InvoiceLine[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("invoice_lines")
    .select("*")
    .eq("organisation_id", organisationId)
    .eq("invoice_id", invoiceId);
  if (error) throw error;
  return sortInvoiceLinesChronologically((data ?? []) as InvoiceLine[]);
}

const INVOICE_LINE_TRIP_COLUMNS = `
    id,
    planned_start,
    notes,
    service_locations,
    companies:company_id ( name ),
    routes:route_id ( name ),
    trip_passengers ( id, status ),
    trip_assignments (
      drivers:driver_id ( full_name ),
      vehicles:vehicle_id ( registration_number )
    )
`;

// Void invoices keep their trip in voided_trip_id (00097), so the print view
// embeds both and falls back to the voided trip.
const INVOICE_LINE_TRIP_SELECT = `
  *,
  trips:trip_id (${INVOICE_LINE_TRIP_COLUMNS}),
  voided_trips:voided_trip_id (${INVOICE_LINE_TRIP_COLUMNS})
`;

export type InvoiceLineWithTrip = InvoiceLine & {
  trips?: InvoiceTripEmbed | null;
};

type InvoiceLineWithTripRow = InvoiceLineWithTrip & {
  voided_trips?: InvoiceTripEmbed | null;
};

export function coalesceInvoiceLineTrips(
  rows: InvoiceLineWithTripRow[]
): InvoiceLineWithTrip[] {
  return rows.map(({ voided_trips, ...line }) => ({
    ...line,
    trips: line.trips ?? voided_trips ?? null,
  }));
}

export async function listInvoiceLinesWithTrips(
  organisationId: string,
  invoiceId: string
): Promise<InvoiceLineWithTrip[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("invoice_lines")
    .select(INVOICE_LINE_TRIP_SELECT)
    .eq("organisation_id", organisationId)
    .eq("invoice_id", invoiceId);
  if (error) throw error;
  return sortInvoiceLinesChronologically(
    coalesceInvoiceLineTrips((data ?? []) as InvoiceLineWithTripRow[])
  );
}

// generate_weekly_fuel_invoice is service_role only from 00107 (GO.md
// 10.9.2): no client wrapper.

/**
 * Fill-ups of the company in the period with no slip amount: the period
 * invoice skips them (00108). Count only, no money. Returns 0 when the RPC is
 * not deployed yet (pre-00107 DB), so generation is never blocked by it.
 */
export async function countUnpricedFuelFillups(
  organisationId: string,
  companyId: string,
  periodStart: string,
  periodEnd: string
): Promise<number> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("count_unpriced_fuel_fillups", {
    p_organisation_id: organisationId,
    p_company_id: companyId,
    p_period_start: periodStart,
    p_period_end: periodEnd,
  });
  if (error) {
    if (isMissingRpcError(error)) return 0;
    throw error;
  }
  return Number(data ?? 0);
}

export async function generatePeriodInvoice(
  organisationId: string,
  companyId: string,
  periodStart: string,
  periodEnd: string
): Promise<Invoice> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("generate_period_invoice", {
    p_organisation_id: organisationId,
    p_company_id: companyId,
    p_period_start: periodStart,
    p_period_end: periodEnd,
  });
  if (error) throw error;
  return data as Invoice;
}

export async function generateDriverWeeklyInvoice(
  organisationId: string,
  driverId: string,
  periodStart: string,
  periodEnd: string
): Promise<Invoice> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("generate_driver_weekly_invoice", {
    p_organisation_id: organisationId,
    p_driver_id: driverId,
    p_period_start: periodStart,
    p_period_end: periodEnd,
  });
  if (error) throw error;
  return data as Invoice;
}

export async function setInvoiceStatus(
  invoiceId: string,
  status: Invoice["status"]
): Promise<Invoice> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("set_invoice_status", {
    p_invoice_id: invoiceId,
    p_status: status,
  });
  if (error) throw error;
  return data as Invoice;
}

export async function updateInvoiceLineArea(
  lineId: string,
  area: string
): Promise<InvoiceLine> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("update_invoice_line_area", {
    p_line_id: lineId,
    p_area: area,
  });
  if (error) throw error;
  return data as InvoiceLine;
}

export async function updateDraftInvoiceLine(
  lineId: string,
  description: string,
  quantity: number,
  unitPrice: number
): Promise<InvoiceLine> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("update_draft_invoice_line", {
    p_line_id: lineId,
    p_description: description,
    p_quantity: quantity,
    p_unit_price: unitPrice,
  });
  if (error) throw error;
  return data as InvoiceLine;
}
