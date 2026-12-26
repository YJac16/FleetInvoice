"use client";

import { AlarmClock } from "lucide-react";

import { type DeadlineView } from "@/features/incidents/lib/form";
import { cn } from "@/lib/utils";

const TONE = {
  ok: "border-emerald-600/40 bg-emerald-600/10 text-foreground",
  soon: "border-amber-500/50 bg-amber-500/10 text-foreground",
  overdue: "border-destructive/50 bg-destructive/10 text-foreground",
} as const;

/**
 * ONE compact deadline banner. The primary line is the live police deadline
 * ("Police report due in 3 days"). The 24-hour NRTA guidance and the legal
 * deadline sit underneath it as secondary detail so they never read as two
 * competing deadlines.
 */
export function IncidentDeadlineBanner({ view, policeReported }: { view: DeadlineView; policeReported: boolean }) {
  return (
    <div role="status" className={cn("rounded-lg border p-3 text-sm", TONE[view.tone])} data-testid="incident-deadline">
      <p className="flex items-center gap-2 font-medium" data-testid="legal-deadline-banner">
        <AlarmClock className="size-4 shrink-0" aria-hidden />
        {view.label}
      </p>
      <p className="mt-1 text-xs text-muted-foreground" data-testid="deadline-detail">
        {policeReported ? "Police report made. " : `Legal deadline ${view.legalLabel} SAST. `}
        Report to SAPS as soon as it is safe, ideally within 24 hours (by {view.nudgeLabel} SAST). {view.rule}
      </p>
    </div>
  );
}
