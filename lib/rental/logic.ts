/**
 * Pure rules for the Uber / Taxi Rental Fleet (client-safe, no I/O). The database (00127) is the
 * source of truth for money; this file mirrors the rules for previews, flags and the owner view.
 * All dates are ISO calendar days in SAST.
 */
import {
  accidentCost,
  addDays,
  costItemAmount,
  type CostItem,
  type DateRange,
  type IncidentRow,
} from "@/lib/profitability/engine";

// ---------------------------------------------------------------------------
// Fleet label
// ---------------------------------------------------------------------------

export const FLEET_FILTERS = ["all", "staff_travel", "rental_fleet"] as const;
export type FleetFilter = (typeof FLEET_FILTERS)[number];
export type FleetLabel = Exclude<FleetFilter, "all">;
export const FLEET_FILTER_LABELS: Record<FleetFilter, string> = {
  all: "All",
  staff_travel: "Staff & Travel",
  rental_fleet: "Rental Fleet",
};

export function isFleetFilter(v: unknown): v is FleetFilter {
  return typeof v === "string" && (FLEET_FILTERS as readonly string[]).includes(v);
}

/** Rows without a label (older data) are Staff & Travel. */
export function matchesFleet(label: string | null | undefined, filter: FleetFilter): boolean {
  if (filter === "all") return true;
  return (label ?? "staff_travel") === filter;
}

// ---------------------------------------------------------------------------
// Statuses
// ---------------------------------------------------------------------------

export const VEHICLE_STATUSES = ["available", "rented", "workshop", "impounded", "missing", "retired"] as const;
export type RentalVehicleStatus = (typeof VEHICLE_STATUSES)[number];
export const VEHICLE_STATUS_LABELS: Record<RentalVehicleStatus, string> = {
  available: "Available",
  rented: "Rented",
  workshop: "Workshop",
  impounded: "Impounded",
  missing: "Missing / awaiting recovery",
  retired: "Retired",
};

export const DRIVER_STATUSES = ["awaiting_approval", "approved", "deactivated", "suspended", "ended"] as const;
export type RentalDriverStatus = (typeof DRIVER_STATUSES)[number];
export const DRIVER_STATUS_LABELS: Record<RentalDriverStatus, string> = {
  awaiting_approval: "Awaiting approval",
  approved: "Approved",
  deactivated: "Deactivated",
  suspended: "Suspended",
  ended: "Ended",
};

export const END_TYPES = ["normal", "termination", "absconding", "theft"] as const;
export const END_TYPE_LABELS: Record<(typeof END_TYPES)[number], string> = {
  normal: "Normal end",
  termination: "Termination",
  absconding: "Absconding",
  theft: "Theft",
};

export const CHECKIN_ISSUES = [
  "tyres",
  "brakes",
  "windscreen",
  "lights",
  "warning_lights",
  "cleanliness",
  "missing_spare_tools",
  "new_damage",
] as const;
export type CheckinIssue = (typeof CHECKIN_ISSUES)[number];
export const CHECKIN_ISSUE_LABELS: Record<CheckinIssue, string> = {
  tyres: "Tyres",
  brakes: "Brakes",
  windscreen: "Windscreen",
  lights: "Lights",
  warning_lights: "Warning lights",
  cleanliness: "Cleanliness",
  missing_spare_tools: "Missing spare / tools",
  new_damage: "New damage",
};
/** Issues that alert the admins straight away. */
export const ALERT_ISSUES: readonly CheckinIssue[] = ["brakes", "warning_lights"];

export const ODOMETER_FLAG_LABELS: Record<string, string> = {
  lower_than_last: "Lower than the last accepted reading",
  unchanged: "Unchanged while rented",
  jump_over_limit: "Jump over the weekly limit",
};

// ---------------------------------------------------------------------------
// Dates (SAST calendar days; weeks run Monday to Sunday)
// ---------------------------------------------------------------------------

function dayNumber(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** Whole days from a to b (b later = positive). */
export function daysBetween(a: string, b: string): number {
  return dayNumber(b) - dayNumber(a);
}

/** Monday of the week containing the date. */
export function weekStart(iso: string): string {
  const dow = ((dayNumber(iso) + 3) % 7 + 7) % 7; // 0 = Monday (1970-01-01 was a Thursday)
  return addDays(iso, -dow);
}

export function isoDow(iso: string): number {
  return (((dayNumber(iso) + 4) % 7) + 7) % 7; // 0 = Sunday .. 6 = Saturday
}

// ---------------------------------------------------------------------------
// Payment order and ageing
// ---------------------------------------------------------------------------

export type OpenCharge = {
  id: string;
  type: "rent" | "fine" | "excess" | "repair" | "adjustment" | "deposit_topup";
  dueDate: string;
  weekStart?: string | null;
  remaining: number;
};

export type AllocationLine = { chargeId: string; type: OpenCharge["type"]; amount: number };

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * Payment order (same as rental_i_allocate in the database):
 *   1 oldest unpaid rent, including this week
 *   2 overdue fine / excess / repair / adjustment instalments, oldest first
 *   3 the same items due this week
 *   4 due deposit top-ups
 *   then credit.
 * Anything due after this week is not touched.
 */
export function allocatePayment(
  charges: readonly OpenCharge[],
  amount: number,
  today: string
): { lines: AllocationLine[]; credit: number } {
  const weekEnd = addDays(weekStart(today), 6);
  const group = (c: OpenCharge) => (c.type === "rent" ? 1 : c.type === "deposit_topup" ? 4 : c.dueDate < today ? 2 : 3);
  const eligible = charges
    .filter((c) => c.remaining > 0)
    .filter((c) => (c.type === "rent" ? (c.weekStart ?? c.dueDate) <= weekEnd : c.dueDate <= weekEnd))
    .sort((a, b) => group(a) - group(b) || (a.dueDate < b.dueDate ? -1 : a.dueDate > b.dueDate ? 1 : 0));
  let left = r2(Math.max(0, amount));
  const lines: AllocationLine[] = [];
  for (const c of eligible) {
    if (left <= 0) break;
    const take = r2(Math.min(left, c.remaining));
    lines.push({ chargeId: c.id, type: c.type, amount: take });
    left = r2(left - take);
  }
  return { lines, credit: left };
}

export type AgeingBucket = "current" | "weeks_1_2" | "weeks_3_plus";
export const AGEING_LABELS: Record<AgeingBucket, string> = {
  current: "Current",
  weeks_1_2: "1-2 weeks late",
  weeks_3_plus: "3+ weeks late",
};

/** Current = not yet late; 1-2 weeks = 1 to 20 days late; 3+ weeks = 21 days or more. */
export function ageingBucket(daysLate: number): AgeingBucket {
  if (daysLate <= 0) return "current";
  return daysLate <= 20 ? "weeks_1_2" : "weeks_3_plus";
}

/**
 * Arrears cap: the lower of (deposit held x deposit factor) and (weekly rent x rent factor);
 * with no deposit held only the rent factor applies. Defaults 1.0 and 1.5.
 */
export function arrearsCap(input: {
  depositHeld: number;
  weeklyRent: number;
  depositFactor?: number;
  rentFactor?: number;
}): number {
  const rentCap = input.weeklyRent * (input.rentFactor ?? 1.5);
  if (input.depositHeld > 0) return r2(Math.min(input.depositHeld * (input.depositFactor ?? 1), rentCap));
  return r2(rentCap);
}

export const isOverCap = (overdueArrears: number, cap: number | null) => cap !== null && overdueArrears > cap;

// ---------------------------------------------------------------------------
// Fines, renewals, check-ins
// ---------------------------------------------------------------------------

export type FineFlagLevel = "overdue" | "two_days" | "seven_days";
export const FINE_FLAG_LABELS: Record<FineFlagLevel, string> = {
  overdue: "Nomination overdue",
  two_days: "Nominate within 2 days",
  seven_days: "Nominate within 7 days",
};

/** Flags 7 and 2 days before the printed nomination deadline, and after it. Closed fines never flag. */
export function fineFlag(
  fine: { status: string; nominationDeadline: string | null },
  today: string
): { level: FineFlagLevel; daysLeft: number } | null {
  if (!fine.nominationDeadline) return null;
  if (["accepted", "transferred", "rejected"].includes(fine.status)) return null;
  const daysLeft = daysBetween(today, fine.nominationDeadline);
  if (daysLeft < 0) return { level: "overdue", daysLeft };
  if (daysLeft <= 2) return { level: "two_days", daysLeft };
  if (daysLeft <= 7) return { level: "seven_days", daysLeft };
  return null;
}

export type RenewalBand = "expired" | 7 | 30 | 60 | 90;

/** Permit / COF / disc renewal alerts at 90, 60, 30 and 7 days; expired is its own band. */
export function renewalBand(expiresOn: string | null, today: string): { band: RenewalBand; daysLeft: number } | null {
  if (!expiresOn) return null;
  const daysLeft = daysBetween(today, expiresOn);
  if (daysLeft < 0) return { band: "expired", daysLeft };
  if (daysLeft <= 7) return { band: 7, daysLeft };
  if (daysLeft <= 30) return { band: 30, daysLeft };
  if (daysLeft <= 60) return { band: 60, daysLeft };
  if (daysLeft <= 90) return { band: 90, daysLeft };
  return null;
}

export type CheckinSettings = {
  checkinDow: number; // 0 = Sunday
  checkinTime: string; // "18:00" SAST
  missedPauseAfter: number;
  weeklyKmLimit: number;
};
export const DEFAULT_CHECKIN_SETTINGS: CheckinSettings = {
  checkinDow: 0,
  checkinTime: "18:00",
  missedPauseAfter: 2,
  weeklyKmLimit: 3000,
};

/** Check-in due date for a week (Monday-start), as a SAST date. Sunday = week start + 6. */
export function checkinDueDate(weekStartIso: string, dow: number): string {
  return addDays(weekStartIso, (dow + 6) % 7);
}

/** SAST "now" as { date, time } from a Date. */
export function sastNow(now: Date): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Johannesburg",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, time: `${get("hour")}:${get("minute")}` };
}

export type MissedChecks = { missedWeeks: string[]; consecutive: number; prompt: boolean };

/**
 * Weeks whose check-in time has passed with no check-in. After `missedPauseAfter` in a row the
 * office is prompted to pause or recall the car. The system never immobilises anything.
 */
export function missedCheckins(input: {
  startDate: string;
  endDate?: string | null;
  checkedWeeks: ReadonlySet<string>;
  now: Date;
  settings?: Partial<CheckinSettings>;
}): MissedChecks {
  const s = { ...DEFAULT_CHECKIN_SETTINGS, ...input.settings };
  const now = sastNow(input.now);
  const last = input.endDate && input.endDate < now.date ? input.endDate : now.date;
  const missed: string[] = [];
  let w = weekStart(input.startDate);
  while (w <= last) {
    const due = checkinDueDate(w, s.checkinDow);
    const passed = due < now.date || (due === now.date && s.checkinTime <= now.time);
    // only weeks that ended before the rental did, and whose due time has passed
    if (passed && due >= input.startDate && !input.checkedWeeks.has(w)) missed.push(w);
    w = addDays(w, 7);
  }
  let consecutive = 0;
  const allWeeks: string[] = [];
  for (let x = weekStart(input.startDate); x <= last; x = addDays(x, 7)) {
    const due = checkinDueDate(x, s.checkinDow);
    if ((due < now.date || (due === now.date && s.checkinTime <= now.time)) && due >= input.startDate) allWeeks.push(x);
  }
  for (let i = allWeeks.length - 1; i >= 0; i--) {
    if (input.checkedWeeks.has(allWeeks[i])) break;
    consecutive++;
  }
  return { missedWeeks: missed, consecutive, prompt: consecutive >= s.missedPauseAfter };
}

/** Same rules as rental_public_checkin_submit: flags, never a silent replacement of valid mileage. */
export function odometerFlags(input: {
  lastAccepted: number | null;
  reading: number;
  weeklyKmLimit?: number;
}): string[] {
  if (input.lastAccepted === null) return [];
  const flags: string[] = [];
  if (input.reading < input.lastAccepted) flags.push("lower_than_last");
  if (input.reading === input.lastAccepted) flags.push("unchanged");
  if (input.reading - input.lastAccepted > (input.weeklyKmLimit ?? 3000)) flags.push("jump_over_limit");
  return flags;
}

// ---------------------------------------------------------------------------
// WhatsApp share
// ---------------------------------------------------------------------------

/** South African numbers to international digits for wa.me (no plus, no spaces). Null if unusable. */
export function whatsappNumber(phone: string | null | undefined): string | null {
  if (!phone) return null;
  let digits = phone.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  else if (digits.startsWith("00")) digits = digits.slice(2);
  else if (digits.startsWith("0")) digits = `27${digits.slice(1)}`;
  return /^\d{9,15}$/.test(digits) ? digits : null;
}

export function checkinMessage(firstName: string, link: string): string {
  return `Hi ${firstName}, your weekly car check-in is ready. It takes about a minute: dash photo, a selfie next to the car and a quick tick-list. ${link}`;
}

/** "Share on WhatsApp": wa.me/<phone>?text=<message + private link>. Without a phone the picker opens. */
export function whatsappShareUrl(phone: string | null | undefined, message: string): string {
  const n = whatsappNumber(phone);
  return `https://wa.me/${n ?? ""}?text=${encodeURIComponent(message)}`;
}

// ---------------------------------------------------------------------------
// Rental profitability (per car)
// ---------------------------------------------------------------------------

export type RentalVehicleRaw = {
  vehicleId: string;
  vehicleName: string;
  registration: string | null;
  rentCharged: number;
  rentCollected: number;
  overdueArrears: number;
  maintenanceCost: number;
  maintenanceRecords: number;
  impoundDays: number;
  workshopDays: number;
  /** Days since the car went missing, within the range. */
  missingDays?: number;
  /** Closed-rental debt left by an ended rental on this car (outside active arrears). */
  closedDebt?: number;
};

export type RentalSignals = {
  /** Rental vehicle status (available, rented, workshop, impounded, missing, retired). */
  status?: string | null;
  latestOdometer: number | null;
  weeklyKm: number | null;
  openAlerts: number;
};

export type RentalVehicleEvaluated = RentalVehicleRaw &
  RentalSignals & {
    /** Owner fuel is R0: the rental driver pays their own petrol. */
    ownerFuel: 0;
    vehicleCosts: number;
    totalCosts: number;
    netCash: number;
    /** maintenance / collected rent, null when no rent was collected. */
    upkeepPct: number | null;
    downtimeDays: number;
    closedDebt: number;
    verdict: "worth_running" | "watch" | "not_worth_it";
    reasons: string[];
  };

export const VERDICT_LABELS: Record<RentalVehicleEvaluated["verdict"], string> = {
  worth_running: "Worth running",
  watch: "Watch",
  not_worth_it: "Not paying its way",
};

/** Upkeep above this share of the rent collected is worth a look. */
export const UPKEEP_WATCH_PCT = 30;

export function evaluateRentalVehicles(input: {
  vehicles: readonly RentalVehicleRaw[];
  items: readonly CostItem[];
  incidents: readonly IncidentRow[];
  signals: ReadonlyMap<string, RentalSignals>;
  range: DateRange;
}): { rows: RentalVehicleEvaluated[]; totals: { collected: number; costs: number; netCash: number; arrears: number } } {
  const rows = input.vehicles.map((v): RentalVehicleEvaluated => {
    const items = input.items.filter((i) => i.vehicleId === v.vehicleId);
    const itemCost = items.reduce((s, i) => s + costItemAmount(i, input.range), 0);
    const accidents = input.incidents
      .filter((i) => i.vehicleId === v.vehicleId)
      .reduce((s, i) => s + accidentCost(i, input.range), 0);
    const vehicleCosts = r2(itemCost + accidents);
    const totalCosts = r2(v.maintenanceCost + vehicleCosts);
    const netCash = r2(v.rentCollected - totalCosts);
    const upkeepPct = v.rentCollected > 0 ? r2((v.maintenanceCost / v.rentCollected) * 100) : null;
    const sig = input.signals.get(v.vehicleId) ?? { latestOdometer: null, weeklyKm: null, openAlerts: 0 };
    const reasons: string[] = [];
    if (netCash < 0) reasons.push("Costs are higher than the rent collected");
    if (upkeepPct !== null && upkeepPct > UPKEEP_WATCH_PCT) reasons.push(`Upkeep is ${upkeepPct.toFixed(0)}% of the rent`);
    if (v.overdueArrears > 0) reasons.push("Rent is overdue");
    if (sig.openAlerts > 0) reasons.push("Open alerts");
    if ((v.closedDebt ?? 0) > 0) reasons.push("Closed-rental debt outstanding");
    if (v.impoundDays + v.workshopDays + (v.missingDays ?? 0) > 0) reasons.push("Days off the road");
    const verdict: RentalVehicleEvaluated["verdict"] =
      netCash < 0 ? "not_worth_it" : reasons.length > 0 ? "watch" : "worth_running";
    return {
      ...v,
      ...sig,
      // A missing car is not being driven: no weekly km.
      weeklyKm: sig.status === "missing" ? null : sig.weeklyKm,
      ownerFuel: 0,
      vehicleCosts,
      totalCosts,
      netCash,
      upkeepPct,
      downtimeDays: v.impoundDays + v.workshopDays + (v.missingDays ?? 0),
      closedDebt: v.closedDebt ?? 0,
      verdict,
      reasons,
    };
  });
  return {
    rows,
    totals: {
      collected: r2(rows.reduce((s, r) => s + r.rentCollected, 0)),
      costs: r2(rows.reduce((s, r) => s + r.totalCosts, 0)),
      netCash: r2(rows.reduce((s, r) => s + r.netCash, 0)),
      arrears: r2(rows.reduce((s, r) => s + r.overdueArrears, 0)),
    },
  };
}

// ---------------------------------------------------------------------------
// Standing badges and check-in toggle rules
// ---------------------------------------------------------------------------

export type BadgeTone = "ok" | "warn" | "bad" | "muted";
export type Badge = { label: string; tone: BadgeTone };

/** Driver list badge. An ended / absconded / written-off driver is never "Paid up". */
export function driverStanding(input: {
  endType: string | null;
  agreementStatus: string | null;
  driverStatus: string | null;
  closedDebtOpen: number;
  closedDebtWrittenOff: number;
  overCap: boolean;
  overdue: number;
  /** True when the driver holds an active agreement (a car). */
  hasActiveAgreement?: boolean;
}): Badge {
  if (input.endType === "absconding") return { label: "Absconded", tone: "bad" };
  if (input.closedDebtWrittenOff > 0) return { label: "Written off", tone: "bad" };
  if (input.endType === "theft") return { label: "Theft", tone: "bad" };
  if (input.endType === "termination") return { label: "Terminated", tone: "bad" };
  if (input.closedDebtOpen > 0) return { label: "Closed debt", tone: "bad" };
  if (input.agreementStatus === "ended" || input.driverStatus === "ended") return { label: "Ended", tone: "muted" };
  if (input.overCap) return { label: "Over cap", tone: "bad" };
  if (input.overdue > 0) return { label: "Overdue", tone: "warn" };
  if (input.hasActiveAgreement === false) return { label: "No car", tone: "muted" };
  return { label: "Paid up", tone: "ok" };
}

/** Vehicle badge on the Rental fleet tab: a car that is off the road is never "Worth running". */
export function vehicleBadge(status: string | null | undefined, verdict: "worth_running" | "watch" | "not_worth_it"): Badge {
  if (status === "missing") return { label: "Missing", tone: "bad" };
  if (status === "impounded") return { label: "Impounded", tone: "bad" };
  if (status === "workshop") return { label: "Off road", tone: "warn" };
  if (status === "retired") return { label: "Retired", tone: "muted" };
  return {
    label: VERDICT_LABELS[verdict],
    tone: verdict === "worth_running" ? "ok" : verdict === "watch" ? "warn" : "bad",
  };
}

/** Three-to-five word reason shown beside the badge. */
export function vehicleShortReason(r: {
  status?: string | null; openAlerts: number; overdueArrears: number; netCash: number; upkeepPct: number | null; downtimeDays: number; verdict: string;
}): string {
  if (r.status === "missing") return "Vehicle unrecovered";
  if (r.status === "impounded") return "Held at impound";
  if (r.status === "workshop") return "In the workshop";
  if (r.status === "retired") return "No longer in service";
  if (r.openAlerts > 0) return `${r.openAlerts} open alert${r.openAlerts === 1 ? "" : "s"}`;
  if (r.netCash < 0) return "Costs exceed rent";
  if (r.overdueArrears > 0) return "Rent overdue";
  if (r.upkeepPct !== null && r.upkeepPct > UPKEEP_WATCH_PCT) return "Upkeep is high";
  if (r.downtimeDays > 0) return "Days off the road";
  return "On time";
}

/** "All OK" and the defect boxes are mutually exclusive. */
export function setAllOk(): CheckinIssue[] {
  return [];
}
export function toggleIssue(current: readonly CheckinIssue[], issue: CheckinIssue, on: boolean): CheckinIssue[] {
  const rest = current.filter((i) => i !== issue);
  return on ? [...rest, issue] : rest;
}
export const isAllOk = (issues: readonly CheckinIssue[]) => issues.length === 0;

/** Fines already transferred, accepted or rejected can no longer be charged to the driver. */
export function canChargeFine(fine: { status: string; charged_at?: string | null }): boolean {
  return !fine.charged_at && !["transferred", "accepted", "rejected"].includes(fine.status);
}

/** Deadline line derived from the same status and date the badges use, so they cannot disagree. */
export function fineDeadlineText(fine: { status: string; nominationDeadline: string | null }, today: string, fmt: (iso: string) => string): string {
  if (!fine.nominationDeadline) return "No nomination deadline recorded";
  const date = fmt(fine.nominationDeadline);
  if (["accepted", "transferred", "rejected"].includes(fine.status)) return `Nomination deadline ${date} · resolved (${fine.status})`;
  const d = daysBetween(today, fine.nominationDeadline);
  if (d < 0) return `Nomination deadline ${date} · ${-d} day${d === -1 ? "" : "s"} overdue`;
  if (d === 0) return `Nomination deadline ${date} · due today`;
  return `Nomination deadline ${date} · in ${d} day${d === 1 ? "" : "s"}`;
}
