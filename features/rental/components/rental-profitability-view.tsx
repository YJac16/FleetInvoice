"use client";

import Link from "next/link";

import { Card, CardContent } from "@/components/ui/card";
import { pct, zar } from "@/features/profitability/lib/format";
import { VERDICT_LABELS } from "@/lib/rental/logic";
import type { RentalProfitabilityData } from "@/lib/rental/load";
import { cn } from "@/lib/utils";

const verdictCls = {
  worth_running: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  watch: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  not_worth_it: "bg-red-500/15 text-red-700 dark:text-red-300",
} as const;

/** Per rental car: rent collected, owner fuel R0 (driver pays), upkeep, vehicle costs, arrears, net cash and monitoring signals. */
export function RentalProfitabilityView({ data }: { data: RentalProfitabilityData }) {
  const { rows, totals } = data;
  return (
    <div className="min-w-0 space-y-4">
      <section aria-label="Rental summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          ["Rent collected", zar(totals.collected)],
          ["Costs (upkeep + vehicle)", zar(totals.costs)],
          ["Net cash", zar(totals.netCash)],
          ["Overdue arrears", zar(totals.arrears)],
        ].map(([t, v]) => (
          <Card key={t} className="rounded-2xl shadow-none">
            <CardContent className="space-y-1 p-4">
              <p className="text-xs text-muted-foreground">{t}</p>
              <p className="break-words text-xl font-semibold tabular-nums">{v}</p>
            </CardContent>
          </Card>
        ))}
      </section>
      {rows.length === 0 ? <p className="text-sm text-muted-foreground">No rental cars yet.</p> : null}
      <div className="grid min-w-0 gap-3 md:grid-cols-2">
        {rows.map((r) => (
          <Card key={r.vehicleId} className="min-w-0 rounded-2xl shadow-none">
            <CardContent className="space-y-3 p-4">
              <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                <Link href={`/rental-fleet/vehicles/${r.vehicleId}`} className="min-w-0 font-medium break-words hover:underline">
                  {r.vehicleName}{r.registration ? ` · ${r.registration}` : ""}
                </Link>
                <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", verdictCls[r.verdict])}>{VERDICT_LABELS[r.verdict]}</span>
              </div>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                {([
                  ["Rent collected", zar(r.rentCollected)],
                  ["Owner fuel", `${zar(0)} (driver pays)`],
                  ["Maintenance / repairs", zar(r.maintenanceCost)],
                  ["Vehicle costs", zar(r.vehicleCosts)],
                  ["Overdue arrears", zar(r.overdueArrears)],
                  ["Net cash", zar(r.netCash)],
                  ["Upkeep % of rent", r.upkeepPct === null ? "—" : pct(r.upkeepPct)],
                  ["Latest odometer", r.latestOdometer === null ? "—" : `${r.latestOdometer.toLocaleString("en-ZA")} km`],
                  ["Weekly km", r.weeklyKm === null ? "—" : `${r.weeklyKm.toLocaleString("en-ZA")} km`],
                  ["Open alerts", String(r.openAlerts)],
                  ["Off the road", `${r.downtimeDays} day(s)`],
                ] as const).map(([k, v]) => (
                  <div key={k} className="min-w-0">
                    <dt className="text-xs text-muted-foreground">{k}</dt>
                    <dd className={cn("break-words font-medium tabular-nums", k === "Net cash" && r.netCash < 0 && "text-red-700 dark:text-red-300")}>{v}</dd>
                  </div>
                ))}
              </dl>
              {r.reasons.length ? <p className="text-xs text-muted-foreground">{r.reasons.join(" · ")}</p> : null}
            </CardContent>
          </Card>
        ))}
      </div>
      <p className="text-[11px] text-muted-foreground">
        Rental cars are kept out of Staff &amp; Travel profitability. Rent counts once payments are confirmed. Fuel is paid by the rental driver, so owner fuel is R0.
      </p>
    </div>
  );
}
