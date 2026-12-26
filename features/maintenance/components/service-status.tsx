import { serviceStatus, type ServiceProgress, type ServiceStatus } from "@/features/maintenance/lib/service-status";
import { cn } from "@/lib/utils";

const PILL: Record<Exclude<ServiceStatus, "unknown">, { label: string; cls: string; bar: string }> = {
  overdue: { label: "Overdue", cls: "bg-[#fee2e2] text-[#b91c1c]", bar: "bg-[#dc2626]" },
  due_soon: { label: "Due soon", cls: "bg-[#fef3c7] text-[#b45309]", bar: "bg-[#d97706]" },
  ok: { label: "OK", cls: "bg-[#d1fae5] text-[#047857]", bar: "bg-[#059669]" },
};

/** Static status pill (no pulse). Colour is never the only cue: the text says it too. */
export function ServiceStatusBadge({ status }: { status: ServiceStatus }) {
  if (status === "unknown") return null;
  const p = PILL[status];
  return (
    <span
      data-status={status}
      className={cn(
        "inline-flex h-5 shrink-0 items-center gap-1 rounded-full px-2 font-sans text-xs font-medium whitespace-nowrap",
        p.cls
      )}
    >
      <i aria-hidden className="size-1.5 rounded-full bg-current" />
      {p.label}
    </span>
  );
}

/** Progress toward the next service, from the existing km/date estimates. */
export function ServiceProgressBar({
  progress,
  status,
  label,
}: {
  progress: ServiceProgress;
  status: ServiceStatus;
  label: string;
}) {
  const bar = status === "unknown" ? "bg-[#006dff]" : PILL[status].bar;
  return (
    <div className="space-y-1">
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress.percent}
        aria-valuetext={`${progress.percent}% of the way to the next service, estimated from ${progress.basis === "km" ? "km" : "date"}`}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div
          className={cn("go-grow-x h-full rounded-full", bar)}
          style={{ width: `${progress.percent}%` }}
        />
      </div>
      <p className="text-xs text-muted-foreground tabular-nums">
        {progress.percent}% of the way there (by {progress.basis === "km" ? "km" : "date"})
      </p>
    </div>
  );
}

export { serviceStatus };
