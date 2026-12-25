"use client";

import { formatMoney } from "@/lib/money";
import { zodResolver } from "@hookform/resolvers/zod";
import type { ColumnDef } from "@tanstack/react-table";
import { useQuery } from "@tanstack/react-query";
import { Building2 } from "lucide-react";
import { useEffect, useMemo } from "react";
import { useForm } from "react-hook-form";

import { useOrg } from "@/components/layout/org-context";
import { EntityCrudPage } from "@/components/shared/entity-crud-page";
import { StatusBadge } from "@/components/shared/status-badge";
import { SelectField, TextAreaField, TextField } from "@/components/forms/form-fields";
import { BusyButton } from "@/components/ui/busy-button";
import {
  defaultEffectiveFromDate,
  pickDefaultEffectiveFrom,
  tripRateChanged,
  latestTripRateCard,
} from "@/features/companies/lib/company-trip-rate";
import {
  companySchema,
  type CompanyValues,
} from "@/features/companies/schemas/company";
import { useActiveOrgId } from "@/hooks/use-active-org-id";
import { ENTITY_STATUSES, STATUS_LABELS } from "@/lib/constants";
import {
  createCompanyWithOptionalTripRate,
  deleteCompany,
  listCompanies,
  getEarliestUnbilledTripDate,
  listCompanyTripRateCards,
  restoreCompany,
  updateCompanyWithOptionalTripRate,
  type CompanyTripRateInput,
} from "@/services/companies.service";
import type { Company, RateCard } from "@/types";
import { queryKeys } from "@/utils/query";

const statusOptions = ENTITY_STATUSES.map((status) => ({
  label: STATUS_LABELS[status],
  value: status,
}));

function emptyToNull(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function parseTripRate(
  values: CompanyValues,
  latest: RateCard | null
): CompanyTripRateInput | null {
  const raw = values.default_trip_rate_zar?.trim();
  if (!raw) return null;
  const amount = Number.parseFloat(raw);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const effectiveFrom =
    values.trip_rate_effective_from?.trim() || defaultEffectiveFromDate();
  if (!tripRateChanged(latest, amount, effectiveFrom)) return null;
  return { unitAmount: amount, effectiveFrom };
}

export function CompanyForm({
  organisationId,
  initial,
  onSubmit,
  submitting,
  canSetTripRate,
}: {
  organisationId: string;
  initial?: Company;
  onSubmit: (values: Record<string, unknown>) => void;
  submitting: boolean;
  /** rate_cards:manage (admin/manager). Others never see or send the trip rate. */
  canSetTripRate: boolean;
}) {
  const ratesQuery = useQuery({
    queryKey: ["company-trip-rates", organisationId, initial?.id],
    queryFn: () => listCompanyTripRateCards(organisationId, initial!.id),
    enabled: canSetTripRate && Boolean(initial?.id),
  });

  const latestRate = useMemo(
    () => latestTripRateCard(ratesQuery.data ?? []),
    [ratesQuery.data]
  );

  const earliestQuery = useQuery({
    queryKey: ["company-earliest-unbilled", organisationId, initial?.id],
    queryFn: () => getEarliestUnbilledTripDate(organisationId, initial!.id),
    enabled: canSetTripRate && Boolean(initial?.id),
  });

  const form = useForm<CompanyValues>({
    resolver: zodResolver(companySchema),
    defaultValues: {
      name: initial?.name ?? "",
      code: initial?.code ?? "",
      contact_name: initial?.contact_name ?? "",
      contact_email: initial?.contact_email ?? "",
      contact_phone: initial?.contact_phone ?? "",
      address: initial?.address ?? "",
      status: initial?.status ?? "active",
      default_trip_rate_zar: "",
      trip_rate_effective_from: defaultEffectiveFromDate(),
    },
  });

  // Prefill the current rate and the earliest unbilled trip date once loaded
  // (fields stay editable; untouched values are not re-sent).
  useEffect(() => {
    if (latestRate && !form.getFieldState("default_trip_rate_zar").isDirty) {
      form.setValue("default_trip_rate_zar", String(Number(latestRate.unit_amount)));
    }
  }, [latestRate, form]);

  useEffect(() => {
    if (!initial?.id || earliestQuery.isLoading) return;
    if (form.getFieldState("trip_rate_effective_from").isDirty) return;
    const fallback = latestRate?.effective_from ?? null;
    form.setValue(
      "trip_rate_effective_from",
      pickDefaultEffectiveFrom(earliestQuery.data ?? fallback)
    );
  }, [initial?.id, earliestQuery.isLoading, earliestQuery.data, latestRate, form]);

  return (
    <form
      className="space-y-4"
      onSubmit={form.handleSubmit((values) => {
        const tripRate = canSetTripRate ? parseTripRate(values, latestRate) : null;
        onSubmit({
          company: {
            name: values.name.trim(),
            code: emptyToNull(values.code),
            contact_name: emptyToNull(values.contact_name),
            contact_email: emptyToNull(values.contact_email),
            contact_phone: emptyToNull(values.contact_phone),
            address: emptyToNull(values.address),
            status: values.status,
          },
          tripRate,
        });
      })}
    >
      <TextField control={form.control} name="name" label="Name" />
      <TextField control={form.control} name="code" label="Code" />
      <TextField control={form.control} name="contact_name" label="Contact name" />
      <TextField
        control={form.control}
        name="contact_email"
        label="Contact email"
        type="email"
      />
      <TextField
        control={form.control}
        name="contact_phone"
        label="Contact phone"
      />
      <TextAreaField control={form.control} name="address" label="Address" />
      <SelectField
        control={form.control}
        name="status"
        label="Status"
        options={statusOptions}
      />

      {canSetTripRate ? (
        <div
          className="rounded-lg border bg-muted/30 p-3 space-y-3"
          data-testid="company-trip-rate"
        >
          <div>
            <p className="text-sm font-medium">Default trip rate (ZAR)</p>
            <p className="text-xs text-muted-foreground">
              Saved as a rate card (effective-dated). Keeping the same effective date
              corrects that card; a new date starts a new card. Draft invoices from that
              date are re-priced; issued invoices never change.
            </p>
            {initial && latestRate ? (
              <p className="mt-1 text-xs text-muted-foreground">
                Current trip rate: {formatMoney(latestRate.unit_amount, "ZAR")} effective{" "}
                {latestRate.effective_from}
              </p>
          ) : null}
        </div>
        <TextField
          control={form.control}
          name="default_trip_rate_zar"
          label="Trip rate (ZAR)"
          type="number"
          placeholder={initial ? "Leave unchanged to keep current rate" : "e.g. 300"}
        />
        <TextField
          control={form.control}
          name="trip_rate_effective_from"
          label="Rate effective from"
          type="date"
        />
      </div>
      ) : null}

      <BusyButton type="submit" pending={submitting} pendingLabel="Saving…" className="w-full">
        Save
      </BusyButton>
    </form>
  );
}

export function CompaniesPage() {
  const { can } = useOrg();
  const organisationId = useActiveOrgId();
  const canManage = can("companies:manage");

  const columns = useMemo<ColumnDef<Company, unknown>[]>(
    () => [
      { accessorKey: "name", header: "Name" },
      { accessorKey: "code", header: "Code" },
      { accessorKey: "contact_name", header: "Contact" },
      { accessorKey: "contact_email", header: "Email" },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
    ],
    []
  );

  return (
    <EntityCrudPage<Company>
      title="Companies"
      description="Manage client companies for the active organisation."
      organisationId={organisationId}
      queryKey={
        organisationId
          ? queryKeys.companies(organisationId)
          : ["companies", "none"]
      }
      columns={columns}
      list={listCompanies}
      create={
        canManage && organisationId
          ? async (_orgId, values) => {
              const payload = values as {
                company: Parameters<typeof createCompanyWithOptionalTripRate>[1];
                tripRate: CompanyTripRateInput | null;
              };
              return createCompanyWithOptionalTripRate(
                organisationId,
                payload.company,
                payload.tripRate
              );
            }
          : undefined
      }
      update={
        canManage && organisationId
          ? async (id, values) => {
              const payload = values as {
                company: Partial<Parameters<typeof createCompanyWithOptionalTripRate>[1]>;
                tripRate: CompanyTripRateInput | null;
              };
              return updateCompanyWithOptionalTripRate(
                id,
                organisationId,
                payload.company,
                payload.tripRate
              );
            }
          : undefined
      }
      remove={canManage ? deleteCompany : undefined}
      restore={canManage ? restoreCompany : undefined}
      canManage={canManage}
      searchFilter={(row, query) =>
        [row.name, row.code, row.contact_name, row.contact_email]
          .filter(Boolean)
          .join(" ")
          .toLowerCase()
          .includes(query)
      }
      emptyIcon={Building2}
      createLabel="Add company"
      renderForm={({ initial, onSubmit, submitting }) =>
        organisationId ? (
          <CompanyForm
            key={initial?.id ?? "create"}
            organisationId={organisationId}
            initial={initial}
            onSubmit={onSubmit}
            submitting={submitting}
            canSetTripRate={can("rate_cards:manage")}
          />
        ) : null
      }
    />
  );
}
