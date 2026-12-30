"use client";

import { ChevronDown } from "lucide-react";
import { useState } from "react";

import { ActionForm } from "@/features/rental/components/rental-ui";
import { cn } from "@/lib/utils";

export type RentalSettingsValues = {
  checkin_dow: number; checkin_time: string; settlement_dow: number; weekly_km_limit: number;
  cap_deposit_factor: number; cap_rent_factor: number; checkin_grace_days: number; missed_pause_after: number;
};

export const DEFAULT_RENTAL_SETTINGS: RentalSettingsValues = {
  checkin_dow: 0, checkin_time: "18:00", settlement_dow: 1, weekly_km_limit: 3000,
  cap_deposit_factor: 1, cap_rent_factor: 1.5, checkin_grace_days: 2, missed_pause_after: 2,
};

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((l, i) => ({ value: String(i), label: l }));

/** Collapsible, compact editor for the organisation's rental defaults (times are SAST). */
export function RentalSettings({ values }: { values: RentalSettingsValues }) {
  const [open, setOpen] = useState(false);
  const v = values;
  return (
    <div className="mb-6 min-w-0 rounded-xl border border-border bg-card">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left">
        <span className="min-w-0">
          <span className="block text-sm font-medium">Rental settings</span>
          <span className="block break-words text-xs text-muted-foreground">
            Check-in {DAYS[v.checkin_dow]?.label} {v.checkin_time} · settlement {DAYS[v.settlement_dow]?.label} · {v.weekly_km_limit.toLocaleString("en-ZA")} km/week · cap {v.cap_deposit_factor}× deposit or {v.cap_rent_factor}× rent
          </span>
        </span>
        <ChevronDown className={cn("size-4 shrink-0 transition-transform", open && "rotate-180")} aria-hidden />
      </button>
      {open ? (
        <div className="min-w-0 border-t border-border p-4">
          <ActionForm
            fn="rental_save_settings"
            submit="Save settings"
            ok="Settings saved"
            fields={[
              { name: "p_checkin_dow", label: "Check-in day", type: "select", required: true, defaultValue: String(v.checkin_dow), options: DAYS },
              { name: "p_checkin_time", label: "Check-in time (SAST)", type: "time", required: true, defaultValue: v.checkin_time },
              { name: "p_settlement_dow", label: "Settlement day", type: "select", required: true, defaultValue: String(v.settlement_dow), options: DAYS },
              { name: "p_weekly_km_limit", label: "Weekly km limit", type: "number", required: true, defaultValue: v.weekly_km_limit },
              { name: "p_cap_deposit_factor", label: "Arrears cap: × deposit held", type: "number", required: true, defaultValue: v.cap_deposit_factor },
              { name: "p_cap_rent_factor", label: "Arrears cap: × weekly rent", type: "number", required: true, defaultValue: v.cap_rent_factor },
              { name: "p_grace_days", label: "Link grace days after the week", type: "number", required: true, defaultValue: v.checkin_grace_days },
              { name: "p_missed_pause_after", label: "Prompt pause/recall after missed", type: "number", required: true, defaultValue: v.missed_pause_after },
            ]}
          />
          <p className="mt-2 text-xs text-muted-foreground">The cap is whichever is lower: deposit held × factor, or weekly rent × factor (no deposit held uses the rent factor).</p>
        </div>
      ) : null}
    </div>
  );
}
