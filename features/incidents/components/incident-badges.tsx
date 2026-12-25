import { cn } from "@/lib/utils";
import type { DriveState, PoliceState } from "@/features/incidents/lib/office";

const TONE = {
  ok: "bg-emerald-600/15 text-foreground",
  soon: "bg-amber-500/20 text-foreground",
  overdue: "bg-destructive/15 text-foreground",
} as const;

export function PolicePill({ state }: { state: PoliceState }) {
  return (
    <span className={cn("inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium", TONE[state.tone])} data-testid="police-pill">
      {state.label}
    </span>
  );
}

export function DrivePill({ state }: { state: DriveState }) {
  return (
    <span
      className={cn(
        "inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium",
        state.kind === "driveable" ? "bg-muted text-foreground" : state.kind === "off_road" ? "bg-destructive/15 text-foreground" : "bg-amber-500/20 text-foreground"
      )}
      data-testid="drive-pill"
    >
      {state.label}
    </span>
  );
}

export function StatusPill({ label }: { label: string }) {
  return <span className="inline-flex rounded-full bg-secondary px-2.5 py-0.5 text-xs font-medium text-secondary-foreground">{label}</span>;
}
