"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";

import { useOrg } from "@/components/layout/org-context";
import { DriverIncidentForm } from "@/features/incidents/components/driver-incident-form";
import { IncidentDeadlineBanner } from "@/features/incidents/components/incident-deadline-banner";
import { PhotoThumb } from "@/features/incidents/components/photo-thumb";
import { CHANNEL_LABELS, deadlineView, isDriverEditable, STATUS_LABELS } from "@/features/incidents/lib/form";
import { useActiveOrgId } from "@/hooks/use-active-org-id";
import { formatSastDateTime } from "@/lib/incidents/deadline";
import { incidentAccess } from "@/lib/incidents/access";
import { getIncidentDetail } from "@/services/incidents.service";

/** Unlocked own report: the editable form. Locked: read-only summary (no injuries, no money). */
export function DriverIncidentDetail({ incidentId }: { incidentId: string }) {
  const organisationId = useActiveOrgId();
  const { activeRole, isPlatformOwner, canModule } = useOrg();
  const access = incidentAccess(activeRole, isPlatformOwner, canModule);
  const q = useQuery({
    queryKey: ["incident-detail", organisationId, incidentId],
    queryFn: () => getIncidentDetail(organisationId!, incidentId, access),
    enabled: Boolean(organisationId),
  });
  if (q.isLoading) return <p className="text-sm text-muted-foreground">Loading report…</p>;
  const d = q.data;
  if (!d) return <p className="text-sm text-muted-foreground">Report not found.</p>;
  const i = d.incident;

  if (isDriverEditable(i)) {
    return (
      <div className="driver-incident-page min-w-0 space-y-4">
        <h1 className="text-lg font-semibold">Update report</h1>
        <DriverIncidentForm incidentId={incidentId} />
      </div>
    );
  }

  const view = deadlineView({ occurredAt: i.occurred_at, anyInjuryOrFatality: i.any_injury || i.any_fatality, reportedAtScene: false, policeReported: i.police_reported });
  return (
    <div className="driver-incident-page min-w-0 space-y-4" data-testid="incident-readonly">
      <h1 className="text-lg font-semibold">{i.reference_code}</h1>
      <p className="rounded-lg border bg-muted/40 p-3 text-sm">This report is locked. Contact your office to change it.</p>
      <IncidentDeadlineBanner view={view} policeReported={i.police_reported} />
      <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-2 text-sm">
        <dt className="text-muted-foreground">Status</dt>
        <dd>{STATUS_LABELS[i.status]}</dd>
        <dt className="text-muted-foreground">When</dt>
        <dd className="tabular-nums">{formatSastDateTime(i.occurred_at)} SAST</dd>
        <dt className="text-muted-foreground">Where</dt>
        <dd>{i.location_address || "Not given"}</dd>
        <dt className="text-muted-foreground">What happened</dt>
        <dd className="whitespace-pre-wrap">{i.description}</dd>
        {i.police_reported ? (
          <>
            <dt className="text-muted-foreground">Police</dt>
            <dd>
              {[i.police_report_channel ? CHANNEL_LABELS[i.police_report_channel] : null, i.police_station_name, i.police_ref_number ? `${i.police_ref_type ?? ""} ${i.police_ref_number}`.trim() : null].filter(Boolean).join(" · ")}
            </dd>
          </>
        ) : null}
      </dl>
      {d.photos.length ? (
        <ul className="grid grid-cols-3 gap-2" aria-label="Photos">
          {d.photos.map((p) => (
            <li key={p.id}>
              <PhotoThumb photo={p} />
            </li>
          ))}
        </ul>
      ) : null}
      <Link href="/driver/incidents" className="inline-flex min-h-11 items-center text-sm font-medium underline-offset-4 hover:underline">
        Back to my reports
      </Link>
    </div>
  );
}
