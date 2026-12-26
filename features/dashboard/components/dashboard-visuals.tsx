import type { ReactNode } from "react";

import { Card, CardContent } from "@/components/ui/card";
import { BillStatusBadge } from "@/features/maintenance/components/bill-status-badge";
import type {
  DriverTripCount,
  InvoiceStatusKey,
  InvoiceStatusTotals,
  MaintenanceMonth,
} from "@/features/dashboard/lib/summary";
import { formatZarAmount } from "@/features/invoices/lib/invoice-print-format";
import type { DashboardOpsSummary } from "@/types";
import { cn } from "@/lib/utils";

/**
 * Hand-written SVG/CSS charts. No chart library. Every chart has an accessible
 * name, its values as visible (or sr-only) text, an empty state, and is built
 * only from numbers the dashboard already loads. Percentages are computed from
 * the same numbers printed beside them.
 */

const FONT = "font-sans";

export function pctOf(value: number, total: number): number | null {
  return total > 0 ? Math.round((value / total) * 100) : null;
}

function barWidth(value: number, max: number) {
  return max > 0 ? Math.max(value > 0 ? 3 : 0, Math.round((value / max) * 100)) : 0;
}

export function ChartCard({
  title,
  aside,
  testId,
  index = 0,
  children,
}: {
  title: string;
  aside?: ReactNode;
  testId?: string;
  /** Stagger position (capped to 3 in CSS). */
  index?: number;
  children: ReactNode;
}) {
  return (
    <Card
      data-testid={testId}
      style={{ "--go-i": index } as React.CSSProperties}
      className={cn(
        "go-rise go-lift min-w-0 rounded-2xl border-border/80 bg-card shadow-none",
        FONT
      )}
    >
      <CardContent className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-sans text-sm font-medium text-muted-foreground">{title}</h3>
          {aside}
        </div>
        {children}
      </CardContent>
    </Card>
  );
}

function EmptyChart({ children }: { children: ReactNode }) {
  return (
    <p
      data-empty-chart=""
      className="rounded-xl border border-dashed px-3 py-6 text-center text-sm text-muted-foreground"
    >
      {children}
    </p>
  );
}

/* ------------------------------------------------------------------ */
/* Invoice totals by status: donut. Money: render only with invoices access. */

const STATUS_ROWS: Array<{ key: InvoiceStatusKey; label: string; color: string }> = [
  { key: "draft", label: "Draft", color: "#9fb3cc" },
  { key: "issued", label: "Issued", color: "#006dff" },
  { key: "void", label: "Void", color: "#dc2626" },
];

const R = 15.9155; // circumference = 100 so dash lengths are percentages

export function InvoiceTotalsChart({ totals }: { totals: InvoiceStatusTotals }) {
  const rows = STATUS_ROWS.filter((r) => totals[r.key].count > 0);
  const sum = rows.reduce((s, r) => s + totals[r.key].total, 0);

  let offset = 0;
  const arcs = rows.map((r) => {
    const share = sum > 0 ? (totals[r.key].total / sum) * 100 : 0;
    const arc = { ...r, share, offset };
    offset += share;
    return arc;
  });

  const summary = rows
    .map((r) => {
      const p = pctOf(totals[r.key].total, sum);
      return `${r.label} ${formatZarAmount(totals[r.key].total)}${p != null ? `, ${p}%` : ""}, ${totals[r.key].count} invoices`;
    })
    .join("; ");

  return (
    <ChartCard title="Invoice totals by status" testId="invoice-totals-chart" index={1}>
      {rows.length === 0 ? (
        <EmptyChart>No invoices yet.</EmptyChart>
      ) : (
        <div className="flex flex-wrap items-center gap-4 sm:flex-nowrap">
          {sum > 0 ? (
            <svg
              viewBox="0 0 42 42"
              role="img"
              aria-label={`Invoice totals by status: ${summary}`}
              className="go-pop size-28 shrink-0 -rotate-90"
            >
              <circle cx="21" cy="21" r={R} fill="none" className="stroke-muted" strokeWidth="6" />
              {arcs.map((a) =>
                a.share > 0 ? (
                  <circle
                    key={a.key}
                    cx="21"
                    cy="21"
                    r={R}
                    fill="none"
                    stroke={a.color}
                    strokeWidth="6"
                    strokeDasharray={`${a.share} ${100 - a.share}`}
                    strokeDashoffset={-a.offset}
                  />
                ) : null
              )}
            </svg>
          ) : null}
          <ul className="min-w-0 flex-1 space-y-2" aria-label="Invoice totals by status">
            {rows.map((r) => {
              const p = pctOf(totals[r.key].total, sum);
              return (
                <li key={r.key} className="flex items-center gap-2 text-sm">
                  <span
                    aria-hidden
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ background: r.color }}
                  />
                  <span className="font-medium">{r.label}</span>
                  <span className="ml-auto text-right tabular-nums">
                    {formatZarAmount(totals[r.key].total)}
                    <span className="text-muted-foreground">
                      {" "}
                      · {totals[r.key].count}
                      {p != null ? ` · ${p}%` : ""}
                    </span>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ */
/* Workshop costs per month: columns. Admin-only data. */

function monthLabel(month: string) {
  const [y, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("en-ZA", { month: "short", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, 1))
  );
}

export function MaintenanceCostsChart({ months }: { months: MaintenanceMonth[] }) {
  const total = months.reduce((s, m) => s + m.total, 0);
  const max = Math.max(0, ...months.map((m) => m.total));
  return (
    <ChartCard
      title="Workshop costs, last 6 months"
      testId="maintenance-costs-chart"
      index={2}
      aside={<BillStatusBadge status="approved" />}
    >
      {total <= 0 ? (
        <EmptyChart>No final workshop bills in the last 6 months.</EmptyChart>
      ) : (
        <>
          <p className="text-lg font-semibold tabular-nums">{formatZarAmount(total)}</p>
          <ul className="flex h-28 items-end gap-2" aria-label="Final workshop bills per month">
            {months.map((m) => (
              <li
                key={m.month}
                className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
                title={`${m.month}: ${formatZarAmount(m.total)}`}
              >
                <div className="flex w-full flex-1 items-end">
                  <div
                    className="go-grow-y w-full rounded-t-md bg-[#006dff]"
                    style={{ height: `${barWidth(m.total, max)}%` }}
                  />
                </div>
                <span className="text-[10px] text-muted-foreground">{monthLabel(m.month)}</span>
                <span className="sr-only">{formatZarAmount(m.total)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ */
/* Trips by status for the selected range (ops summary already loaded). */

export function TripsByStatusChart({
  ops,
  rangeLabel,
}: {
  ops: DashboardOpsSummary;
  rangeLabel: string;
}) {
  const rows = [
    { label: "In progress", value: ops.today_in_progress, color: "#006dff" },
    { label: "Assigned", value: ops.today_assigned, color: "#5b7db1" },
    { label: "Planned", value: ops.today_planned, color: "#9fb3cc" },
    { label: "Completed", value: ops.today_completed, color: "#047857" },
  ];
  const total = rows.reduce((s, r) => s + r.value, 0);
  const max = Math.max(0, ...rows.map((r) => r.value));
  return (
    <ChartCard title={`Trips by status · ${rangeLabel}`} testId="trips-status-chart" index={0}>
      {total <= 0 ? (
        <EmptyChart>No trips in this period.</EmptyChart>
      ) : (
        <ul className="space-y-2.5" aria-label={`Trips by status, ${total} trips in ${rangeLabel}`}>
          {rows.map((r) => (
            <li key={r.label} className="space-y-1">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span>{r.label}</span>
                <span className="tabular-nums">
                  {r.value}
                  <span className="text-muted-foreground"> · {pctOf(r.value, total)}%</span>
                </span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
                <div
                  className="go-grow-x h-full rounded-full"
                  style={{ width: `${barWidth(r.value, max)}%`, background: r.color }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </ChartCard>
  );
}

/* ------------------------------------------------------------------ */
/* Trips per driver this week (summary.driverTrips, already loaded). */

const MAX_DRIVER_BARS = 8;

export function DriverTripsChart({ drivers }: { drivers: DriverTripCount[] }) {
  const shown = drivers.slice(0, MAX_DRIVER_BARS);
  const max = Math.max(0, ...shown.map((d) => d.trips));
  return (
    <ChartCard title="Trips per driver, this week" testId="driver-trips-chart" index={3}>
      {shown.length === 0 ? (
        <EmptyChart>No assigned trips this week.</EmptyChart>
      ) : (
        <ul className="space-y-2.5" aria-label="Trips per driver this week">
          {shown.map((d) => (
            <li key={d.driverId} className="space-y-1">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="min-w-0 truncate">{d.name}</span>
                <span className="shrink-0 tabular-nums">{d.trips}</span>
              </div>
              <div className="h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
                <div
                  className="go-grow-x h-full rounded-full bg-[#006dff]"
                  style={{ width: `${barWidth(d.trips, max)}%` }}
                />
              </div>
            </li>
          ))}
          {drivers.length > shown.length ? (
            <li className="text-xs text-muted-foreground">
              +{drivers.length - shown.length} more drivers
            </li>
          ) : null}
        </ul>
      )}
    </ChartCard>
  );
}
