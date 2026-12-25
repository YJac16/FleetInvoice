"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { ChartCard } from "@/features/dashboard/components/dashboard-visuals";
import { mondayOfWeek } from "@/features/driver-portal/lib/dates";
import { formatZarAmount } from "@/lib/money";
import { formatIsoDateDisplay } from "@/lib/date-range/calendar-text";
import { listComplianceRenewals, type ComplianceRenewalRow } from "@/services/compliance.service";
import { getFuelRangeSummary } from "@/services/fuel-fillups.service";
import { listMyStaffTrips } from "@/services/staff-trips.service";
import dayjs from "dayjs";

const LABELS: Record<string, string> = {
  driver_license: "Driver licence",
  driver_pdp: "PrDP",
  vehicle_permit: "Operating permit",
  vehicle_disc: "Licence disc",
  vehicle_document: "Vehicle document",
};

export function complianceRowLabel(r: ComplianceRenewalRow): string {
  return r.subject_kind === "vehicle_document" && r.document_label ? r.document_label : (LABELS[r.subject_kind] ?? r.subject_kind);
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <p data-empty-chart="" className="rounded-xl border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}

/** Driver licence/PrDP and vehicle documents expiring in 30 days or already expired. Expired first. */
export function ComplianceExpiriesCard({ organisationId }: { organisationId: string }) {
  const q = useQuery({
    queryKey: ["dashboard-compliance-30", organisationId],
    queryFn: () => listComplianceRenewals(organisationId, 30),
  });
  const rows = [...(q.data ?? [])].sort((a, b) => a.days_remaining - b.days_remaining);
  const overdue = rows.filter((r) => r.days_remaining < 0).length;
  return (
    <ChartCard
      title="Compliance expiries"
      testId="compliance-expiries-card"
      aside={<span className="text-xs text-muted-foreground">next 30 days</span>}
    >
      {q.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : rows.length === 0 ? (
        <Empty>Nothing expiring in the next 30 days.</Empty>
      ) : (
        <>
          <p className="text-sm tabular-nums">
            {rows.length} {rows.length === 1 ? "item" : "items"}
            {overdue ? ` · ${overdue} expired` : ""}
          </p>
          <ul className="space-y-1.5">
            {rows.slice(0, 5).map((r) => (
              <li key={`${r.subject_kind}:${r.subject_id}:${r.expires_on}`} className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                <span className="min-w-0">
                  <span className="font-medium">{r.registration_number ?? r.subject_name}</span>{" "}
                  <span className="text-muted-foreground">{complianceRowLabel(r)}</span>
                </span>
                <span className={r.days_remaining < 0 ? "text-red-600 dark:text-red-400" : "text-muted-foreground"}>
                  {r.days_remaining < 0 ? "Expired " : ""}
                  {formatIsoDateDisplay(r.expires_on)}
                </span>
              </li>
            ))}
          </ul>
          <Link href="/compliance" className="inline-flex min-h-11 items-center text-sm font-medium text-[#0050c8] underline-offset-2 hover:underline dark:text-[#7db2ff]">
            View all
          </Link>
        </>
      )}
    </ChartCard>
  );
}

export function FuelLitresCard({ organisationId, from, toExclusive, rangeLabel }: { organisationId: string; from: string; toExclusive: string; rangeLabel: string }) {
  const q = useQuery({
    queryKey: ["dashboard-fuel", organisationId, from, toExclusive, false],
    queryFn: () => getFuelRangeSummary(organisationId, from, toExclusive, false),
  });
  const d = q.data;
  return (
    <ChartCard title="Fuel fill-ups (litres)" testId="fuel-litres-card" aside={<span className="text-xs text-muted-foreground">{rangeLabel}</span>}>
      {q.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : !d || d.fillups === 0 ? (
        <Empty>No fill-ups in this period.</Empty>
      ) : (
        <Link href="/fuel" className="block">
          <p className="text-2xl font-semibold tabular-nums">{d.litres.toLocaleString("en-ZA", { maximumFractionDigits: 1 })} L</p>
          <p className="text-sm text-muted-foreground tabular-nums">
            {d.fillups} {d.fillups === 1 ? "fill-up" : "fill-ups"}
          </p>
        </Link>
      )}
    </ChartCard>
  );
}

export function FuelCostCard({ organisationId, from, toExclusive, rangeLabel }: { organisationId: string; from: string; toExclusive: string; rangeLabel: string }) {
  const q = useQuery({
    queryKey: ["dashboard-fuel", organisationId, from, toExclusive, true],
    queryFn: () => getFuelRangeSummary(organisationId, from, toExclusive, true),
  });
  const d = q.data;
  return (
    <ChartCard title="Fuel cost" testId="fuel-cost-card" aside={<span className="text-xs text-muted-foreground">{rangeLabel}</span>}>
      {q.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : !d || d.fillups === 0 ? (
        <Empty>No fill-ups in this period.</Empty>
      ) : (
        <Link href="/fuel" className="block">
          <p className="text-2xl font-semibold tabular-nums">{formatZarAmount(d.cost ?? 0)}</p>
          <p className="text-sm text-muted-foreground tabular-nums">
            {d.fillups} {d.fillups === 1 ? "fill-up" : "fill-ups"}
            {d.unpriced ? ` · ${d.unpriced} without a price yet` : ""}
          </p>
        </Link>
      )}
    </ChartCard>
  );
}

/** Driver: own trips this week (Monday to Sunday). A count only, never amounts. */
export function DriverWeekSummaryCard({ organisationId }: { organisationId: string }) {
  const monday = mondayOfWeek();
  const end = dayjs(monday).add(7, "day").format("YYYY-MM-DD");
  const q = useQuery({
    queryKey: ["driver-week-summary", organisationId, monday],
    queryFn: () => listMyStaffTrips(organisationId, monday, end),
  });
  const n = q.data?.length ?? 0;
  return (
    <Link
      href="/driver/week"
      data-testid="driver-week-summary"
      className="mb-4 flex min-h-11 items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm"
    >
      <span>My trips this week</span>
      <span className="font-semibold tabular-nums">{q.isLoading ? "…" : n}</span>
    </Link>
  );
}
