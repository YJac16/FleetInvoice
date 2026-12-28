import { BAND_LABELS, type Band, type EvaluatedCombination } from "@/lib/profitability/engine";
import { cn } from "@/lib/utils";

/** Tinted pill + text label: colour is never the only signal. */
export const BAND_CLASSES: Record<Band, string> = {
  green: "bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-200",
  amber: "bg-amber-100 text-amber-900 dark:bg-amber-500/20 dark:text-amber-200",
  red: "bg-red-100 text-red-900 dark:bg-red-500/20 dark:text-red-200",
};

const PILL = "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap";

export function RatingBadge({ row }: { row: Pick<EvaluatedCombination, "rating" | "band" | "score"> }) {
  if (row.rating === "raw") {
    return <span className="text-xs text-muted-foreground">Raw numbers only</span>;
  }
  if (row.rating === "unrated" || !row.band) {
    return (
      <span className={cn(PILL, "bg-muted text-muted-foreground ring-1 ring-border")}>
        Unrated · Provisional
      </span>
    );
  }
  return (
    <span className={cn(PILL, BAND_CLASSES[row.band])}>
      {BAND_LABELS[row.band]}
      <span className="tabular-nums opacity-80">{row.score}</span>
    </span>
  );
}
