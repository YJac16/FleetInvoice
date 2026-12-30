import { ArrowRight } from "lucide-react";
import Link from "next/link";

import { ChartCard } from "@/features/dashboard/components/dashboard-visuals";
import { zar } from "@/features/profitability/lib/format";
import type { CardVehicle } from "@/lib/profitability/card";
import type { DashboardProfitabilityCard } from "@/lib/profitability/server";
import { cn } from "@/lib/utils";

const monthLabel = (iso: string) =>
  new Intl.DateTimeFormat("en-ZA", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/** The exact link the card uses: /profitability opened on the same month-to-date range. */
export function profitabilityCardHref(range: { from: string; to: string }): string {
  return `/profitability?preset=custom&from=${range.from}&to=${range.to}`;
}

/** Name truncates (with the plate on its own line); the amount never shrinks or wraps. */
const GOOD = "text-emerald-700 dark:text-emerald-300";
const BAD = "text-red-700 dark:text-red-300";

function VehicleRow({ v }: { v: CardVehicle }) {
  return (
    <li className="flex items-center justify-between gap-3 py-1.5">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm" title={v.name}>{v.name}</span>
        {v.registration ? <span className="block truncate text-[11px] text-muted-foreground">{v.registration}</span> : null}
      </span>
      <span className={cn("shrink-0 text-sm font-medium whitespace-nowrap tabular-nums", v.profit > 0 && GOOD, v.profit < 0 && BAD)}>
        {zar(v.profit)}
      </span>
    </li>
  );
}

function Group({ title, list, className }: { title: string; list: CardVehicle[]; className?: string }) {
  if (list.length === 0) return null;
  return (
    <section aria-label={title} className={cn("min-w-0", className)}>
      <h4 className="mb-0.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{title}</h4>
      <ul className="divide-y">
        {list.map((v) => (
          <VehicleRow key={v.id} v={v} />
        ))}
      </ul>
    </section>
  );
}

/** Compact month-to-date Profitability card. Presentational only: the server wrapper does the gating. */
export function ProfitabilityCard({ data }: { data: DashboardProfitabilityCard }) {
  const { summary, vehicles, range } = data;
  const empty = vehicles.top.length + vehicles.attention.length === 0;

  return (
    <ChartCard
      title="Profitability"
      testId="profitability-card"
      index={0}
      aside={<span className="text-right text-xs text-muted-foreground">{monthLabel(range.from)}, to date</span>}
    >
      <dl className="grid grid-cols-3 gap-2 text-sm tabular-nums">
        {(
          [
            ["Revenue", summary.revenue, ""],
            ["Costs", summary.totalCosts, ""],
            [summary.profit < 0 ? "Loss" : "Profit", summary.profit, summary.profit < 0 ? BAD : summary.profit > 0 ? GOOD : ""],
          ] as const
        ).map(([label, value, tone], i) => (
          <div key={label} className={cn("min-w-0", i > 0 && "border-l pl-2 sm:pl-4")}>
            <dt className="text-[11px] text-muted-foreground">{label}</dt>
            <dd className={cn("truncate text-base font-semibold sm:text-lg", tone)}>{zar(value)}</dd>
          </div>
        ))}
      </dl>

      {empty ? (
        <p className="text-sm text-muted-foreground">No vehicle revenue or costs yet this month.</p>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 sm:gap-0 sm:divide-x">
          <Group title="Top earners" list={vehicles.top} className="sm:pr-6" />
          <Group title="Needs attention" list={vehicles.attention} className="sm:pl-6" />
        </div>
      )}
      <footer className="space-y-2 border-t pt-3">
        {summary.provisional ? <p className="text-[11px] text-muted-foreground">Some fuel data is missing: totals are provisional.</p> : null}
        <Link
          href={profitabilityCardHref(range)}
          className="inline-flex items-center gap-1 text-xs font-medium text-[#0050c8] underline-offset-2 hover:underline dark:text-[#7db2ff]"
        >
          View all {vehicles.fleet} vehicles
          <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      </footer>
    </ChartCard>
  );
}
