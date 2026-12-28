import type { EvaluatedCombination } from "@/lib/profitability/engine";
import { pct, zar } from "@/features/profitability/lib/format";

const ROW_H = 30;
const LABEL_W = 132;
const VALUE_W = 78;
const W = 420;
const PAD_Y = 6;

const BAND_FILL = {
  green: "#059669",
  amber: "#d97706",
  red: "#dc2626",
} as const;

function clip(text: string, max: number) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * Net contribution per Driver-Vehicle combination as horizontal bars (largest first, top 8).
 * Rated view: bar colour = band, value label = margin %. Raw / unrated: neutral bar, value = rand.
 * Unrated bars are hatched so "no rating" is visible without relying on colour.
 */
export function MarginChart({ rows, rated }: { rows: readonly EvaluatedCombination[]; rated: boolean }) {
  const top = [...rows].sort((a, b) => b.netContribution - a.netContribution).slice(0, 8);
  if (top.length === 0) return null;

  const max = Math.max(1, ...top.map((r) => Math.abs(r.netContribution)));
  const hasNegative = top.some((r) => r.netContribution < 0);
  const barArea = W - LABEL_W - VALUE_W;
  const zeroX = LABEL_W + (hasNegative ? barArea * 0.25 : 0);
  const scale = (barArea - (zeroX - LABEL_W)) / max;
  const negScale = hasNegative ? (zeroX - LABEL_W) / max : 0;
  const height = PAD_Y * 2 + top.length * ROW_H;

  const summary = top
    .map((r) => `${r.driverName} on ${r.vehicleRegistration ?? r.vehicleName}: ${zar(r.netContribution)}`)
    .join("; ");

  return (
    <svg
      viewBox={`0 0 ${W} ${height}`}
      role="img"
      aria-label={`Net contribution after driver pay by combination. ${summary}`}
      className="block h-auto w-full max-w-full text-foreground"
    >
      <defs>
        <pattern id="pf-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="6" height="6" fill="#5a6b82" fillOpacity="0.25" />
          <line x1="0" y1="0" x2="0" y2="6" stroke="#5a6b82" strokeWidth="2" strokeOpacity="0.7" />
        </pattern>
      </defs>
      <line x1={zeroX} x2={zeroX} y1={PAD_Y} y2={height - PAD_Y} stroke="currentColor" strokeOpacity="0.2" />
      {top.map((r, i) => {
        const y = PAD_Y + i * ROW_H;
        const len = Math.max(r.netContribution >= 0 ? r.netContribution * scale : -r.netContribution * negScale, 2);
        const x = r.netContribution >= 0 ? zeroX : zeroX - len;
        const fill =
          rated && r.rating === "rated" && r.band
            ? BAND_FILL[r.band]
            : r.rating === "unrated"
              ? "url(#pf-hatch)"
              : "#006dff";
        const value = rated && r.marginPct !== null ? `${pct(r.marginPct)}${r.provisional ? "*" : ""}` : zar(r.netContribution);
        return (
          <g key={r.key}>
            <text x={0} y={y + 12} fontSize="11" fontWeight="600" fill="currentColor">
              {clip(r.driverName, 20)}
            </text>
            <text x={0} y={y + 24} fontSize="10" fill="currentColor" fillOpacity="0.65">
              {clip(r.vehicleRegistration ?? r.vehicleName, 22)}
            </text>
            <rect x={x} y={y + 6} width={len} height={ROW_H - 14} rx="3" fill={fill} stroke={r.rating === "unrated" ? "#5a6b82" : "none"} strokeWidth="1" />
            <text x={W} y={y + 19} fontSize="11" textAnchor="end" fill="currentColor" className="tabular-nums">
              {value}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
