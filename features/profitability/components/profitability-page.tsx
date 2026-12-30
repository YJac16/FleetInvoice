"use client";

import { Search, SlidersHorizontal, Wrench } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";

import { MarginChart } from "@/features/profitability/components/margin-chart";
import { RatingBadge } from "@/features/profitability/components/band-badge";
import { VehicleCostsSheet } from "@/features/profitability/components/vehicle-costs-sheet";
import { dateSA } from "@/features/rental/lib/format";
import { RentalProfitabilityView } from "@/features/rental/components/rental-profitability-view";
import { VehicleView } from "@/features/profitability/components/vehicle-view";
import { PaySettingsSheet } from "@/features/profitability/components/pay-settings-sheet";
import { pct, zar } from "@/features/profitability/lib/format";
import { PageHeader } from "@/components/shared/page-header";
import { SastDateInput } from "@/components/shared/sast-date-input";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { isoDateToDisplay, parseDisplayDateToIso } from "@/lib/date-range/calendar-text";
import {
  PAY_MODE_LABELS,
  RANGE_PRESETS,
  type EvaluatedCombination,
  type RangePreset,
} from "@/lib/profitability/engine";
import type { ProfitabilityData } from "@/lib/profitability/server";
import type { RentalProfitabilityData } from "@/lib/rental/load";
import { cn } from "@/lib/utils";

const PRESET_LABELS: Record<RangePreset, string> = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  custom: "Custom",
};

type SortKey = "net" | "revenue" | "margin" | "driver" | "trips";
const SORT_LABELS: Record<SortKey, string> = {
  net: "Net contribution",
  revenue: "Revenue",
  margin: "Margin",
  driver: "Driver",
  trips: "Trips",
};

function sortValue(r: EvaluatedCombination, key: SortKey): number | string {
  switch (key) {
    case "net":
      return r.netContribution;
    case "revenue":
      return r.revenue;
    case "margin":
      return r.marginPct ?? Number.NEGATIVE_INFINITY;
    case "trips":
      return r.trips;
    default:
      return r.driverName.toLowerCase();
  }
}

/** A cost cell: a dash (never R0) when the data is missing, a star when partly unpriced. */
function Cost({ value, missing, partial }: { value: number | null; missing: boolean; partial?: boolean }) {
  if (missing || value === null) {
    return (
      <span title="No data for this period" className="text-muted-foreground">
        —<span className="sr-only">No data</span>
      </span>
    );
  }
  return (
    <span title={partial ? "Some fill-ups have no price yet and are excluded" : undefined}>
      {zar(value)}
      {partial ? "*" : ""}
    </span>
  );
}

function Kpi({ title, value, note }: { title: string; value: string; note?: string }) {
  return (
    <Card size="sm" className="min-w-0 rounded-2xl shadow-none">
      <CardHeader className="px-3 pb-0">
        <CardTitle className="text-xs font-medium text-muted-foreground">{title}</CardTitle>
      </CardHeader>
      <CardContent className="px-3">
        <div className="truncate text-xl font-semibold tabular-nums sm:text-2xl">{value}</div>
        {note ? <p className="mt-0.5 text-[11px] text-muted-foreground">{note}</p> : null}
      </CardContent>
    </Card>
  );
}

export function ProfitabilityPage({ data, preset, rental = null }: { data: ProfitabilityData; preset: RangePreset; rental?: RentalProfitabilityData | null }) {
  const router = useRouter();
  const pathname = usePathname();
  const [navPending, startNav] = useTransition();
  const { evaluation, includeDrafts } = data;
  const { summary, rows, range, view, days } = evaluation;
  const rated = view === "rated";

  // Typed as DD/MM/YYYY (SAST) like every other date field; converted to ISO on Apply.
  const [custom, setCustom] = useState({ from: isoDateToDisplay(range.from), to: isoDateToDisplay(range.to) });
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("net");
  const [desc, setDesc] = useState(true);
  const [paySheet, setPaySheet] = useState(false);
  const [costSheet, setCostSheet] = useState(false);
  const [tab, setTab] = useState<"vehicle" | "combo" | "rental">("vehicle");

  const customIso = { from: parseDisplayDateToIso(custom.from), to: parseDisplayDateToIso(custom.to) };
  const customInvalid = !customIso.from || !customIso.to || customIso.from > customIso.to;

  function go(next: { preset?: RangePreset; from?: string; to?: string; drafts?: boolean }) {
    const p = next.preset ?? preset;
    const params = new URLSearchParams();
    params.set("preset", p);
    if (p === "custom") {
      params.set("from", next.from ?? customIso.from ?? range.from);
      params.set("to", next.to ?? customIso.to ?? range.to);
    }
    if (next.drafts ?? includeDrafts) params.set("drafts", "1");
    startNav(() => router.push(`${pathname}?${params.toString()}`));
  }

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? rows.filter((r) =>
          `${r.driverName} ${r.vehicleName} ${r.vehicleRegistration ?? ""}`.toLowerCase().includes(q)
        )
      : [...rows];
    filtered.sort((a, b) => {
      const av = sortValue(a, sortKey);
      const bv = sortValue(b, sortKey);
      const cmp = av < bv ? -1 : av > bv ? 1 : 0;
      return desc ? -cmp : cmp;
    });
    return filtered;
  }, [rows, query, sortKey, desc]);


  return (
    <div className="min-w-0 space-y-6">
      <PageHeader
        title="Profitability"
        description="What each vehicle earns after all its costs, and contribution by driver and vehicle."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" className="h-10" onClick={() => setCostSheet(true)}>
              <Wrench className="size-4" aria-hidden />
              Vehicle costs
            </Button>
            <Button variant="outline" className="h-10" onClick={() => setPaySheet(true)}>
              <SlidersHorizontal className="size-4" aria-hidden />
              Driver pay settings
            </Button>
          </div>
        }
      />

      <Card className="rounded-2xl shadow-none">
        <CardContent className="space-y-3">
          <div role="group" aria-label="Date range" className="grid grid-cols-4 gap-1 rounded-xl bg-muted p-1 sm:inline-grid sm:w-fit">
            {RANGE_PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={preset === p}
                onClick={() => go({ preset: p })}
                className={cn(
                  "h-9 rounded-lg px-3 text-sm font-medium transition-colors",
                  preset === p ? "bg-card text-foreground shadow-xs ring-1 ring-foreground/10" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {PRESET_LABELS[p]}
              </button>
            ))}
          </div>

          {preset === "custom" ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
              <SastDateInput
                id="pf-from"
                label="From"
                text={custom.from}
                onTextChange={(t) => setCustom((c) => ({ ...c, from: t }))}
                invalid={custom.from.trim() !== "" && !customIso.from}
              />
              <SastDateInput
                id="pf-to"
                label="To"
                text={custom.to}
                onTextChange={(t) => setCustom((c) => ({ ...c, to: t }))}
                invalid={custom.to.trim() !== "" && !customIso.to}
                fieldError={customIso.from && customIso.to && customIso.from > customIso.to ? "To must be after From" : null}
              />
              <Button className="mb-[1.625rem] h-10" disabled={customInvalid || navPending} onClick={() => go({ preset: "custom" })}>
                Apply
              </Button>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
            <p className="min-w-0 text-muted-foreground">
              {dateSA(range.from)} to {dateSA(range.to)} · {days} {days === 1 ? "day" : "days"} ·{" "}
              {rated ? "ratings shown" : "raw numbers only (ratings need 28+ days)"}
            </p>
            <label className="flex items-center gap-2 text-sm">
              <Switch size="sm" checked={includeDrafts} onCheckedChange={(v) => go({ drafts: Boolean(v) })} aria-label="Include draft invoices" />
              Include draft invoices
            </label>
          </div>
        </CardContent>
      </Card>

      <div role="group" aria-label="View" className={cn("grid gap-1 rounded-xl bg-muted p-1 sm:inline-grid sm:w-fit", rental ? "grid-cols-3" : "grid-cols-2")}>
        {([["vehicle", "By vehicle"], ["combo", "Driver–Vehicle"], ...(rental ? [["rental", "Rental fleet"]] : [])] as [typeof tab, string][]).map(([k, label]) => (
          <button
            key={k}
            type="button"
            aria-pressed={tab === k}
            onClick={() => setTab(k)}
            className={cn(
              "h-9 rounded-lg px-4 text-sm font-medium transition-colors",
              tab === k ? "bg-card text-foreground shadow-xs ring-1 ring-foreground/10" : "text-muted-foreground hover:text-foreground"
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "rental" && rental ? (
        <div className={cn("transition-opacity", navPending && "opacity-60")} aria-busy={navPending}>
          <RentalProfitabilityView data={rental} />
        </div>
      ) : tab === "vehicle" ? (
        <div className={cn("transition-opacity", navPending && "opacity-60")} aria-busy={navPending}>
          <VehicleView data={data.vehicles} includeDrafts={includeDrafts} />
        </div>
      ) : (
      <div className={cn("space-y-6 transition-opacity", navPending && "opacity-60")} aria-busy={navPending}>
        <section aria-label="Summary" className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
          <Kpi title="Revenue" value={zar(summary.revenue)} note={includeDrafts ? "Includes drafts" : "Issued and paid invoices"} />
          <Kpi title="Fuel" value={zar(summary.fuelCost)} note={summary.provisional ? "Known data only" : undefined} />
          <Kpi title="Maintenance" value={zar(summary.maintenanceCost)} />
          <Kpi title="Driver pay" value={zar(summary.driverPay)} />
          <Kpi title="Net contribution" value={zar(summary.netContribution)} note={summary.provisional ? "Provisional" : undefined} />
          <Kpi
            title="Net margin"
            value={rated ? pct(summary.marginPct) : "—"}
            note={rated ? `${summary.rated} rated · ${summary.unrated} unrated` : "Ratings need 28+ days"}
          />
        </section>

        {summary.provisional ? (
          <p className="rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground">
            Some combinations are missing fuel data. They are shown as Unrated / Provisional: missing costs appear as a dash and are never counted as R0. A period with no workshop bill counts as R0 maintenance.
          </p>
        ) : null}

        <Card className="rounded-2xl shadow-none">
          <CardHeader>
            <CardTitle className="text-base">
              {rated ? "Net contribution margin" : "Net contribution"} by combination
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              {rated ? "Bar colour is the band; * marks provisional numbers." : "Rand values after driver pay, largest first."}
            </p>
          </CardHeader>
          <CardContent>
            {rows.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No issued or paid trip revenue in this range.</p>
            ) : (
              <MarginChart rows={rows} rated={rated} />
            )}
          </CardContent>
        </Card>

        <Card className="rounded-2xl shadow-none">
          <CardHeader className="gap-3">
            <CardTitle className="text-base">Driver–Vehicle combinations</CardTitle>
            <div className="grid grid-cols-[1fr_auto] gap-2 sm:max-w-xl">
              <div className="relative col-span-2 sm:col-span-1">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search driver, vehicle or plate"
                  aria-label="Search combinations"
                  className="h-10 pl-9"
                />
              </div>
              <div className="col-span-2 flex gap-2 sm:col-span-1">
                <select
                  aria-label="Sort by"
                  value={sortKey}
                  onChange={(e) => setSortKey(e.target.value as SortKey)}
                  className="h-10 min-w-0 flex-1 rounded-lg border border-input bg-background px-3 text-sm"
                >
                  {(Object.keys(SORT_LABELS) as SortKey[])
                    .filter((k) => rated || k !== "margin")
                    .map((k) => (
                      <option key={k} value={k}>
                        {SORT_LABELS[k]}
                      </option>
                    ))}
                </select>
                <Button variant="outline" className="h-10" onClick={() => setDesc((d) => !d)} aria-label={desc ? "Sorted high to low" : "Sorted low to high"}>
                  {desc ? "High→Low" : "Low→High"}
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="px-0">
            {visible.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                {rows.length === 0 ? "Nothing to show for this range." : "No combinations match your search."}
              </p>
            ) : (
              <>
                {/* Desktop table; scrolls inside its own box, never the page. */}
                <div className="hidden overflow-x-auto lg:block">
                  <table className="w-full text-sm">
                    <thead className="text-left text-xs text-muted-foreground">
                      <tr className="border-b">
                        <th className="px-4 py-2 font-medium">Driver · Vehicle</th>
                        <th className="px-2 py-2 text-right font-medium">Trips</th>
                        <th className="px-2 py-2 text-right font-medium">Revenue</th>
                        <th className="px-2 py-2 text-right font-medium">Fuel</th>
                        <th className="px-2 py-2 text-right font-medium">Maint.</th>
                        <th className="px-2 py-2 text-right font-medium">Driver pay</th>
                        <th className="px-2 py-2 text-right font-medium">Net</th>
                        <th className="px-2 py-2 text-right font-medium">Margin</th>
                        <th className="px-4 py-2 font-medium">Rating</th>
                      </tr>
                    </thead>
                    <tbody className="tabular-nums">
                      {visible.map((r) => (
                        <tr key={r.key} className="border-b last:border-0">
                          <td className="px-4 py-2.5">
                            <div className="font-medium">{r.driverName}</div>
                            <div className="text-xs text-muted-foreground">
                              {r.vehicleName}
                              {r.vehicleRegistration ? ` · ${r.vehicleRegistration}` : ""}
                            </div>
                          </td>
                          <td className="px-2 py-2.5 text-right">{r.trips}</td>
                          <td className="px-2 py-2.5 text-right">{zar(r.revenue)}</td>
                          <td className="px-2 py-2.5 text-right">
                            <Cost value={r.fuelCost} missing={r.fuelMissing} partial={r.fuelPartial} />
                          </td>
                          <td className="px-2 py-2.5 text-right">
                            <Cost value={r.maintenanceCost} missing={r.maintenanceMissing} />
                          </td>
                          <td className="px-2 py-2.5 text-right" title={PAY_MODE_LABELS[r.payMode]}>
                            {zar(r.driverPay)}
                          </td>
                          <td className="px-2 py-2.5 text-right font-medium">
                            {zar(r.netContribution)}
                            {r.provisional ? "*" : ""}
                          </td>
                          <td className="px-2 py-2.5 text-right">
                            {rated ? (
                              <>
                                <div>{pct(r.marginPct)}</div>
                                <div className="text-[11px] text-muted-foreground" title="Diagnostic only, not part of the score">
                                  Fuel {pct(r.fuelRatioPct)} · Maint {pct(r.maintenanceRatioPct)}
                                </div>
                              </>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="px-4 py-2.5">
                            <RatingBadge row={r} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Phone / tablet: one card per combination. */}
                <ul className="space-y-2 px-4 lg:hidden">
                  {visible.map((r) => (
                    <li key={r.key} className="min-w-0 rounded-xl border p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate font-medium">{r.driverName}</div>
                          <div className="truncate text-xs text-muted-foreground">
                            {r.vehicleName}
                            {r.vehicleRegistration ? ` · ${r.vehicleRegistration}` : ""}
                          </div>
                        </div>
                        <RatingBadge row={r} />
                      </div>
                      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs tabular-nums">
                        {[
                          ["Trips", String(r.trips)],
                          ["Revenue", zar(r.revenue)],
                        ].map(([k, v]) => (
                          <div key={k} className="flex justify-between gap-2">
                            <dt className="text-muted-foreground">{k}</dt>
                            <dd>{v}</dd>
                          </div>
                        ))}
                        <div className="flex justify-between gap-2">
                          <dt className="text-muted-foreground">Fuel</dt>
                          <dd>
                            <Cost value={r.fuelCost} missing={r.fuelMissing} partial={r.fuelPartial} />
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-muted-foreground">Maint.</dt>
                          <dd>
                            <Cost value={r.maintenanceCost} missing={r.maintenanceMissing} />
                          </dd>
                        </div>
                        <div className="flex justify-between gap-2">
                          <dt className="text-muted-foreground">Driver pay</dt>
                          <dd>{zar(r.driverPay)}</dd>
                        </div>
                        <div className="flex justify-between gap-2 font-medium">
                          <dt className="text-muted-foreground">Net</dt>
                          <dd>
                            {zar(r.netContribution)}
                            {r.provisional ? "*" : ""}
                          </dd>
                        </div>
                      </dl>
                      {rated ? (
                        <p className="mt-2 text-[11px] text-muted-foreground">
                          {r.provisional ? "Provisional margin" : "Margin"} {pct(r.marginPct)} · Diagnostic: fuel {pct(r.fuelRatioPct)}, maintenance {pct(r.maintenanceRatioPct)}
                        </p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </>
            )}
            <p className="px-4 pt-3 text-[11px] text-muted-foreground">
              Contribution after driver pay — combination insight, not a driver performance appraisal. Net also includes accidents only where the driver is marked at fault; fuel logged without a driver is shared by trip share. * provisional: missing or unpriced cost data is excluded, never counted as R0.
            </p>
          </CardContent>
        </Card>
      </div>
      )}

      <VehicleCostsSheet
        open={costSheet}
        onOpenChange={setCostSheet}
        vehicles={[...data.vehicles.rows.map((v) => ({ id: v.vehicleId, name: v.vehicleName, registration: v.vehicleRegistration })), ...(rental?.rows.map((v) => ({ id: v.vehicleId, name: v.vehicleName, registration: v.registration })) ?? [])]}
        items={data.costItems}
        incidents={data.incidents}
      />
      <PaySettingsSheet
        open={paySheet}
        onOpenChange={setPaySheet}
        drivers={data.drivers}
        orgDefault={data.orgDefault}
        overrides={data.overrides}
      />
    </div>
  );
}
