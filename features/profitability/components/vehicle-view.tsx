"use client";

import { Search } from "lucide-react";
import { useMemo, useState } from "react";

import { RatingBadge } from "@/features/profitability/components/band-badge";
import { pct, zar } from "@/features/profitability/lib/format";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { EvaluatedVehicle, VehicleEvaluation } from "@/lib/profitability/engine";
import { cn } from "@/lib/utils";

function Kpi({ title, value, note, tone }: { title: string; value: string; note?: string; tone?: "bad" }) {
  return (
    <Card size="sm" className="min-w-0 rounded-2xl shadow-none">
      <CardHeader className="px-3 pb-0">
        <CardTitle className="text-xs font-medium text-muted-foreground">{title}</CardTitle>
      </CardHeader>
      <CardContent className="px-3">
        <div className={cn("truncate text-xl font-semibold tabular-nums sm:text-2xl", tone === "bad" && "text-red-700 dark:text-red-300")}>{value}</div>
        {note ? <p className="mt-0.5 text-[11px] text-muted-foreground">{note}</p> : null}
      </CardContent>
    </Card>
  );
}

/** Dash (never R0) when fuel is missing for a vehicle that drove. */
function Money({ value }: { value: number | null }) {
  if (value === null) {
    return (
      <span title="No fuel data for this period" className="text-muted-foreground">
        —<span className="sr-only">No data</span>
      </span>
    );
  }
  return <>{zar(value)}</>;
}

/** Same badge as the combination view, except a vehicle with no revenue is "No revenue", not "Provisional". */
function VehicleBadge({ v }: { v: EvaluatedVehicle }) {
  if (v.rating === "unrated" && !v.provisional) {
    return (
      <span className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-xs font-medium whitespace-nowrap text-muted-foreground ring-1 ring-border">
        No revenue
      </span>
    );
  }
  return <RatingBadge row={v} />;
}

const ProfitText = ({ v }: { v: EvaluatedVehicle }) => (
  <span className={cn("font-semibold tabular-nums", v.profit < 0 && "text-red-700 dark:text-red-300", v.profit > 0 && "text-emerald-700 dark:text-emerald-300")}>
    {zar(v.profit)}
    {v.provisional ? "*" : ""}
  </span>
);

/** Lines shown on a vehicle card: the always-present ones, plus finance/insurance/accidents/custom when they apply. */
function lines(v: EvaluatedVehicle): [string, React.ReactNode][] {
  const out: [string, React.ReactNode][] = [
    ["Revenue", zar(v.revenue)],
    ["Fuel", <Money key="f" value={v.fuelCost} />],
    ["Maintenance", zar(v.maintenanceCost)],
    ["Driver pay", zar(v.driverPay)],
  ];
  if (v.hasFinance) out.push(["Finance", zar(v.financeCost)]);
  if (v.hasInsurance) out.push(["Insurance", zar(v.insuranceCost)]);
  if (v.accidentCost > 0) out.push(["Accidents", zar(v.accidentCost)]);
  for (const c of v.customLines) out.push([c.name, zar(c.amount)]);
  return out;
}

export function VehicleView({ data, includeDrafts }: { data: VehicleEvaluation; includeDrafts: boolean }) {
  const { summary, rows, view } = data;
  const rated = view === "rated";
  const [query, setQuery] = useState("");
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? rows.filter((r) => `${r.vehicleName} ${r.vehicleRegistration ?? ""}`.toLowerCase().includes(q)) : [...rows];
    return list.sort((a, b) => a.profit - b.profit);
  }, [rows, query]);

  return (
    <div className="space-y-6">
      <section aria-label="Vehicle summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi title="Revenue" value={zar(summary.revenue)} note={includeDrafts ? "Includes drafts" : "Issued and paid invoices"} />
        <Kpi title="Total costs" value={zar(summary.totalCosts)} note={summary.provisional ? "Known data only" : "All cost lines"} />
        <Kpi title="Profit left" value={zar(summary.profit)} tone={summary.profit < 0 ? "bad" : undefined} note={summary.provisional ? "Provisional" : undefined} />
        <Kpi title="Margin" value={rated ? pct(summary.marginPct) : "—"} note={rated ? `${summary.vehicles} vehicles` : "Ratings need 28+ days"} />
      </section>

      <Card className="rounded-2xl shadow-none">
        <CardHeader className="gap-3">
          <CardTitle className="text-base">Does each vehicle earn after all its costs?</CardTitle>
          <p className="text-xs text-muted-foreground">
            Revenue less fuel (driverless fill-ups included), maintenance, driver pay, finance, insurance, accidents and custom costs. Worst first.
          </p>
          <div className="relative sm:max-w-sm">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search vehicle or plate" aria-label="Search vehicles" className="h-10 pl-9" />
          </div>
        </CardHeader>
        <CardContent className="px-0">
          {visible.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">
              {rows.length === 0 ? "No active vehicles yet." : "No vehicles match your search."}
            </p>
          ) : (
            <>
              <div className="hidden overflow-x-auto overscroll-x-contain lg:block">
                <table className="w-full min-w-max text-sm">
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr className="border-b">
                      <th className="px-3 py-2 font-medium">Vehicle</th>
                      {["Revenue", "Fuel", "Maint.", "Driver pay", "Finance", "Insurance", "Accidents", "Custom", "Profit"].map((h) => (
                        <th key={h} className="whitespace-nowrap px-1.5 py-2 text-right font-medium">{h}</th>
                      ))}
                      <th className="sticky right-0 z-10 min-w-40 whitespace-nowrap bg-card px-3 py-2 font-medium shadow-[-6px_0_6px_-6px_rgba(0,0,0,0.15)]">Rating</th>
                    </tr>
                  </thead>
                  <tbody className="tabular-nums">
                    {visible.map((v) => (
                      <tr key={v.vehicleId} className="border-b last:border-0">
                        <td className="px-3 py-2.5">
                          <div className="font-medium">{v.vehicleName}</div>
                          <div className="text-xs text-muted-foreground">
                            {v.vehicleRegistration ?? "No plate"} · {v.trips} {v.trips === 1 ? "trip" : "trips"}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-1.5 py-2.5 text-right tabular-nums">{zar(v.revenue)}</td>
                        <td className="whitespace-nowrap px-1.5 py-2.5 text-right tabular-nums"><Money value={v.fuelCost} /></td>
                        <td className="whitespace-nowrap px-1.5 py-2.5 text-right tabular-nums">{zar(v.maintenanceCost)}</td>
                        <td className="whitespace-nowrap px-1.5 py-2.5 text-right tabular-nums">{zar(v.driverPay)}</td>
                        <td className="whitespace-nowrap px-1.5 py-2.5 text-right tabular-nums">{v.hasFinance ? zar(v.financeCost) : "—"}</td>
                        <td className="whitespace-nowrap px-1.5 py-2.5 text-right tabular-nums">{v.hasInsurance ? zar(v.insuranceCost) : "—"}</td>
                        <td className="whitespace-nowrap px-1.5 py-2.5 text-right tabular-nums">{zar(v.accidentCost)}</td>
                        <td className="whitespace-nowrap px-1.5 py-2.5 text-right tabular-nums" title={v.customLines.map((c) => `${c.name} ${zar(c.amount)}`).join(", ")}>{zar(v.customCost)}</td>
                        <td className="whitespace-nowrap px-1.5 py-2.5 text-right tabular-nums"><ProfitText v={v} /></td>
                        <td className="sticky right-0 z-10 min-w-40 whitespace-nowrap bg-card px-3 py-2.5 shadow-[-6px_0_6px_-6px_rgba(0,0,0,0.15)]">
                          <VehicleBadge v={v} />
                          {v.rating === "rated" || v.rating === "unrated" ? (
                            <div className="mt-0.5 text-[11px] text-muted-foreground">{v.marginPct === null ? "No revenue" : `Margin ${pct(v.marginPct)}`}</div>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <ul className="space-y-2 px-4 lg:hidden">
                {visible.map((v) => (
                  <li key={v.vehicleId} className="min-w-0 rounded-xl border p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate font-medium">{v.vehicleName}</div>
                        <div className="truncate text-xs text-muted-foreground">
                          {v.vehicleRegistration ?? "No plate"} · {v.trips} {v.trips === 1 ? "trip" : "trips"}
                        </div>
                      </div>
                      <VehicleBadge v={v} />
                    </div>
                    <dl className="mt-2 grid grid-cols-1 gap-y-1 text-xs tabular-nums min-[420px]:grid-cols-2 min-[420px]:gap-x-3">
                      {lines(v).map(([k, val]) => (
                        <div key={k} className="flex min-w-0 justify-between gap-2">
                          <dt className="truncate text-muted-foreground">{k}</dt>
                          <dd className="shrink-0">{val}</dd>
                        </div>
                      ))}
                    </dl>
                    <div className="mt-2 flex items-center justify-between border-t pt-2 text-sm">
                      <span className="text-muted-foreground">{v.profit < 0 ? "Loss" : "Profit left"}</span>
                      <ProfitText v={v} />
                    </div>
                    {rated && v.marginPct !== null ? (
                      <p className="mt-1 text-[11px] text-muted-foreground">Margin {pct(v.marginPct)}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="px-4 pt-3 text-[11px] text-muted-foreground">
            Monthly costs are prorated to the dates chosen. Finance counts only between its start and last instalment. * provisional: fuel is missing or unpriced and is never counted as R0.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
