import Link from "next/link";

import { ChartCard } from "@/features/dashboard/components/dashboard-visuals";
import { zar } from "@/features/profitability/lib/format";
import type { DashboardProfitabilityCard } from "@/lib/profitability/server";
import { cn } from "@/lib/utils";

const MAX_VEHICLES = 5;

const monthLabel = (iso: string) =>
  new Intl.DateTimeFormat("en-ZA", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

/** Compact month-to-date Profitability card. Presentational only: the server wrapper does the gating. */
export function ProfitabilityCard({ data }: { data: DashboardProfitabilityCard }) {
  const { summary, vehicles, range } = data;
  const href = `/profitability?preset=custom&from=${range.from}&to=${range.to}`;
  const shown = vehicles.slice(0, MAX_VEHICLES);
  const hidden = vehicles.length - shown.length;

  return (
    <ChartCard
      title="Profitability"
      testId="profitability-card"
      index={2}
      aside={<span className="text-xs text-muted-foreground">{monthLabel(range.from)}</span>}
    >
      <dl className="grid grid-cols-3 gap-2 text-sm tabular-nums">
        {(
          [
            ["Revenue", summary.revenue, false],
            ["Costs", summary.totalCosts, false],
            [summary.profit < 0 ? "Loss" : "Profit", summary.profit, summary.profit < 0],
          ] as const
        ).map(([label, value, bad]) => (
          <div key={label} className="min-w-0">
            <dt className="text-[11px] text-muted-foreground">{label}</dt>
            <dd className={cn("truncate font-semibold", bad && "text-red-700 dark:text-red-300")}>{zar(value)}</dd>
          </div>
        ))}
      </dl>

      {vehicles.length === 0 ? (
        <p className="text-sm text-muted-foreground">No active vehicles yet.</p>
      ) : (
        <ul className="divide-y text-sm" aria-label="Profit by vehicle">
          {shown.map((v) => (
            <li key={v.id} className="flex items-center justify-between gap-2 py-1.5">
              <span className="min-w-0 truncate">
                {v.name}
                {v.registration ? <span className="text-xs text-muted-foreground"> · {v.registration}</span> : null}
              </span>
              <span className={cn("shrink-0 font-medium tabular-nums", v.profit < 0 && "text-red-700 dark:text-red-300")}>
                {zar(v.profit)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {summary.provisional ? <p className="text-[11px] text-muted-foreground">Some fuel data is missing: totals are provisional.</p> : null}
      <Link
        href={href}
        className="inline-block text-xs font-medium text-[#0050c8] underline-offset-2 hover:underline dark:text-[#7db2ff]"
      >
        {hidden > 0 ? `View all ${vehicles.length} vehicles` : "Open Profitability"}
      </Link>
    </ChartCard>
  );
}
