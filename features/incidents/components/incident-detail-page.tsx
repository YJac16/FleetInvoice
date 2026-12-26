"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useId, useState } from "react";
import { toast } from "sonner";

import { useOrg } from "@/components/layout/org-context";
import { DrivePill, PolicePill, StatusPill } from "@/features/incidents/components/incident-badges";
import { IncidentFollowupPanel } from "@/features/incidents/components/incident-followup-panel";
import {
  InjuriesPanel,
  InjuryFlagNote,
  OverviewPanel,
  PartiesPanel,
  PhotosPanel,
  PolicePanel,
  TimelinePanel,
} from "@/features/incidents/components/incident-panels";
import { STATUS_LABELS } from "@/features/incidents/lib/form";
import { driveState, officeCapabilities, policeState } from "@/features/incidents/lib/office";
import { useActiveOrgId } from "@/hooks/use-active-org-id";
import { incidentAccess } from "@/lib/incidents/access";
import { formatSastDateTime, sastDate } from "@/lib/incidents/deadline";
import { cn } from "@/lib/utils";
import { addIncidentEvent, getIncidentDetail, updateIncident } from "@/services/incidents.service";
import { listDrivers } from "@/services/drivers.service";
import { listVehicles } from "@/services/vehicles.service";
import { getErrorMessage } from "@/utils/errors";

type TabId = "overview" | "police" | "people" | "photos" | "injuries" | "timeline" | "followup";

export function IncidentDetailPage({ incidentId }: { incidentId: string }) {
  const organisationId = useActiveOrgId();
  const { activeRole, isPlatformOwner, canModule } = useOrg();
  const access = incidentAccess(activeRole, isPlatformOwner, canModule);
  const caps = officeCapabilities(activeRole, isPlatformOwner, access);
  const qc = useQueryClient();
  const [tab, setTab] = useState<TabId>("overview");
  const baseId = useId();

  // Money is not loaded here (followup:false) until the follow-up tab is built. Injuries are
  // fetched by getIncidentDetail ONLY when access.injuries is true (admin and owner).
  const q = useQuery({
    queryKey: ["incident-office-detail", organisationId, incidentId, access.injuries],
    queryFn: () => getIncidentDetail(organisationId!, incidentId, { ...access, followup: false, injuries: caps.injuries }),
    enabled: Boolean(organisationId) && access.view,
  });
  const vehiclesQ = useQuery({ queryKey: ["incident-vehicles", organisationId], queryFn: () => listVehicles(organisationId!), enabled: Boolean(organisationId) });
  const driversQ = useQuery({ queryKey: ["incident-drivers", organisationId], queryFn: () => listDrivers(organisationId!), enabled: Boolean(organisationId) });

  const lock = useMutation({
    mutationFn: async (next: boolean) => {
      await updateIncident(organisationId!, incidentId, { locked_by_admin: next });
      await addIncidentEvent(organisationId!, incidentId, next ? "locked" : "unlocked");
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["incident-office-detail"] }),
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  if (!access.view) return <p className="text-sm text-muted-foreground">You do not have access to incidents.</p>;
  if (q.isLoading) return <p className="text-sm text-muted-foreground">Loading incident…</p>;
  const d = q.data;
  if (!d || !organisationId) return <p className="text-sm text-muted-foreground">Incident not found.</p>;

  const i = d.incident;
  const now = new Date();
  const vehicle = (vehiclesQ.data ?? []).find((v) => v.id === i.vehicle_id);
  const driver = (driversQ.data ?? []).find((x) => x.id === i.driver_id);
  const ctx = { organisationId, incident: i, caps };

  const tabs: { id: TabId; label: string }[] = [
    { id: "overview", label: "Overview" },
    { id: "police", label: "Police" },
    { id: "people", label: "People" },
    { id: "photos", label: "Photos" },
    ...(caps.injuries ? [{ id: "injuries" as const, label: "Injuries" }] : []),
    { id: "timeline", label: "Timeline" },
    ...(caps.lock ? [{ id: "followup" as const, label: "Follow-up" }] : []),
  ];

  return (
    <div className="min-w-0 space-y-6">
      <div className="space-y-3">
        <Link href="/incidents" className="inline-flex min-h-11 items-center text-sm text-muted-foreground underline-offset-4 hover:underline">
          All incidents
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h1 className="font-sans font-semibold text-2xl tracking-tight">{i.reference_code}</h1>
            <p className="text-sm text-muted-foreground tabular-nums">
              {formatSastDateTime(i.occurred_at)} SAST · {vehicle?.registration_number || vehicle?.name || "Vehicle"} · {driver?.full_name ?? "No driver"}
              {i.trip_id ? (
                <>
                  {" · "}
                  <Link href="/trips" className="underline underline-offset-4">Linked trip</Link>
                </>
              ) : null}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill label={STATUS_LABELS[i.status]} />
            <PolicePill state={policeState(i, now)} />
            <DrivePill state={driveState(i, sastDate(now))} />
          </div>
        </div>
        {caps.lock ? (
          <label className="flex min-h-11 items-center gap-3 text-sm" data-testid="lock-toggle">
            <input type="checkbox" className="size-5" checked={i.locked_by_admin} disabled={lock.isPending} onChange={(e) => lock.mutate(e.target.checked)} />
            Lock report for driver
          </label>
        ) : i.locked_by_admin ? (
          <p className="text-sm text-muted-foreground">Locked for the driver.</p>
        ) : null}
        {caps.readOnly ? <p className="text-xs text-muted-foreground" data-testid="readonly-note">View only.</p> : null}
        {!caps.injuries ? <InjuryFlagNote incident={i} /> : null}
      </div>

      <div role="tablist" aria-label="Incident sections" className="flex gap-1 overflow-x-auto border-b">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            id={`${baseId}-${t.id}-tab`}
            aria-selected={tab === t.id}
            aria-controls={`${baseId}-panel`}
            onClick={() => setTab(t.id)}
            className={cn("min-h-11 shrink-0 border-b-2 px-4 text-sm font-medium motion-safe:transition-colors motion-safe:duration-150", tab === t.id ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`${baseId}-panel`} aria-labelledby={`${baseId}-${tab}-tab`}>
        {tab === "overview" ? <OverviewPanel incident={i} /> : null}
        {tab === "police" ? <PolicePanel ctx={ctx} /> : null}
        {tab === "people" ? <PartiesPanel ctx={ctx} parties={d.parties} /> : null}
        {tab === "photos" ? <PhotosPanel ctx={ctx} photos={d.photos} /> : null}
        {tab === "injuries" && caps.injuries ? <InjuriesPanel ctx={ctx} access={access} injuries={d.injuries ?? []} /> : null}
        {tab === "timeline" ? <TimelinePanel ctx={ctx} events={d.events} /> : null}
        {tab === "followup" && caps.lock ? <IncidentFollowupPanel incident={i} /> : null}
      </div>
    </div>
  );
}
