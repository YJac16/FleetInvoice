"use client";

import { FLEET_FILTERS, FLEET_FILTER_LABELS, type FleetFilter as Filter } from "@/lib/rental/logic";
import { cn } from "@/lib/utils";

/** All / Staff & Travel / Rental Fleet. Defaults to "all", which changes nothing. */
export function FleetFilter({ value, onChange, className }: { value: Filter; onChange: (v: Filter) => void; className?: string }) {
  return (
    <div role="group" aria-label="Fleet" className={cn("inline-flex max-w-full flex-wrap rounded-xl border bg-card p-1", className)}>
      {FLEET_FILTERS.map((f) => (
        <button
          key={f}
          type="button"
          aria-pressed={value === f}
          onClick={() => onChange(f)}
          className={cn("rounded-lg px-3 py-1.5 text-sm transition-colors", value === f ? "bg-muted font-medium" : "text-muted-foreground hover:text-foreground")}
        >
          {FLEET_FILTER_LABELS[f]}
        </button>
      ))}
    </div>
  );
}

export function FleetBadge({ label }: { label: string | null | undefined }) {
  return (
    <span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-medium", label === "rental_fleet" ? "bg-sky-500/15 text-sky-700 dark:text-sky-300" : "bg-muted text-muted-foreground")}>
      {label === "rental_fleet" ? "Rental" : "Staff & Travel"}
    </span>
  );
}
