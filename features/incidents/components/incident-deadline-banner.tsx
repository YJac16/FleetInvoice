"use client";

import { AlarmClock, Clock } from "lucide-react";

import { type DeadlineView } from "@/features/incidents/lib/form";
import { cn } from "@/lib/utils";

const TONE = {
  ok: "border-emerald-600/40 bg-emerald-600/10 text-foreground",
  soon: "border-amber-500/50 bg-amber-500/10 text-foreground",
  overdue: "border-destructive/50 bg-destructive/10 text-foreground",
} as const;

/** Legal police deadline plus the always-visible "Report within 24 hours" nudge. */
export function IncidentDeadlineBanner({ view, policeReported }: { view: DeadlineView; policeReported: boolean }) {
  return (
    <div className="space-y-2" data-testid="incident-deadline">
      <div role="status" className={cn("rounded-lg border p-3 text-sm", TONE[view.tone])} data-testid="legal-deadline-banner">
        <p className="flex items-center gap-2 font-medium">
          <AlarmClock className="size-4 shrink-0" aria-hidden />
          {view.label}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {policeReported ? "Police report made." : `Legal deadline ${view.legalLabel} SAST.`} {view.rule}
        </p>
      </div>
      <p className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3 text-sm" data-testid="nudge-banner">
        <Clock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span>
          <strong className="font-medium">Report within 24 hours.</strong>{" "}
          <span className="text-muted-foreground">Report to SAPS as soon as it is safe, by {view.nudgeLabel} SAST.</span>
        </span>
      </p>
    </div>
  );
}
