"use client";

import { formatMoney } from "@/lib/money";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";

import { AdminQueryGate } from "@/components/admin/admin-loading";
import { BusyButton } from "@/components/ui/busy-button";
import { CsvExportButton } from "@/features/settings/components/csv-export-button";
import { invoicesCsv } from "@/features/settings/lib/insights-branding";
import { useOrg } from "@/components/layout/org-context";
import { FormDialog } from "@/components/forms/form-dialog";
import { SelectField, TextField } from "@/components/forms/form-fields";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { voidInvoiceDescription } from "@/features/invoices/lib/void-invoice-confirm";
import { DataTable } from "@/components/shared/data-table";
import { EmptyState } from "@/components/shared/empty-state";
import { MobileFilters } from "@/components/shared/mobile-filters";
import { RowActionsMenu } from "@/components/shared/row-actions-menu";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { formatRangeLabel } from "@/lib/date-range/sast-range";
import {
  generateDriverWeeklyInvoiceSchema,
  generatePeriodInvoiceSchema,
  type GenerateDriverWeeklyInvoiceValues,
  type GeneratePeriodInvoiceValues,
} from "@/features/invoices/schemas/invoice";
import {
  formatInvoiceDatePreview,
  formatServiceWeekLabel,
} from "@/features/invoices/lib/service-week";
import { useActiveOrgId } from "@/hooks/use-active-org-id";
import { useEntityOptions } from "@/hooks/use-entity-options";
import { listDrivers } from "@/services/drivers.service";
import {
  FUEL_CHECKLIST_HREF,
  fuelSkipWarningMessage,
} from "@/features/invoices/lib/fuel-skip-warning";
import {
  countUnpricedFuelFillups,
  generateDriverWeeklyInvoice,
  generatePeriodInvoice,
  listInvoiceLinesWithTrips,
  listInvoices,
  mondayOfWeek,
  setInvoiceStatus,
  weekPeriodEnd,
} from "@/services/invoices.service";
import type { Invoice } from "@/types";
import { OwnerBadge } from "@/components/shared/owner-badge";
import { resolveInvoiceOwner, type OwnerFilter } from "@/lib/owner-tag";
import { buildInvoicePrintRows } from "@/features/invoices/lib/invoice-print-rows";
import { InvoiceDraftLineEditor } from "@/features/invoices/components/invoice-draft-line-editor";
import { InvoiceLineAreaEditor } from "@/features/invoices/components/invoice-line-area-editor";
import {
  InvoiceListFilters,
  InvoiceSortToggle,
} from "@/features/invoices/components/invoice-list-filters";
import {
  DEFAULT_INVOICE_LIST_FILTERS,
  compareInvoicesByPeriodEnd,
  matchesInvoiceOwnerFilter,
  matchesInvoiceStatusFilter,
  type InvoiceSortOrder,
  type InvoiceStatusFilter,
} from "@/features/invoices/lib/invoice-list-filters";
import { DateRangeFilter } from "@/components/shared/date-range-filter";
import { useDateRangeFilter } from "@/hooks/use-date-range-filter";
import {
  isRangeQueryRefreshing,
  useShowListSkeleton,
} from "@/hooks/use-list-query-skeleton";
import { RangeQueryBody } from "@/components/shared/range-query-body";
import { primaryRouteQueryMeta } from "@/lib/react-query/primary-route-meta";
import { getErrorMessage } from "@/utils/errors";
import { formatDate } from "@/utils/format";
import { queryKeys } from "@/utils/query";

function GenerateDriverWeeklyInvoiceForm({
  organisationId,
  onDone,
}: {
  organisationId: string;
  onDone: () => void;
}) {
  const weekStart = mondayOfWeek();
  const form = useForm<GenerateDriverWeeklyInvoiceValues>({
    resolver: zodResolver(generateDriverWeeklyInvoiceSchema),
    defaultValues: {
      driver_id: "",
      period_start: weekStart,
      period_end: weekPeriodEnd(weekStart),
    },
  });

  const driversQuery = useQuery({
    queryKey: ["drivers", organisationId],
    queryFn: () => listDrivers(organisationId),
    enabled: Boolean(organisationId),
  });

  const driverOptions = useMemo(
    () =>
      (driversQuery.data ?? []).map((driver) => ({
        label: driver.full_name,
        value: driver.id,
      })),
    [driversQuery.data]
  );

  const periodStart = form.watch("period_start");

  useEffect(() => {
    if (!periodStart) return;
    form.setValue("period_end", weekPeriodEnd(periodStart), {
      shouldValidate: true,
    });
  }, [periodStart, form]);

  const weekLabel = periodStart ? formatServiceWeekLabel(periodStart) : "";
  const invoiceDatePreview = periodStart
    ? formatInvoiceDatePreview(periodStart)
    : "—";

  const mutation = useMutation({
    mutationFn: (values: GenerateDriverWeeklyInvoiceValues) =>
      generateDriverWeeklyInvoice(
        organisationId,
        values.driver_id,
        values.period_start,
        values.period_end
      ),
    onSuccess: (invoice) => {
      toast.success(
        `Invoice ${invoice.status} — total ${formatMoney(invoice.total, invoice.currency)}`
      );
      onDone();
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  return (
    <form
      className="space-y-4"
      onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
    >
      <SelectField
        control={form.control}
        name="driver_id"
        label="Driver"
        options={driverOptions}
        placeholder={driversQuery.isLoading ? "Loading drivers…" : "Select driver"}
      />
      <div className="space-y-2">
        <TextField
          control={form.control}
          name="period_start"
          label="Service week (Monday)"
          type="date"
        />
        {weekLabel ? (
          <p className="text-sm text-muted-foreground">{weekLabel}</p>
        ) : null}
        <p className="text-xs text-muted-foreground">
          One invoice for this driver and week; trip companies appear as line labels.
          Bill-to stays WCL. Invoice date on print will be{" "}
          <span className="font-medium text-foreground">{invoiceDatePreview}</span>{" "}
          (Monday after the week).
        </p>
      </div>
      <input type="hidden" {...form.register("period_end")} />
      <BusyButton
        type="submit"
        className="w-full"
        pending={mutation.isPending}
        pendingLabel="Generating…"
      >
        Generate driver week
      </BusyButton>
    </form>
  );
}

export function GeneratePeriodInvoiceForm({
  organisationId,
  onDone,
}: {
  organisationId: string;
  onDone: () => void;
}) {
  const { companies } = useEntityOptions(organisationId);
  const weekStart = mondayOfWeek();
  const form = useForm<GeneratePeriodInvoiceValues>({
    resolver: zodResolver(generatePeriodInvoiceSchema),
    defaultValues: {
      company_id: "",
      period_start: weekStart,
      period_end: weekPeriodEnd(weekStart),
    },
  });

  const periodStart = form.watch("period_start");

  useEffect(() => {
    if (!periodStart) return;
    form.setValue("period_end", weekPeriodEnd(periodStart), {
      shouldValidate: true,
    });
  }, [periodStart, form]);

  const weekLabel = periodStart ? formatServiceWeekLabel(periodStart) : "";
  const invoiceDatePreview = periodStart
    ? formatInvoiceDatePreview(periodStart)
    : "—";

  const submitLock = useRef(false);
  // GO.md 10.9.1: warn before generating when fill-ups will be skipped.
  const [skipWarning, setSkipWarning] = useState<{
    message: string;
    values: GeneratePeriodInvoiceValues;
  } | null>(null);

  const mutation = useMutation({
    mutationFn: (values: GeneratePeriodInvoiceValues) =>
      generatePeriodInvoice(
        organisationId,
        values.company_id,
        values.period_start,
        values.period_end
      ),
    onSuccess: (invoice) => {
      toast.success(
        `Invoice ${invoice.status} — total ${formatMoney(invoice.total, invoice.currency)}`
      );
      onDone();
    },
    onError: (error) => toast.error(getErrorMessage(error)),
    onSettled: () => {
      submitLock.current = false;
    },
  });

  return (
    <form
      className="space-y-4"
      onSubmit={form.handleSubmit(async (values) => {
        if (submitLock.current || mutation.isPending) return;
        submitLock.current = true;
        let unpriced: number;
        try {
          unpriced = await countUnpricedFuelFillups(
            organisationId,
            values.company_id,
            values.period_start,
            values.period_end
          );
        } catch (error) {
          toast.error(getErrorMessage(error));
          submitLock.current = false;
          return;
        }
        const message = fuelSkipWarningMessage(unpriced);
        if (message) {
          setSkipWarning({ message, values });
          submitLock.current = false;
          return;
        }
        try {
          await mutation.mutateAsync(values);
        } catch {
          /* toast handled in onError */
        }
      })}
    >
      <SelectField
        control={form.control}
        name="company_id"
        label="Company"
        options={companies}
      />
      <div className="space-y-2">
        <TextField
          control={form.control}
          name="period_start"
          label="Service week (Monday)"
          type="date"
        />
        {weekLabel ? (
          <p className="text-sm text-muted-foreground">{weekLabel}</p>
        ) : null}
        <p className="text-xs text-muted-foreground">
          Service week runs Monday–Sunday. Invoice date on print will be{" "}
          <span className="font-medium text-foreground">{invoiceDatePreview}</span>{" "}
          (Monday after the week).
        </p>
      </div>
      <input type="hidden" {...form.register("period_end")} />
      {skipWarning ? (
        <div
          role="alert"
          data-testid="fuel-skip-warning"
          className="space-y-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900"
        >
          <p>
            {skipWarning.message}.{" "}
            <Link href={FUEL_CHECKLIST_HREF} className="font-medium underline">
              Open the fuel checklist
            </Link>
          </p>
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              disabled={mutation.isPending}
              onClick={async () => {
                const values = skipWarning.values;
                setSkipWarning(null);
                if (submitLock.current) return;
                submitLock.current = true;
                try {
                  await mutation.mutateAsync(values);
                } catch {
                  /* toast handled in onError */
                }
              }}
            >
              Generate anyway
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setSkipWarning(null)}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <BusyButton
          type="submit"
          className="w-full"
          pending={mutation.isPending}
          pendingLabel="Generating…"
        >
          Generate period invoice
        </BusyButton>
      )}
    </form>
  );
}

export function InvoicesPage({
  title = "Invoices",
  description = "Company invoices from fuel, trips, and rate cards.",
  printBasePath = "/invoices",
}: {
  title?: string;
  description?: string;
  /** Base path for print view links (`/invoices` or `/company/invoices`). */
  printBasePath?: string;
} = {}) {
  const { can } = useOrg();
  const organisationId = useActiveOrgId();
  const queryClient = useQueryClient();
  const canView = can("invoices:view");
  const canManage = can("invoices:manage");
  const [open, setOpen] = useState(false);
  const [driverWeekOpen, setDriverWeekOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [voidTarget, setVoidTarget] = useState<Invoice | null>(null);
  const [sortOrder, setSortOrder] = useState<InvoiceSortOrder>(
    DEFAULT_INVOICE_LIST_FILTERS.sortOrder
  );
  const [statusFilter, setStatusFilter] = useState<InvoiceStatusFilter>(
    DEFAULT_INVOICE_LIST_FILTERS.statusFilter
  );
  const [ownerFilter, setOwnerFilter] = useState<OwnerFilter>("all");
  const { range, setPreset, setCustomRange } = useDateRangeFilter("this_week");

  const invoicesQuery = useQuery({
    queryKey: organisationId
      ? queryKeys.invoices(organisationId, range.from, range.to)
      : ["invoices", "none"],
    queryFn: () => listInvoices(organisationId!, { dateRange: range }),
    enabled: Boolean(organisationId) && canView,
    placeholderData: keepPreviousData,
    meta: primaryRouteQueryMeta,
  });

  const showInvoicesSkeleton = useShowListSkeleton(invoicesQuery);
  const rangeRefreshing = isRangeQueryRefreshing(invoicesQuery);

  const linesQuery = useQuery({
    queryKey:
      organisationId && selectedId
        ? queryKeys.invoiceLines(organisationId, selectedId)
        : ["invoice-lines", "none"],
    queryFn: () => listInvoiceLinesWithTrips(organisationId!, selectedId!),
    enabled: Boolean(organisationId && selectedId),
  });

  const filteredInvoices = useMemo(() => {
    return (invoicesQuery.data ?? [])
      .filter(
        (invoice) =>
          matchesInvoiceStatusFilter(invoice, statusFilter) &&
          matchesInvoiceOwnerFilter(invoice, ownerFilter)
      )
      .sort((a, b) => compareInvoicesByPeriodEnd(a, b, sortOrder));
  }, [invoicesQuery.data, sortOrder, statusFilter, ownerFilter]);

  const ALL_FROM = "2000-01-01";
  const ALL_TO = "2099-12-31";
  const rangeIsAll = range.from === ALL_FROM && range.to === ALL_TO;
  const emptyInPeriod = (invoicesQuery.data ?? []).length === 0 && !rangeIsAll;

  const listEmptyMessage = useMemo(() => {
    if ((invoicesQuery.data ?? []).length === 0) {
      return "No invoices yet. Generate a period invoice for a company.";
    }
    return "No invoices match these filters.";
  }, [invoicesQuery.data]);

  const statusMutation = useMutation({
    mutationFn: ({
      id,
      status,
    }: {
      id: string;
      status: Invoice["status"];
    }) => setInvoiceStatus(id, status),
    onSuccess: async () => {
      toast.success("Invoice status updated");
      if (organisationId) {
        await queryClient.invalidateQueries({
          queryKey: queryKeys.invoices(organisationId),
        });
      }
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const columns = useMemo<ColumnDef<Invoice, unknown>[]>(
    () => [
      {
        id: "company",
        header: "Bill to",
        cell: ({ row }) =>
          row.original.companies?.name ?? row.original.company_id.slice(0, 8),
      },
      {
        id: "driver",
        header: "Driver",
        cell: ({ row }) =>
          row.original.drivers?.full_name ??
          (row.original.driver_id ? row.original.driver_id.slice(0, 8) : "—"),
      },
      {
        id: "owner",
        header: "Owner",
        cell: ({ row }) => <OwnerBadge owner={resolveInvoiceOwner(row.original)} />,
      },
      {
        id: "period",
        header: "Period",
        cell: ({ row }) =>
          `${formatDate(row.original.period_start)} → ${formatDate(row.original.period_end)}`,
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      {
        accessorKey: "total",
        header: "Total",
        cell: ({ row }) =>
          formatMoney(row.original.total, row.original.currency),
      },
      {
        id: "actions",
        header: "",
        cell: ({ row }) => {
          const inv = row.original;
          return (
            <div className="flex flex-wrap items-center justify-end gap-1">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setSelectedId(inv.id)}
              >
                Lines
              </Button>
              <Button
                variant="ghost"
                size="sm"
                render={<Link href={`${printBasePath}/${inv.id}/print`} />}
              >
                Print
              </Button>
              {canManage && inv.status === "issued" ? (
                <BusyButton
                  variant="outline"
                  size="sm"
                  disabled={statusMutation.isPending}
                  pending={
                    statusMutation.isPending &&
                    statusMutation.variables?.id === inv.id &&
                    statusMutation.variables?.status === "paid"
                  }
                  pendingLabel="Marking paid…"
                  onClick={() =>
                    statusMutation.mutate({ id: inv.id, status: "paid" })
                  }
                >
                  Mark paid
                </BusyButton>
              ) : null}
              {canManage &&
              (inv.status === "draft" || inv.status === "issued") ? (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label="More invoice actions"
                      />
                    }
                  >
                    ⋯
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="min-w-40">
                    <DropdownMenuItem
                      variant="destructive"
                      disabled={statusMutation.isPending}
                      onClick={() => setVoidTarget(inv)}
                    >
                      Void invoice…
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </div>
          );
        },
      },
    ],
    [canManage, printBasePath, statusMutation, setVoidTarget]
  );

  const selectedInvoice = useMemo(
    () => (invoicesQuery.data ?? []).find((inv) => inv.id === selectedId) ?? null,
    [invoicesQuery.data, selectedId]
  );

  const canEditDraftLines =
    canManage && selectedInvoice?.status === "draft" && Boolean(organisationId);

  const printRows = useMemo(
    () => buildInvoicePrintRows(linesQuery.data ?? []),
    [linesQuery.data]
  );

  type InvoiceLineRow = (typeof printRows)[number] & {
    lineId: string;
    lineType: string;
    description: string;
    quantity: number;
    unitPrice: number;
  };

  const lineColumns = useMemo<ColumnDef<InvoiceLineRow, unknown>[]>(
    () => [
      { accessorKey: "lineNumber", header: "N0." },
      { accessorKey: "date", header: "DATE" },
      { accessorKey: "time", header: "TIME" },
      { accessorKey: "company", header: "COMPANY" },
      { accessorKey: "pax", header: "PAX" },
      {
        accessorKey: "area",
        header: "Area",
        cell: ({ row }) => {
          const lineId = row.original.lineId;
          const isTrip = row.original.lineType === "trip";
          if (!canManage || !organisationId || !lineId || !isTrip) {
            return row.original.area;
          }
          return (
            <InvoiceLineAreaEditor
              organisationId={organisationId}
              lineId={lineId}
              initialArea={row.original.area === "—" ? "" : row.original.area}
              onSaved={async () => {
                await queryClient.invalidateQueries({
                  queryKey: queryKeys.invoiceLines(organisationId, selectedId!),
                });
              }}
            />
          );
        },
      },
      { accessorKey: "amount", header: "AMOUNT" },
      {
        id: "edit",
        header: "",
        cell: ({ row }) => {
          if (!canEditDraftLines) return null;
          return (
            <InvoiceDraftLineEditor
              lineId={row.original.lineId}
              initialDescription={row.original.description}
              initialQuantity={row.original.quantity}
              initialUnitPrice={row.original.unitPrice}
              onSaved={async () => {
                if (!organisationId || !selectedId) return;
                await Promise.all([
                  queryClient.invalidateQueries({
                    queryKey: queryKeys.invoiceLines(organisationId, selectedId),
                  }),
                  queryClient.invalidateQueries({
                    queryKey: queryKeys.invoices(organisationId),
                  }),
                ]);
              }}
            />
          );
        },
      },
    ],
    [canEditDraftLines, organisationId, queryClient, selectedId]
  );

  const lineTableData = useMemo(
    () =>
      (linesQuery.data ?? []).map((line, index) => {
        const printRow = printRows[index]!;
        return {
          ...printRow,
          lineId: line.id,
          lineType: line.line_type,
          description: line.description,
          quantity: line.quantity,
          unitPrice: line.unit_price,
        };
      }),
    [linesQuery.data, printRows]
  );

  if (!canView) {
    return (
      <div>
        <PageHeader title={title} description={description} />
        <EmptyState
          title="No access"
          description="You do not have permission to view invoices."
        />
      </div>
    );
  }

  return (
    <div>
      <ConfirmDialog
        open={voidTarget !== null}
        onOpenChange={(o) => {
          if (!o) setVoidTarget(null);
        }}
        title="Void this invoice?"
        description={voidTarget ? voidInvoiceDescription(voidTarget) : ""}
        confirmLabel="Void invoice"
        destructive
        loading={statusMutation.isPending}
        onConfirm={() => {
          if (!voidTarget) return;
          statusMutation.mutate(
            { id: voidTarget.id, status: "void" },
            { onSettled: () => setVoidTarget(null) }
          );
        }}
      />
      <PageHeader
        title={title}
        description={description}
        actions={
          organisationId ? (
            <div className="flex w-full flex-col items-stretch gap-2 sm:w-auto sm:items-end">
              {canManage ? (
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button variant="outline" className="hidden md:inline-flex" onClick={() => setDriverWeekOpen(true)}>
                    Generate driver week
                  </Button>
                  <Button className="min-h-11 md:min-h-8" onClick={() => setOpen(true)}>Generate period</Button>
                  <div className="md:hidden">
                    <RowActionsMenu
                      label="More invoice actions"
                      actions={[{ key: "driver-week", label: "Generate driver week", onSelect: () => setDriverWeekOpen(true) }]}
                    />
                  </div>
                </div>
              ) : null}
              <CsvExportButton
                organisationId={organisationId}
                filename="invoices"
                build={() =>
                  invoicesCsv(
                    filteredInvoices.map((i) => ({
                      invoice_number: i.invoice_number ?? null,
                      company: i.companies?.name ?? i.trip_company ?? "",
                      driver: i.drivers?.full_name ?? "",
                      period_start: i.period_start,
                      period_end: i.period_end,
                      status: i.status,
                      currency: i.currency,
                      subtotal: Number(i.subtotal),
                      total: Number(i.total),
                    }))
                  )
                }
              />
              <div className="hidden md:block">
                <InvoiceSortToggle value={sortOrder} onChange={setSortOrder} />
              </div>
            </div>
          ) : null
        }
      />

      {organisationId && canView ? (
        <div className="mb-4 flex justify-end md:block">
          <MobileFilters
            className="space-y-4"
            activeCount={
              (range.preset === "this_week" ? 0 : 1) +
              (statusFilter === DEFAULT_INVOICE_LIST_FILTERS.statusFilter ? 0 : 1) +
              (ownerFilter === "all" ? 0 : 1)
            }
            onReset={() => {
              setPreset("this_week");
              setStatusFilter(DEFAULT_INVOICE_LIST_FILTERS.statusFilter);
              setOwnerFilter("all");
            }}
          >
            <DateRangeFilter
              range={range}
              onPresetChange={setPreset}
              onCustomChange={setCustomRange}
              updating={rangeRefreshing}
            />
            {!showInvoicesSkeleton ? (
              <InvoiceListFilters
                statusFilter={statusFilter}
                onStatusFilterChange={setStatusFilter}
                ownerFilter={ownerFilter}
                onOwnerFilterChange={setOwnerFilter}
              />
            ) : null}
            <div className="md:hidden">
              <InvoiceSortToggle value={sortOrder} onChange={setSortOrder} />
            </div>
          </MobileFilters>
        </div>
      ) : null}

      {!organisationId ? (
        <EmptyState
          title="No organisation"
          description="Select an organisation to view invoices."
        />
      ) : (
        <AdminQueryGate
          label="Loading invoices"
          isLoading={showInvoicesSkeleton}
          isFetching={invoicesQuery.isFetching}
          isError={invoicesQuery.isError}
          data={invoicesQuery.data}
          error={invoicesQuery.error}
          onRetry={() => {
            void invoicesQuery.refetch();
          }}
          rows={5}
        >
          <RangeQueryBody query={invoicesQuery} refreshing={rangeRefreshing}>
            {emptyInPeriod ? (
              <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed bg-card/40 px-4 py-10 text-center text-sm text-muted-foreground">
                <p>No invoices in this period ({formatRangeLabel(range)})</p>
                <Button type="button" variant="outline" className="min-h-11" onClick={() => setCustomRange(ALL_FROM, ALL_TO)}>
                  Show all
                </Button>
              </div>
            ) : (
              <DataTable
                columns={columns}
                data={filteredInvoices}
                emptyMessage={listEmptyMessage}
              />
            )}
          </RangeQueryBody>
        </AdminQueryGate>
      )}

      {selectedId ? (
        <div className="mt-8 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-sans font-semibold text-xl">Invoice lines</h2>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="sm"
                render={
                  <Link
                    href={`${printBasePath}/${selectedId}/print?print=1`}
                  />
                }
              >
                Print preview
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setSelectedId(null)}>
                Close
              </Button>
            </div>
          </div>
          <AdminQueryGate
            label="Loading invoice lines"
            isLoading={linesQuery.isLoading}
            isFetching={linesQuery.isFetching}
            isError={linesQuery.isError}
            data={linesQuery.data}
            error={linesQuery.error}
            onRetry={() => {
              void linesQuery.refetch();
            }}
            rows={3}
            size="md"
          >
            <DataTable
              columns={lineColumns}
              data={lineTableData}
              emptyMessage="No lines on this invoice."
            />
          </AdminQueryGate>
        </div>
      ) : null}

      {organisationId ? (
        <>
          <FormDialog
            open={driverWeekOpen}
            onOpenChange={setDriverWeekOpen}
            title="Generate driver week"
            description="Creates one draft invoice for the selected driver and Monday–Sunday service week. Trip companies appear as line descriptions."
          >
            <GenerateDriverWeeklyInvoiceForm
              organisationId={organisationId}
              onDone={async () => {
                setDriverWeekOpen(false);
                await queryClient.invalidateQueries({
                  queryKey: queryKeys.invoices(organisationId),
                });
              }}
            />
          </FormDialog>
          <FormDialog
            open={open}
            onOpenChange={setOpen}
            title="Generate period invoice"
            description="Builds fuel, trip, and fixed-fee lines for the Monday–Sunday service week. Idempotent for the same company and period."
          >
            <GeneratePeriodInvoiceForm
              organisationId={organisationId}
              onDone={async () => {
                setOpen(false);
                await queryClient.invalidateQueries({
                  queryKey: queryKeys.invoices(organisationId),
                });
              }}
            />
          </FormDialog>
        </>
      ) : null}
    </div>
  );
}
