import { PLAN_COLORS, PLAN_LABELS } from "@/features/platform/lib/plans";

/** Plan distribution donut (SVG) with a text legend, so colour is never the only signal. */
export function PlanDistributionChart({ distribution }: { distribution: Record<string, number> }) {
  const entries = Object.entries(distribution)
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1]);
  const total = entries.reduce((s, [, n]) => s + n, 0);
  const R = 42;
  const C = 2 * Math.PI * R;
  let offset = 0;

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
      <svg
        viewBox="0 0 120 120"
        role="img"
        aria-label={`Plan distribution: ${entries.map(([k, n]) => `${PLAN_LABELS[k] ?? k} ${n}`).join(", ") || "no organisations"}`}
        className="size-36 shrink-0"
      >
        <circle cx="60" cy="60" r={R} fill="none" stroke="currentColor" strokeOpacity="0.1" strokeWidth="16" />
        {entries.map(([key, n]) => {
          const len = (n / total) * C;
          const el = (
            <circle
              key={key}
              cx="60"
              cy="60"
              r={R}
              fill="none"
              stroke={PLAN_COLORS[key] ?? "#5a6b82"}
              strokeWidth="16"
              strokeDasharray={`${Math.max(len - 1.5, 0.5)} ${C - len + 1.5}`}
              strokeDashoffset={-offset}
              transform="rotate(-90 60 60)"
            />
          );
          offset += len;
          return el;
        })}
        <text x="60" y="58" textAnchor="middle" fontSize="20" fontWeight="700" fill="currentColor">
          {total}
        </text>
        <text x="60" y="74" textAnchor="middle" fontSize="9" fill="currentColor" fillOpacity="0.65">
          organisations
        </text>
      </svg>
      <ul className="w-full min-w-0 space-y-1.5 text-sm sm:w-auto">
        {entries.length === 0 ? <li className="text-muted-foreground">No organisations yet.</li> : null}
        {entries.map(([key, n]) => (
          <li key={key} className="flex items-center gap-2">
            <span aria-hidden className="size-3 shrink-0 rounded-sm" style={{ background: PLAN_COLORS[key] ?? "#5a6b82" }} />
            <span className="min-w-0 flex-1 truncate">{PLAN_LABELS[key] ?? key}</span>
            <span className="tabular-nums font-medium">{n}</span>
            <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">{Math.round((n / total) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
