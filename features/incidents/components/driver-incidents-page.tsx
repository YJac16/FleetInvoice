"use client";

import { useQuery } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import Link from "next/link";

import { buttonVariants } from "@/components/ui/button";
import { deadlineView, isDriverEditable, STATUS_LABELS } from "@/features/incidents/lib/form";
import { useActiveOrgId } from "@/hooks/use-active-org-id";
import { formatSastDateTime } from "@/lib/incidents/deadline";
import type { Incident } from "@/lib/incidents/types";
import { cn } from "@/lib/utils";
import { listIncidents } from "@/services/incidents.service";

const TONE = {
  ok: "bg-emerald-600/15 text-foreground",
  soon: "bg-amber-500/20 text-foreground",
  overdue: "bg-destructive/15 text-foreground",
} as const;

export function IncidentCard({ incident, vehicleLabel, now }: { incident: Incident; vehicleLabel: string; now?: Date }) {
  const editable = isDriverEditable(incident);
  const view = incident.police_reported
    ? null
    : deadlineView(
        { occurredAt: incident.occurred_at, anyInjuryOrFatality: incident.any_injury || incident.any_fatality, reportedAtScene: false, policeReported: false },
        now
      );
  return (
    <li>
      <Link
        href={`/driver/incidents/${incident.id}`}
        className="block min-h-14 space-y-2 rounded-xl border bg-card p-4 text-card-foreground motion-safe:transition-colors motion-safe:duration-150 hover:bg-muted/50 active:scale-[0.98]"
      >
        <div className="flex items-start justify-between gap-2">
          <p className="font-semibold">{incident.reference_code}</p>
          <span className="shrink-0 rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium">{STATUS_LABELS[incident.status]}</span>
        </div>
        <p className="text-sm text-muted-foreground tabular-nums">
          {formatSastDateTime(incident.occurred_at)} SAST · {vehicleLabel}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {view ? (
            <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-medium", TONE[view.tone])} data-testid="deadline-badge">
              {view.label}
            </span>
          ) : null}
          <span className="text-xs text-muted-foreground">{editable ? "Tap to update" : "View only"}</span>
        </div>
      </Link>
    </li>
  );
}

export function DriverIncidentsPage() {
  const organisationId = useActiveOrgId();
  const { vehicleNames } = useVehicleNames(organisationId);
  const q = useQuery({
    queryKey: ["driver-incidents", organisationId],
    queryFn: () => listIncidents(organisationId!),
    enabled: Boolean(organisationId),
  });
  return (
    <div className="driver-incident-page min-w-0 space-y-4">
      <h1 className="text-lg font-semibold">Accidents and incidents</h1>
      <Link href="/driver/incidents/new" className={cn(buttonVariants(), "min-h-12 w-full text-base")}>
        <Plus className="mr-2 size-4" aria-hidden />
        Report an incident
      </Link>
      {q.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : q.isError ? (
        <p role="alert" className="text-sm text-destructive">Could not load your reports.</p>
      ) : (q.data ?? []).length === 0 ? (
        <p className="rounded-xl border p-4 text-sm text-muted-foreground">No reports yet. If something happens on the road, tap Report an incident.</p>
      ) : (
        <ul className="space-y-3">
          {(q.data ?? []).map((i) => (
            <IncidentCard key={i.id} incident={i} vehicleLabel={vehicleNames.get(i.vehicle_id) ?? "Vehicle"} />
          ))}
        </ul>
      )}
    </div>
  );
}

import { listVehicles } from "@/services/vehicles.service";
function useVehicleNames(organisationId: string | null | undefined) {
  const q = useQuery({
    queryKey: ["incident-vehicles", organisationId],
    queryFn: () => listVehicles(organisationId!),
    enabled: Boolean(organisationId),
  });
  const map = new Map<string, string>();
  for (const v of q.data ?? []) map.set(v.id, v.registration_number || v.name);
  return { vehicleNames: map };
}
