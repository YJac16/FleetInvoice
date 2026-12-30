"use client";

import { Button } from "@/components/ui/button";
import { FleetBadge } from "@/features/rental/components/fleet-filter";
import { useRentalAct } from "@/features/rental/components/rental-ui";

type Row = { id: string; name: string; fleet_label: string | null };

/** Move a car or driver between Staff & Travel and Rental Fleet. The database refuses it while the car or driver is in use. */
export function FleetLabelManager({ vehicles, drivers }: { vehicles: Row[]; drivers: Row[] }) {
  const { act, pending } = useRentalAct();
  const list = (kind: "vehicle" | "driver", rows: Row[]) => (
    <ul className="divide-y divide-border">
      {rows.map((r) => {
        const next = r.fleet_label === "rental_fleet" ? "staff_travel" : "rental_fleet";
        return (
          <li key={r.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2">
            <span className="min-w-0 break-words">{r.name}</span>
            <span className="flex items-center gap-2">
              <FleetBadge label={r.fleet_label} />
              <Button size="sm" variant="outline" disabled={pending} onClick={() => act("rental_set_fleet_label", { p_kind: kind, p_id: r.id, p_label: next }, "Fleet changed")}>
                {next === "rental_fleet" ? "Move to Rental" : "Move to Staff & Travel"}
              </Button>
            </span>
          </li>
        );
      })}
    </ul>
  );
  return (
    <div className="grid min-w-0 gap-4 md:grid-cols-2">
      <div className="min-w-0"><p className="mb-1 text-xs font-medium text-muted-foreground">Cars</p>{list("vehicle", vehicles)}</div>
      <div className="min-w-0"><p className="mb-1 text-xs font-medium text-muted-foreground">Drivers</p>{list("driver", drivers)}</div>
    </div>
  );
}
