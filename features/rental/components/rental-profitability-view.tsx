"use client";

import Link from "next/link";

import { Card, CardContent } from "@/components/ui/card";
import { pct } from "@/features/profitability/lib/format";
import { AMOUNT_CLS, daysLabel, zar } from "@/features/rental/lib/format";
import { vehicleBadge, vehicleShortReason, type BadgeTone } from "@/lib/rental/logic";
import type { RentalProfitabilityData } from "@/lib/rental/load";
import { cn } from "@/lib/utils";

const toneCls: Record<BadgeTone, string> = {
  ok: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  warn: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  bad: "bg-red-500/15 text-red-700 dark:text-red-300",
  muted: "bg-muted text-muted-foreground",
};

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
              <p className={cn("text-xl font-semibold", AMOUNT_CLS)}>{v}</p>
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
                {(() => {
                  const b = vehicleBadge(r.status, r.verdict);
                  return (
                    <span className="flex items-center gap-1.5">
                      <span className={cn("whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium", toneCls[b.tone])}>{b.label}</span>
                      <span className="text-xs text-muted-foreground">· {vehicleShortReason(r)}</span>
                    </span>
                  );
                })()}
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
                  ["Off the road", daysLabel(r.downtimeDays)],
                  ...(r.closedDebt > 0 ? ([["Closed-rental debt (not in arrears)", zar(r.closedDebt)]] as const) : []),
                ] as const).map(([k, v]) => (
                  <div key={k} className="min-w-0">
                    <dt className="text-xs text-muted-foreground">{k}</dt>
                    <dd className={cn("font-medium", AMOUNT_CLS, k === "Net cash" && r.netCash < 0 && "text-red-700 dark:text-red-300")}>{v}</dd>
                  </div>
                ))}
              </dl>
              {r.reasons.length ? <p className="text-xs text-muted-foreground">{r.reasons.join(" · ")}</p> : null}
            </CardContent>
          </Card>
        ))}
      </div>
      <p className="text-[11px] text-muted-foreground">
        Rental cars are kept out of Staff &amp; Travel profitability. Rent counts once payments are confirmed. Fuel is paid by the rental driver, so owner fuel is R 0,00.
      </p>
    </div>
  );
}
