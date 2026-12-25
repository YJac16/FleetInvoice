import { formatIsoDateDisplay } from "@/lib/date-range/calendar-text";
import Link from "next/link";

import { ChartCard } from "@/features/dashboard/components/dashboard-visuals";
import type { MaintenanceDueCardData } from "@/features/dashboard/lib/maintenance-card";
import {
  ServiceProgressBar,
  ServiceStatusBadge,
} from "@/features/maintenance/components/service-status";

const EST = (
  <span className="ml-1 rounded bg-muted px-1 py-px text-[10px] font-medium text-muted-foreground uppercase">
    estimate
  </span>
);

/** Small "Maintenance due" card: top rows from the org's own intervals. Estimates only, no money. */
export function MaintenanceDueCard({ data }: { data: MaintenanceDueCardData }) {
  const summary = [
    data.overdue ? `${data.overdue} overdue` : null,
    data.dueSoon ? `${data.dueSoon} due soon` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <ChartCard
      title="Maintenance due"
      testId="maintenance-due-card"
      index={1}
      aside={summary ? <span className="text-xs text-muted-foreground">{summary}</span> : null}
    >
      {!data.hasIntervals ? (
        <p data-empty-chart="" className="text-sm text-muted-foreground">
          No service intervals set yet.{" "}
          {data.canEditIntervals ? (
            <Link
              href="/maintenance/due#intervals-heading"
              className="font-medium text-[#0050c8] underline-offset-2 dark:text-[#7db2ff] hover:underline"
            >
              Set service intervals
            </Link>
          ) : (
            "An administrator needs to set them."
          )}
        </p>
      ) : data.rows.length === 0 ? (
        <p data-empty-chart="" className="text-sm text-muted-foreground">
          Nothing to forecast yet. A Final bill with a vehicle and part gives a due estimate.
        </p>
      ) : (
        <>
          <ul className="space-y-3" aria-label="Maintenance due, estimates">
            {data.rows.map((r) => (
              <li key={r.key} className="space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{r.part}</p>
                    <p className="truncate text-xs text-muted-foreground">{r.vehicle}</p>
                  </div>
                  <ServiceStatusBadge status={r.status} />
                </div>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {r.dueDate || r.dueKm != null ? (
                    <>
                      {r.dueKm != null ? (
                        <span>
                          Due at ~{r.dueKm.toLocaleString("en-ZA")} km{EST}
                        </span>
                      ) : null}
                      {r.dueKm != null && r.dueDate ? <br /> : null}
                      {r.dueDate ? (
                        <span>
                          Due around {formatIsoDateDisplay(r.dueDate)}
                          {EST}
                        </span>
                      ) : null}
                    </>
                  ) : (
                    "Not enough readings"
                  )}
                </p>
                {r.progress ? (
                  <ServiceProgressBar
                    progress={r.progress}
                    status={r.status}
                    label={`${r.part}, ${r.vehicle}: progress to next service (estimate)`}
                  />
                ) : null}
              </li>
            ))}
          </ul>
          <Link
            href="/maintenance/due"
            className="inline-block text-sm font-medium text-[#0050c8] underline-offset-2 dark:text-[#7db2ff] hover:underline"
          >
            View all{data.total > data.rows.length ? ` (${data.total})` : ""}
          </Link>
        </>
      )}
    </ChartCard>
  );
}
