"use client";

import { Lock } from "lucide-react";

import { useOrg } from "@/components/layout/org-context";
import { ClaimCard, DowntimeCard, QuotesCard, StatusStepper, WorkshopCard } from "@/features/incidents/components/followup-cards";
import { useActiveOrgId } from "@/hooks/use-active-org-id";
import { incidentAccess } from "@/lib/incidents/access";
import type { Incident } from "@/lib/incidents/types";

/**
 * Admin follow-up (claims, excess, quotes, workshop, downtime).
 *  - platform_owner, organisation_admin, manager only. Anyone else renders nothing.
 *  - Growth and Scale only (maintenance module). Starter admins/managers get a neutral plan card.
 * The money cards mount only after both gates pass, so no other role or plan ever queries
 * incident_financials or incident_quotes.
 */
export function IncidentFollowupPanel({ incident }: { incident: Incident }) {
  const organisationId = useActiveOrgId();
  const { activeRole, isPlatformOwner, canModule } = useOrg();
  const roleOk = isPlatformOwner || activeRole === "organisation_admin" || activeRole === "manager";
  if (!roleOk || !organisationId) return null;

  const access = incidentAccess(activeRole, isPlatformOwner, canModule);
  if (!access.followup) {
    return (
      <div className="flex items-start gap-3 rounded-xl border bg-muted/30 p-5 text-sm" data-testid="followup-upgrade">
        <Lock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <p>Admin follow-up (claims, quotes, workshop &amp; downtime) is available on Growth and Scale plans.</p>
      </div>
    );
  }
  const p = { organisationId, incident, access };
  return (
    <div className="space-y-4" data-testid="followup-panel">
      <StatusStepper {...p} />
      <ClaimCard {...p} />
      <QuotesCard {...p} />
      <WorkshopCard {...p} />
      <DowntimeCard {...p} />
    </div>
  );
}
