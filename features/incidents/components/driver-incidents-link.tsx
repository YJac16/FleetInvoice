import { ChevronRight, TriangleAlert } from "lucide-react";
import Link from "next/link";

/** Labelled entry point to accident reporting (the header icon stays too). */
export function DriverIncidentsLink() {
  return (
    <Link
      href="/driver/incidents"
      className="flex min-h-12 items-center gap-3 rounded-xl border bg-card px-4 text-sm font-medium text-card-foreground motion-safe:transition-colors motion-safe:duration-150 hover:bg-muted/50 active:scale-[0.98]"
    >
      <TriangleAlert className="size-5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
      <span className="min-w-0 flex-1">Incidents: report an accident</span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </Link>
  );
}
