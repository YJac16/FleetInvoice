"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { toast } from "sonner";

import { savePayConfigAction } from "@/app/(dashboard)/profitability/actions";
import { zar } from "@/features/profitability/lib/format";
import { BusyButton } from "@/components/ui/busy-button";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { PAY_MODES, PAY_MODE_LABELS, type PayConfig, type PayMode } from "@/lib/profitability/engine";

const DEFAULT_KEY = "__default__";

function describe(config: PayConfig | null | undefined): string {
  if (!config || config.mode === "none") return "No driver pay";
  if (config.mode === "per_trip") return `${zar(config.perTripAmount ?? 0)} per trip`;
  if (config.mode === "percent_revenue") return `${config.percentRevenue ?? 0}% of trip revenue`;
  return `${zar(config.flatPeriodAmount ?? 0)} per month`;
}

function amountOf(config: PayConfig | null | undefined): string {
  if (!config) return "";
  const v =
    config.mode === "per_trip"
      ? config.perTripAmount
      : config.mode === "percent_revenue"
        ? config.percentRevenue
        : config.mode === "flat_period"
          ? config.flatPeriodAmount
          : null;
  return v === null || v === undefined ? "" : String(v);
}

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  drivers: { id: string; name: string }[];
  orgDefault: PayConfig | null;
  overrides: Record<string, PayConfig>;
};

/** Inline Driver Pay settings drawer. Saving goes through a server action that re-checks access. */
export function PaySettingsSheet({ open, onOpenChange, drivers, orgDefault, overrides }: Props) {
  const router = useRouter();
  const [target, setTarget] = useState<string>(DEFAULT_KEY);
  const current = target === DEFAULT_KEY ? orgDefault : overrides[target] ?? null;

  const [mode, setMode] = useState<PayMode | "inherit">(current?.mode ?? (target === DEFAULT_KEY ? "none" : "inherit"));
  const [amount, setAmount] = useState(amountOf(current));
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const modeOptions = useMemo(
    () => [
      ...(target === DEFAULT_KEY ? [] : [{ value: "inherit", label: "Use organisation default" }]),
      ...PAY_MODES.map((m) => ({ value: m, label: PAY_MODE_LABELS[m] })),
    ],
    [target]
  );

  function selectTarget(next: string) {
    const cfg = next === DEFAULT_KEY ? orgDefault : overrides[next] ?? null;
    setTarget(next);
    setMode(cfg?.mode ?? (next === DEFAULT_KEY ? "none" : "inherit"));
    setAmount(amountOf(cfg));
    setError(null);
  }

  const amountLabel =
    mode === "per_trip" ? "Amount per trip (R)" : mode === "percent_revenue" ? "Share of trip revenue (%)" : "Amount per month (R)";
  const needsAmount = mode === "per_trip" || mode === "percent_revenue" || mode === "flat_period";

  function save() {
    setError(null);
    const value = needsAmount ? Number(amount) : null;
    if (needsAmount && (amount.trim() === "" || !Number.isFinite(value))) {
      setError("Enter an amount.");
      return;
    }
    startTransition(async () => {
      const res = await savePayConfigAction({
        driverId: target === DEFAULT_KEY ? null : target,
        mode,
        perTripAmount: mode === "per_trip" ? value : null,
        percentRevenue: mode === "percent_revenue" ? value : null,
        flatPeriodAmount: mode === "flat_period" ? value : null,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      toast.success("Driver pay saved");
      router.refresh();
    });
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="bg-background p-4 text-foreground">
        <SheetHeader className="p-0 pr-10">
          <SheetTitle>Driver pay settings</SheetTitle>
          <SheetDescription>
            Pay is part of the contribution calculation only. It is never shown to drivers.
          </SheetDescription>
        </SheetHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Applies to
            <select
              value={target}
              onChange={(e) => selectTarget(e.target.value)}
              className="h-10 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm font-medium text-foreground"
            >
              <option value={DEFAULT_KEY}>Organisation default</option>
              {drivers.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>

          <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
            Currently: <span className="font-medium text-foreground">{describe(current)}</span>
            {target !== DEFAULT_KEY && !overrides[target] ? ` (organisation default: ${describe(orgDefault)})` : ""}
          </p>

          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Pay mode
            <select
              value={mode}
              onChange={(e) => {
                setMode(e.target.value as PayMode | "inherit");
                setError(null);
              }}
              className="h-10 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm font-medium text-foreground"
            >
              {modeOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>

          {needsAmount ? (
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              {amountLabel}
              <Input
                inputMode="decimal"
                type="number"
                min={0}
                max={mode === "percent_revenue" ? 100 : undefined}
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="h-10"
              />
            </label>
          ) : null}

          {mode === "flat_period" ? (
            <p className="text-xs text-muted-foreground">
              Monthly amount, prorated by days for other ranges. Split across the vehicles the driver used, by trip share.
            </p>
          ) : null}

          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}

          <div className="mt-auto flex gap-2 pt-2">
            <BusyButton pending={pending} pendingLabel="Saving" onClick={save} className="h-10 flex-1">
              Save
            </BusyButton>
            <Button variant="outline" className="h-10" onClick={() => onOpenChange(false)}>
              Close
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
