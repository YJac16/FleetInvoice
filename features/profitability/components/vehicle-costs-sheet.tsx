"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";

import {
  deleteCostItemAction,
  saveCostItemAction,
  setIncidentFaultAction,
} from "@/app/(dashboard)/profitability/actions";
import { zar } from "@/features/profitability/lib/format";
import { SastDateInput } from "@/components/shared/sast-date-input";
import { BusyButton } from "@/components/ui/busy-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { isoDateToDisplay, parseDisplayDateToIso } from "@/lib/date-range/calendar-text";
import {
  FAULT_LABELS,
  FAULT_VALUES,
  type CostFrequency,
  type CostItem,
  type CostKind,
  type FaultValue,
  type IncidentRow,
} from "@/lib/profitability/engine";
import { cn } from "@/lib/utils";

const KIND_LABELS: Record<CostKind, string> = {
  finance: "Vehicle finance (monthly instalment)",
  insurance: "Insurance (monthly)",
  custom: "Custom cost (tracker, licence, tolls…)",
};

const SELECT = "h-10 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm font-medium text-foreground";

function describeItem(i: CostItem): string {
  const from = i.startDate ? isoDateToDisplay(i.startDate) : null;
  const to = i.endDate ? isoDateToDisplay(i.endDate) : null;
  if (i.frequency === "once_off") return `${zar(i.amount)} once-off · ${from ?? "no date"}`;
  const span = from || to ? ` · ${from ?? "always"} to ${to ?? "ongoing"}` : "";
  return `${zar(i.amount)} per month${span}`;
}

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  vehicles: { id: string; name: string; registration: string | null }[];
  items: CostItem[];
  incidents: IncidentRow[];
};

type Draft = { id: string | null; kind: CostKind; name: string; frequency: CostFrequency; amount: string; start: string; end: string };
const EMPTY: Draft = { id: null, kind: "finance", name: "", frequency: "monthly", amount: "", start: "", end: "" };

/** Admin editor for finance, insurance and custom costs, and the fault on each accident. */
export function VehicleCostsSheet({ open, onOpenChange, vehicles, items, incidents }: Props) {
  const router = useRouter();
  const [tab, setTab] = useState<"costs" | "accidents">("costs");
  const [vehicleId, setVehicleId] = useState(vehicles[0]?.id ?? "");
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const mine = useMemo(() => items.filter((i) => i.vehicleId === vehicleId), [items, vehicleId]);
  const vehicleName = (id: string) => vehicles.find((v) => v.id === id)?.name ?? "Vehicle";
  const startIso = parseDisplayDateToIso(draft.start);
  const endIso = parseDisplayDateToIso(draft.end);
  const onceOff = draft.kind === "custom" && draft.frequency === "once_off";

  function patch(next: Partial<Draft>) {
    setDraft((d) => ({ ...d, ...next }));
    setError(null);
  }

  function edit(i: CostItem) {
    setDraft({
      id: i.id,
      kind: i.kind,
      name: i.kind === "custom" ? i.name : "",
      frequency: i.frequency,
      amount: String(i.amount),
      start: i.startDate ? isoDateToDisplay(i.startDate) : "",
      end: i.endDate ? isoDateToDisplay(i.endDate) : "",
    });
    setError(null);
  }

  function run(task: () => Promise<{ ok: true } | { ok: false; error: string }>, done: string, after?: () => void) {
    startTransition(async () => {
      const res = await task();
      if (!res.ok) {
        setError(res.error);
        return;
      }
      toast.success(done);
      after?.();
      router.refresh();
    });
  }

  function save() {
    setError(null);
    if (draft.amount.trim() === "" || !Number.isFinite(Number(draft.amount))) return setError("Enter an amount.");
    if (draft.start.trim() !== "" && !startIso) return setError("Start date: use DD/MM/YYYY.");
    if (draft.end.trim() !== "" && !endIso) return setError("End date: use DD/MM/YYYY.");
    run(
      () =>
        saveCostItemAction({
          id: draft.id,
          vehicleId,
          kind: draft.kind,
          name: draft.name,
          frequency: draft.kind === "custom" ? draft.frequency : "monthly",
          amount: Number(draft.amount),
          startDate: startIso,
          endDate: onceOff ? null : endIso,
        }),
      "Cost saved",
      () => setDraft(EMPTY)
    );
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-[min(30rem,calc(100vw-1rem))] bg-background p-4 text-foreground">
        <SheetHeader className="p-0 pr-10">
          <SheetTitle>Vehicle costs</SheetTitle>
          <SheetDescription>
            Optional. Only what you add is counted. Never shown to drivers.
          </SheetDescription>
        </SheetHeader>

        <div role="group" aria-label="Section" className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1">
          {(["costs", "accidents"] as const).map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={tab === t}
              onClick={() => setTab(t)}
              className={cn(
                "h-9 rounded-lg text-sm font-medium",
                tab === t ? "bg-card text-foreground shadow-xs ring-1 ring-foreground/10" : "text-muted-foreground"
              )}
            >
              {t === "costs" ? "Fixed & custom" : "Accidents"}
            </button>
          ))}
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pb-2">
          {tab === "costs" ? (
            <>
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                Vehicle
                <select value={vehicleId} onChange={(e) => { setVehicleId(e.target.value); setDraft(EMPTY); }} className={SELECT}>
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                      {v.registration ? ` · ${v.registration}` : ""}
                    </option>
                  ))}
                </select>
              </label>

              {mine.length === 0 ? (
                <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">No extra costs set for this vehicle.</p>
              ) : (
                <ul className="divide-y rounded-xl border">
                  {mine.map((i) => (
                    <li key={i.id} className="flex items-start gap-2 px-3 py-2.5 text-sm">
                      <div className="min-w-0 flex-1">
                        <p className="truncate pt-1.5 font-medium">{i.name}</p>
                        <p className="text-xs break-words text-muted-foreground">{describeItem(i)}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                      <Button size="sm" variant="ghost" className="h-9 px-2.5" onClick={() => edit(i)}>Edit</Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-9 px-2.5 text-destructive"
                        disabled={pending}
                        onClick={() => run(() => deleteCostItemAction(i.id), "Cost removed", () => draft.id === i.id && setDraft(EMPTY))}
                      >
                        Remove
                      </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              <div className="space-y-3.5 rounded-xl border p-3">
                <p className="text-sm font-medium">{draft.id ? "Edit cost" : "Add a cost"}</p>
                <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                  Type
                  <select
                    value={draft.kind}
                    disabled={draft.id !== null}
                    onChange={(e) => patch({ kind: e.target.value as CostKind })}
                    className={SELECT}
                  >
                    {(Object.keys(KIND_LABELS) as CostKind[]).map((k) => (
                      <option key={k} value={k}>{KIND_LABELS[k]}</option>
                    ))}
                  </select>
                </label>
                {draft.kind === "custom" ? (
                  <>
                    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                      Name
                      <Input value={draft.name} maxLength={80} onChange={(e) => patch({ name: e.target.value })} className="h-10" placeholder="Tracker" />
                    </label>
                    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                      How often
                      <select value={draft.frequency} onChange={(e) => patch({ frequency: e.target.value as CostFrequency })} className={SELECT}>
                        <option value="monthly">Monthly</option>
                        <option value="once_off">Once-off</option>
                      </select>
                    </label>
                  </>
                ) : null}
                <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                  {onceOff ? "Amount (R)" : "Amount per month (R)"}
                  <Input inputMode="decimal" type="number" min={0} step="0.01" value={draft.amount} onChange={(e) => patch({ amount: e.target.value })} className="h-10" />
                </label>
                <div className={cn("grid gap-2", onceOff ? "grid-cols-1" : "grid-cols-1 min-[420px]:grid-cols-2")}>
                  <SastDateInput
                    hideEmptyHint
                    id="vc-start"
                    label={onceOff ? "Date of cost" : draft.kind === "finance" ? "First instalment" : "From (optional)"}
                    text={draft.start}
                    onTextChange={(t) => patch({ start: t })}
                    invalid={draft.start.trim() !== "" && !startIso}
                  />
                  {!onceOff ? (
                    <SastDateInput
                    hideEmptyHint
                      id="vc-end"
                      label={draft.kind === "finance" ? "Last instalment (paid off)" : "Until (optional)"}
                      text={draft.end}
                      onTextChange={(t) => patch({ end: t })}
                      invalid={draft.end.trim() !== "" && !endIso}
                      fieldError={startIso && endIso && endIso < startIso ? "Must be after the start" : null}
                    />
                  ) : null}
                </div>
                {draft.kind === "finance" ? (
                  <p className="text-xs text-muted-foreground">Counts only between these dates, so a paid-off vehicle stops carrying the instalment.</p>
                ) : null}
                {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
                <div className="flex gap-2">
                  <BusyButton pending={pending} pendingLabel="Saving" onClick={save} className="h-10 flex-1">
                    {draft.id ? "Save changes" : "Add cost"}
                  </BusyButton>
                  {draft.id ? (
                    <Button variant="outline" className="h-10" onClick={() => setDraft(EMPTY)}>Cancel</Button>
                  ) : null}
                </div>
              </div>
            </>
          ) : (
            <>
              <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
                Accident cost is the excess once it is paid. It always counts against the vehicle. In the Driver–Vehicle view it only counts against a driver marked “at fault”.
              </p>
              {incidents.length === 0 ? (
                <p className="text-sm text-muted-foreground">No accidents in this date range.</p>
              ) : (
                <ul className="space-y-2">
                  {incidents.map((i) => (
                    <li key={i.incidentId} className="min-w-0 rounded-xl border p-3 text-sm">
                      <div className="flex flex-wrap justify-between gap-1">
                        <span className="font-medium">{i.referenceCode}</span>
                        <span className="text-xs text-muted-foreground">{isoDateToDisplay(i.occurredOn)}</span>
                      </div>
                      <p className="truncate text-xs text-muted-foreground">
                        {vehicleName(i.vehicleId)} · {i.driverName ?? "No driver recorded"}
                      </p>
                      <p className="mt-1 text-xs">
                        {i.excessPaid ? `Excess paid ${zar(i.excessAmount)}` : "Excess not paid yet (not counted)"}
                        {i.excessPaid && i.linkedBillCounted ? " · already in a workshop bill, not added again" : ""}
                      </p>
                      <label className="mt-2 flex flex-col gap-1 text-xs text-muted-foreground">
                        Driver at fault?
                        <select
                          aria-label={`Fault for ${i.referenceCode}`}
                          value={i.driverAtFault}
                          disabled={pending}
                          onChange={(e) =>
                            run(() => setIncidentFaultAction({ incidentId: i.incidentId, value: e.target.value }), "Fault saved")
                          }
                          className={SELECT}
                        >
                          {FAULT_VALUES.map((f: FaultValue) => (
                            <option key={f} value={f}>{FAULT_LABELS[f]}</option>
                          ))}
                        </select>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
              {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
            </>
          )}
        </div>
        <Button variant="outline" className="h-10" onClick={() => onOpenChange(false)}>Close</Button>
      </SheetContent>
    </Sheet>
  );
}
