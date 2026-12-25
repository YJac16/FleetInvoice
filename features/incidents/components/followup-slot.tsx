import type { IncidentDetail } from "@/services/incidents.service";

/**
 * Mount point for Chunk 4 (admin follow-up: claims, excess, quotes, workshop link, downtime).
 * Rendered only when the viewer has incidents:followup AND the maintenance module. No money is
 * loaded here yet: the detail page fetches without financials until Chunk 4 fills this in.
 */
export function IncidentFollowupSlot({ detail }: { detail: IncidentDetail }) {
  return (
    <div data-testid="followup-slot" data-incident-id={detail.incident.id} className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">
      Claims and follow-up arrive in the next update.
    </div>
  );
}
