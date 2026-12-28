/**
 * Driver-Vehicle profitability engine. Pure and client-safe: no I/O, no server imports.
 *
 *   net contribution = revenue - fuel - maintenance - driver pay
 *   net contribution margin % = net / revenue
 *
 * The rating scores ONLY the net contribution margin (0-100 -> Green / Amber / Red,
 * no stars). Fuel and maintenance are already inside the net figure, so they are never
 * scored a second time: the fuel ratio % and maintenance ratio % are diagnostics shown
 * beside the band and do not move the score.
 *
 * Missing data is never 0. A row with no (or unpriced) fuel, or no maintenance data, is
 * "Provisional": its numbers use only what is known and it gets NO band ("Unrated").
 *
 * Ranges shorter than RATING_MIN_DAYS (Daily / Weekly) show raw numbers only: no margin,
 * no ratios, no band. Monthly / 28+ day ranges show ratings.
 */

export const PAY_MODES = ["none", "per_trip", "percent_revenue", "flat_period"] as const;
export type PayMode = (typeof PAY_MODES)[number];

export const PAY_MODE_LABELS: Record<PayMode, string> = {
  none: "No driver pay",
  per_trip: "Per trip (fixed R)",
  percent_revenue: "% of trip revenue",
  flat_period: "Flat per month",
};

export type PayConfig = {
  mode: PayMode;
  perTripAmount?: number | null;
  percentRevenue?: number | null;
  flatPeriodAmount?: number | null;
};

export const NO_PAY: PayConfig = { mode: "none" };

export const RATING_MIN_DAYS = 28;

/** Score 0-100 = margin% * 2, capped (50%+ margin scores 100). */
export const SCORE_PER_MARGIN_POINT = 2;
/** Band cut-offs on the 0-100 score: Green >= 60 (30% margin), Amber >= 20 (10%), else Red. */
export const GREEN_MIN_SCORE = 60;
export const AMBER_MIN_SCORE = 20;

export type Band = "green" | "amber" | "red";
export const BAND_LABELS: Record<Band, string> = {
  green: "Green",
  amber: "Amber",
  red: "Red",
};

/** One Driver-Vehicle combination as returned by the profitability_rows RPC. */
export type RawCombination = {
  driverId: string;
  driverName: string;
  vehicleId: string;
  vehicleName: string;
  vehicleRegistration: string | null;
  trips: number;
  revenue: number;
  fuelCost: number | null;
  fuelRecords: number;
  fuelUnpriced: number;
  maintenanceCost: number | null;
  maintenanceRecords: number;
};

export type RatingState = "rated" | "unrated" | "raw";

export type EvaluatedCombination = {
  key: string;
  driverId: string;
  driverName: string;
  vehicleId: string;
  vehicleName: string;
  vehicleRegistration: string | null;
  trips: number;
  revenue: number;
  /** null = no usable fuel data (shown as a dash, never 0). */
  fuelCost: number | null;
  maintenanceCost: number | null;
  driverPay: number;
  payMode: PayMode;
  /** Contribution using only the known costs. Provisional when `provisional` is true. */
  netContribution: number;
  /** Hidden (null) in raw view; provisional when `provisional` is true. */
  marginPct: number | null;
  fuelRatioPct: number | null;
  maintenanceRatioPct: number | null;
  score: number | null;
  band: Band | null;
  rating: RatingState;
  provisional: boolean;
  fuelMissing: boolean;
  fuelPartial: boolean;
  maintenanceMissing: boolean;
};

export type ProfitabilitySummary = {
  revenue: number;
  fuelCost: number;
  maintenanceCost: number;
  driverPay: number;
  netContribution: number;
  marginPct: number | null;
  combinations: number;
  rated: number;
  unrated: number;
  /** True when any included combination is missing fuel or maintenance data. */
  provisional: boolean;
};

export type DateRange = { from: string; to: string };

export type EvaluationResult = {
  range: DateRange;
  days: number;
  view: "raw" | "rated";
  rows: EvaluatedCombination[];
  summary: ProfitabilitySummary;
};

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const num = (n: number | null | undefined) => (typeof n === "number" && Number.isFinite(n) ? n : 0);

// ---------------------------------------------------------------------------
// Dates (ISO YYYY-MM-DD, treated as calendar days: no time zone maths)
// ---------------------------------------------------------------------------

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseIso(iso: string): Date | null {
  const m = ISO.exec(iso);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === iso ? d : null;
}

export function isIsoDate(iso: string): boolean {
  return parseIso(iso) !== null;
}

export function addDays(iso: string, days: number): string {
  const d = parseIso(iso);
  if (!d) throw new Error(`Invalid date: ${iso}`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Inclusive number of calendar days; 0 for an invalid or reversed range. */
export function rangeDays(from: string, to: string): number {
  const a = parseIso(from);
  const b = parseIso(to);
  if (!a || !b || b < a) return 0;
  return Math.round((b.getTime() - a.getTime()) / 86_400_000) + 1;
}

/** True when the range is long enough to show ratings and bands. */
export function isRatingRange(from: string, to: string): boolean {
  return rangeDays(from, to) >= RATING_MIN_DAYS;
}

export const RANGE_PRESETS = ["daily", "weekly", "monthly", "custom"] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];

export function isRangePreset(v: unknown): v is RangePreset {
  return typeof v === "string" && (RANGE_PRESETS as readonly string[]).includes(v);
}

/**
 * Daily = today, Weekly = last 7 days, Monthly = last 30 days (always rating-eligible),
 * all ending today. Custom uses the given dates and falls back to Monthly when invalid.
 */
export function resolveRange(
  preset: RangePreset,
  today: string,
  custom?: { from?: string | null; to?: string | null }
): DateRange {
  switch (preset) {
    case "daily":
      return { from: today, to: today };
    case "weekly":
      return { from: addDays(today, -6), to: today };
    case "custom": {
      const from = custom?.from ?? "";
      const to = custom?.to ?? "";
      const days = rangeDays(from, to);
      if (days >= 1 && days <= 366) return { from, to };
      return { from: addDays(today, -29), to: today };
    }
    case "monthly":
    default:
      return { from: addDays(today, -29), to: today };
  }
}

const DAYS_PER_MONTH = 30.4375;

/**
 * How many "months" of a flat monthly amount a range earns. A range that is exactly whole
 * calendar months counts them; any other range is prorated by days / 30.4375.
 */
export function flatPeriodFactor(from: string, to: string): number {
  const a = parseIso(from);
  const b = parseIso(to);
  if (!a || !b || b < a) return 0;
  const startsOnFirst = a.getUTCDate() === 1;
  const endsOnLast = addDays(to, 1).endsWith("-01");
  if (startsOnFirst && endsOnLast) {
    return (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth()) + 1;
  }
  return Math.round((rangeDays(from, to) / DAYS_PER_MONTH) * 10_000) / 10_000;
}

// ---------------------------------------------------------------------------
// Driver pay
// ---------------------------------------------------------------------------

/** Pay for a per-trip or percent-of-revenue combination. Flat pay is allocated per driver. */
export function computeVariablePay(
  config: PayConfig,
  input: { trips: number; revenue: number }
): number {
  switch (config.mode) {
    case "per_trip":
      return round2(Math.max(0, num(config.perTripAmount)) * Math.max(0, input.trips));
    case "percent_revenue":
      return round2((Math.min(100, Math.max(0, num(config.percentRevenue))) / 100) * Math.max(0, input.revenue));
    default:
      return 0;
  }
}

export function computeFlatPay(config: PayConfig, factor: number): number {
  if (config.mode !== "flat_period") return 0;
  return round2(Math.max(0, num(config.flatPeriodAmount)) * Math.max(0, factor));
}

/** Driver override, else the organisation default, else no pay. */
export function resolvePayConfig(
  driverId: string,
  overrides: ReadonlyMap<string, PayConfig> | Readonly<Record<string, PayConfig>>,
  orgDefault: PayConfig | null | undefined
): PayConfig {
  const found = overrides instanceof Map ? overrides.get(driverId) : (overrides as Record<string, PayConfig>)[driverId];
  return found ?? orgDefault ?? NO_PAY;
}

// ---------------------------------------------------------------------------
// Scoring (net contribution margin only)
// ---------------------------------------------------------------------------

export function marginPct(netContribution: number, revenue: number): number | null {
  if (!(revenue > 0)) return null;
  return round2((netContribution / revenue) * 100);
}

/** 0-100 from the margin alone. Negative margins score 0. */
export function marginScore(margin: number): number {
  return Math.min(100, Math.max(0, Math.round(margin * SCORE_PER_MARGIN_POINT)));
}

export function bandForScore(score: number): Band {
  if (score >= GREEN_MIN_SCORE) return "green";
  if (score >= AMBER_MIN_SCORE) return "amber";
  return "red";
}

// ---------------------------------------------------------------------------
// Evaluation
// ---------------------------------------------------------------------------

export type EvaluateInput = {
  rows: readonly RawCombination[];
  range: DateRange;
  /** Per-driver pay overrides keyed by driver id. */
  payOverrides: ReadonlyMap<string, PayConfig> | Readonly<Record<string, PayConfig>>;
  orgDefault: PayConfig | null;
};

export function evaluateProfitability(input: EvaluateInput): EvaluationResult {
  const { range } = input;
  const days = rangeDays(range.from, range.to);
  const view: "raw" | "rated" = days >= RATING_MIN_DAYS ? "rated" : "raw";
  const factor = flatPeriodFactor(range.from, range.to);

  // Flat pay belongs to the driver, not to each vehicle they drove: split it by trip share.
  const byDriver = new Map<string, RawCombination[]>();
  for (const r of input.rows) {
    const list = byDriver.get(r.driverId) ?? [];
    list.push(r);
    byDriver.set(r.driverId, list);
  }

  const rows: EvaluatedCombination[] = input.rows.map((r) => {
    const config = resolvePayConfig(r.driverId, input.payOverrides, input.orgDefault);
    const siblings = byDriver.get(r.driverId) ?? [r];
    const tripsTotal = siblings.reduce((s, x) => s + x.trips, 0);
    const share = tripsTotal > 0 ? r.trips / tripsTotal : 1 / siblings.length;
    const driverPay = round2(
      computeVariablePay(config, { trips: r.trips, revenue: r.revenue }) +
        computeFlatPay(config, factor) * share
    );

    const fuelMissing = r.fuelRecords === 0 || r.fuelCost === null;
    const fuelPartial = !fuelMissing && r.fuelUnpriced > 0;
    const maintenanceMissing = r.maintenanceRecords === 0 || r.maintenanceCost === null;
    const provisional = fuelMissing || fuelPartial || maintenanceMissing;

    const fuel = fuelMissing ? null : round2(num(r.fuelCost));
    const maintenance = maintenanceMissing ? null : round2(num(r.maintenanceCost));
    const revenue = round2(num(r.revenue));
    const net = round2(revenue - num(fuel) - num(maintenance) - driverPay);
    const margin = marginPct(net, revenue);

    const rated = view === "rated" && !provisional && margin !== null;
    const score = rated && margin !== null ? marginScore(margin) : null;

    return {
      key: `${r.driverId}:${r.vehicleId}`,
      driverId: r.driverId,
      driverName: r.driverName,
      vehicleId: r.vehicleId,
      vehicleName: r.vehicleName,
      vehicleRegistration: r.vehicleRegistration,
      trips: r.trips,
      revenue,
      fuelCost: fuel,
      maintenanceCost: maintenance,
      driverPay,
      payMode: config.mode,
      netContribution: net,
      marginPct: view === "rated" ? margin : null,
      fuelRatioPct: view === "rated" && fuel !== null && revenue > 0 ? round2((fuel / revenue) * 100) : null,
      maintenanceRatioPct:
        view === "rated" && maintenance !== null && revenue > 0 ? round2((maintenance / revenue) * 100) : null,
      score,
      band: score === null ? null : bandForScore(score),
      rating: view === "raw" ? "raw" : rated ? "rated" : "unrated",
      provisional,
      fuelMissing,
      fuelPartial,
      maintenanceMissing,
    };
  });

  const sum = (pick: (r: EvaluatedCombination) => number | null) =>
    round2(rows.reduce((s, r) => s + num(pick(r)), 0));
  const revenue = sum((r) => r.revenue);
  const net = sum((r) => r.netContribution);

  return {
    range,
    days,
    view,
    rows,
    summary: {
      revenue,
      fuelCost: sum((r) => r.fuelCost),
      maintenanceCost: sum((r) => r.maintenanceCost),
      driverPay: sum((r) => r.driverPay),
      netContribution: net,
      marginPct: view === "rated" ? marginPct(net, revenue) : null,
      combinations: rows.length,
      rated: rows.filter((r) => r.rating === "rated").length,
      unrated: rows.filter((r) => r.rating === "unrated").length,
      provisional: rows.some((r) => r.provisional),
    },
  };
}

/** Today's calendar date in South Africa (SAST, UTC+2, no DST). */
export function todayInSast(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Johannesburg",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}
