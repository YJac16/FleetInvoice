/**
 * Profitability engine. Pure and client-safe: no I/O, no server imports.
 *
 * Driver-Vehicle view:
 *   net contribution = revenue - fuel - maintenance - driver pay - at-fault accidents
 *   net contribution margin % = net / revenue
 * Vehicle view (does the vehicle earn anything after ALL its costs?):
 *   profit = revenue - fuel - maintenance - driver pay - finance - insurance - accidents - custom
 *
 * Maintenance is the approved workshop bills in the period. No bill is R0 maintenance (a
 * known zero), not missing data, so it no longer blocks a rating.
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
  /** Approved workshop bills in the period; null is read as 0 (no bill = no cost). */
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
  /** Accidents where this driver was at fault (yes). Not-at-fault / unknown never land here. */
  accidentCost: number;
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
  accidentCost: number;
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
// Vehicle costs: finance, insurance, accidents, custom
// ---------------------------------------------------------------------------

export const FAULT_VALUES = ["yes", "no", "unknown"] as const;
export type FaultValue = (typeof FAULT_VALUES)[number];
export const FAULT_LABELS: Record<FaultValue, string> = {
  yes: "Driver at fault",
  no: "Not at fault",
  unknown: "Unknown",
};

export const COST_KINDS = ["finance", "insurance", "custom"] as const;
export type CostKind = (typeof COST_KINDS)[number];
export type CostFrequency = "monthly" | "once_off";

/** Optional per-vehicle cost. Monthly items run between start and end (end null = ongoing). */
export type CostItem = {
  id: string;
  vehicleId: string;
  kind: CostKind;
  name: string;
  frequency: CostFrequency;
  amount: number;
  /** Monthly: first day it applies (null only for insurance = always). Once-off: the cost date. */
  startDate: string | null;
  endDate: string | null;
};

/** One accident as returned by the profitability_incidents RPC. */
export type IncidentRow = {
  incidentId: string;
  referenceCode: string;
  vehicleId: string;
  driverId: string | null;
  driverName: string | null;
  occurredOn: string;
  excessAmount: number;
  excessPaid: boolean;
  /** excess_paid_at, else the day it happened. */
  costDate: string;
  driverAtFault: FaultValue;
  /** The linked workshop bill is approved and in this period: it is already maintenance. */
  linkedBillCounted: boolean;
};

/**
 * Out-of-pocket accident cost inside the range: the excess, only once it is paid. A linked
 * workshop bill that is already counted as maintenance in the same period is never added
 * again (the excess is part of that bill), so such an accident costs 0 here.
 */
export function accidentCost(incident: IncidentRow, range: DateRange): number {
  if (!incident.excessPaid || incident.linkedBillCounted) return 0;
  if (incident.costDate < range.from || incident.costDate > range.to) return 0;
  return round2(Math.max(0, num(incident.excessAmount)));
}

/**
 * Cost of one item inside the range. Monthly items count only between their start and end
 * dates (a paid-off finance item stops counting) and are prorated with flatPeriodFactor
 * (whole calendar months count as whole months, anything else by days / 30.4375).
 * Once-off items count in full when their date falls inside the range.
 */
export function costItemAmount(item: CostItem, range: DateRange): number {
  const amount = Math.max(0, num(item.amount));
  if (item.frequency === "once_off") {
    return item.startDate && item.startDate >= range.from && item.startDate <= range.to ? round2(amount) : 0;
  }
  const from = item.startDate && item.startDate > range.from ? item.startDate : range.from;
  const to = item.endDate && item.endDate < range.to ? item.endDate : range.to;
  if (to < from) return 0;
  return round2(amount * flatPeriodFactor(from, to));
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
  /** Accident rows; only at-fault (yes) ones of the same driver count against a combination. */
  incidents?: readonly IncidentRow[];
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
    // No workshop bill in the period is a known R0, never "missing".
    const maintenanceMissing = false;
    const provisional = fuelMissing || fuelPartial;

    const fuel = fuelMissing ? null : round2(num(r.fuelCost));
    const maintenance = round2(num(r.maintenanceCost));
    const revenue = round2(num(r.revenue));
    const accident = round2(
      (input.incidents ?? [])
        .filter((i) => i.vehicleId === r.vehicleId && i.driverId === r.driverId && i.driverAtFault === "yes")
        .reduce((sum, i) => sum + accidentCost(i, range), 0)
    );
    const net = round2(revenue - num(fuel) - maintenance - driverPay - accident);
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
      accidentCost: accident,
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
      accidentCost: sum((r) => r.accidentCost),
      netContribution: net,
      marginPct: view === "rated" ? marginPct(net, revenue) : null,
      combinations: rows.length,
      rated: rows.filter((r) => r.rating === "rated").length,
      unrated: rows.filter((r) => r.rating === "unrated").length,
      provisional: rows.some((r) => r.provisional),
    },
  };
}

// ---------------------------------------------------------------------------
// Vehicle view
// ---------------------------------------------------------------------------

/** One vehicle as returned by profitability_vehicle_rows (every active vehicle, trips or not). */
export type RawVehicle = {
  vehicleId: string;
  vehicleName: string;
  vehicleRegistration: string | null;
  trips: number;
  revenue: number;
  /** ALL fuel for the vehicle, driverless fill-ups included. */
  fuelCost: number | null;
  fuelRecords: number;
  fuelUnpriced: number;
  maintenanceCost: number | null;
  maintenanceRecords: number;
};

export type EvaluatedVehicle = {
  vehicleId: string;
  vehicleName: string;
  vehicleRegistration: string | null;
  trips: number;
  revenue: number;
  /** null = trips but no usable fuel data (a dash, never R0). */
  fuelCost: number | null;
  maintenanceCost: number;
  driverPay: number;
  financeCost: number;
  insuranceCost: number;
  accidentCost: number;
  customCost: number;
  customLines: { name: string; amount: number }[];
  totalCosts: number;
  /** revenue - all known costs. Provisional when `provisional` is true. */
  profit: number;
  marginPct: number | null;
  score: number | null;
  band: Band | null;
  rating: RatingState;
  provisional: boolean;
  fuelMissing: boolean;
  fuelPartial: boolean;
  hasFinance: boolean;
  hasInsurance: boolean;
};

export type VehicleSummary = {
  revenue: number;
  fuelCost: number;
  maintenanceCost: number;
  driverPay: number;
  financeCost: number;
  insuranceCost: number;
  accidentCost: number;
  customCost: number;
  totalCosts: number;
  profit: number;
  marginPct: number | null;
  vehicles: number;
  provisional: boolean;
};

export type VehicleEvaluation = {
  range: DateRange;
  view: "raw" | "rated";
  rows: EvaluatedVehicle[];
  summary: VehicleSummary;
};

/** Driver pay per vehicle, summed from the Driver-Vehicle rows (same numbers in both views). */
export function driverPayByVehicle(rows: readonly EvaluatedCombination[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) out.set(r.vehicleId, round2((out.get(r.vehicleId) ?? 0) + r.driverPay));
  return out;
}

export function evaluateVehicles(input: {
  vehicles: readonly RawVehicle[];
  items: readonly CostItem[];
  incidents: readonly IncidentRow[];
  driverPay: ReadonlyMap<string, number>;
  range: DateRange;
}): VehicleEvaluation {
  const { range } = input;
  const view: "raw" | "rated" = rangeDays(range.from, range.to) >= RATING_MIN_DAYS ? "rated" : "raw";

  const rows: EvaluatedVehicle[] = input.vehicles.map((v) => {
    const items = input.items.filter((i) => i.vehicleId === v.vehicleId);
    const sumKind = (kind: CostKind) =>
      round2(items.filter((i) => i.kind === kind).reduce((s, i) => s + costItemAmount(i, range), 0));
    const customLines = items
      .filter((i) => i.kind === "custom")
      .map((i) => ({ name: i.name, amount: costItemAmount(i, range) }))
      .filter((l) => l.amount > 0);
    const financeCost = sumKind("finance");
    const insuranceCost = sumKind("insurance");
    const customCost = round2(customLines.reduce((s, l) => s + l.amount, 0));
    // Every accident counts against the vehicle, whoever was at fault.
    const accident = round2(
      input.incidents.filter((i) => i.vehicleId === v.vehicleId).reduce((s, i) => s + accidentCost(i, range), 0)
    );

    // A vehicle that drove but has no (priced) fuel is provisional; an idle one simply cost no fuel.
    const fuelMissing = v.trips > 0 && (v.fuelRecords === 0 || v.fuelCost === null);
    const fuelPartial = !fuelMissing && v.fuelUnpriced > 0;
    const provisional = fuelMissing || fuelPartial;
    const fuel = fuelMissing ? null : round2(num(v.fuelCost));
    const maintenance = round2(num(v.maintenanceCost));
    const driverPay = round2(input.driverPay.get(v.vehicleId) ?? 0);
    const revenue = round2(num(v.revenue));

    const totalCosts = round2(
      num(fuel) + maintenance + driverPay + financeCost + insuranceCost + accident + customCost
    );
    const profit = round2(revenue - totalCosts);
    const margin = marginPct(profit, revenue);
    const rated = view === "rated" && !provisional && margin !== null;
    const score = rated && margin !== null ? marginScore(margin) : null;

    return {
      vehicleId: v.vehicleId,
      vehicleName: v.vehicleName,
      vehicleRegistration: v.vehicleRegistration,
      trips: v.trips,
      revenue,
      fuelCost: fuel,
      maintenanceCost: maintenance,
      driverPay,
      financeCost,
      insuranceCost,
      accidentCost: accident,
      customCost,
      customLines,
      totalCosts,
      profit,
      marginPct: view === "rated" ? margin : null,
      score,
      band: score === null ? null : bandForScore(score),
      rating: view === "raw" ? "raw" : rated ? "rated" : "unrated",
      provisional,
      fuelMissing,
      fuelPartial,
      hasFinance: items.some((i) => i.kind === "finance"),
      hasInsurance: items.some((i) => i.kind === "insurance"),
    };
  });

  const sum = (pick: (r: EvaluatedVehicle) => number | null) => round2(rows.reduce((s, r) => s + num(pick(r)), 0));
  const revenue = sum((r) => r.revenue);
  const profit = sum((r) => r.profit);
  return {
    range,
    view,
    rows,
    summary: {
      revenue,
      fuelCost: sum((r) => r.fuelCost),
      maintenanceCost: sum((r) => r.maintenanceCost),
      driverPay: sum((r) => r.driverPay),
      financeCost: sum((r) => r.financeCost),
      insuranceCost: sum((r) => r.insuranceCost),
      accidentCost: sum((r) => r.accidentCost),
      customCost: sum((r) => r.customCost),
      totalCosts: sum((r) => r.totalCosts),
      profit,
      marginPct: view === "rated" ? marginPct(profit, revenue) : null,
      vehicles: rows.length,
      provisional: rows.some((r) => r.provisional),
    },
  };
}

/** First and last day of the calendar month containing `today` (ISO date). */
export function calendarMonthRange(today: string): DateRange {
  const from = `${today.slice(0, 8)}01`;
  const next = parseIso(from);
  if (!next) throw new Error(`Invalid date: ${today}`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  return { from, to: addDays(next.toISOString().slice(0, 10), -1) };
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
