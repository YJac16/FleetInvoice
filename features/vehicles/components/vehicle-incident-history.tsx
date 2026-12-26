"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { useOrg } from "@/components/layout/org-context";
import { DrivePill, StatusPill } from "@/features/incidents/components/incident-badges";
import { STATUS_LABELS } from "@/features/incidents/lib/form";
import { incidentAccess } from "@/lib/incidents/access";
import type { IncidentStatus } from "@/lib/incidents/types";
import { listVehicleIncidentSummaries } from "@/services/incidents.service";

/** "Off road" badge: an incident off-road window covers today (SAST). No money, no injuries. */
export function OffRoadBadge({ active }: { active: boolean }) {
  if (!active) return null;
  return (
    <span className="ml-2 inline-flex rounded-full bg-destructive/15 px-2 py-0.5 text-xs font-medium text-foreground" data-testid="off-road-badge">
      Off road
    </span>
  );
}

export function useVehicleIncidentAccess() {
  const { activeRole, isPlatformOwner, canModule } = useOrg();
  return incidentAccess(activeRole, isPlatformOwner, canModule).view;
}

export function VehicleIncidentHistory({ organisationId, vehicleId }: { organisationId: string; vehicleId: string }) {
  const allowed = useVehicleIncidentAccess();
  const q = useQuery({
    queryKey: ["vehicle-incidents", organisationId, vehicleId],
    queryFn: () => listVehicleIncidentSummaries(organisationId, vehicleId),
    enabled: allowed,
  });
  if (!allowed) return null;
  const rows = q.data ?? [];
  return (
    <section className="space-y-2" aria-label="Incident history" data-testid="vehicle-incident-history">
      <h3 className="text-sm font-semibold">Incident history</h3>
      {q.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {!q.isLoading && rows.length === 0 ? <p className="text-sm text-muted-foreground">No incidents recorded.</p> : null}
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.id}>
            <Link href={`/incidents/${r.id}`} className="flex min-h-11 flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm">
              <span className="font-medium">{r.reference_code}</span>
              <span className="text-muted-foreground">{r.occurred_at.slice(0, 10).split("-").reverse().join("/")}</span>
              <StatusPill label={STATUS_LABELS[r.status as IncidentStatus] ?? r.status} />
              <DrivePill state={r.vehicle_driveable ? { kind: "driveable", label: "Driveable" } : { kind: "off_road", label: "Off road" }} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
