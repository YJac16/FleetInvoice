/**
 * Pure twin of the 00120 Postgres deadline logic (all dates SAST,
 * Africa/Johannesburg, UTC+2 with no DST). NRTA s61(1)(f): an accident must be
 * reported to the police as soon as possible and within 24 hours; damage-only
 * accidents may be reported by the end of the next working day.
 */

const SAST_OFFSET_MS = 2 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const DUE_SOON_HOURS = 6;

/** Anonymous Gregorian algorithm, same integer maths as sa_easter_sunday(). Returns YYYY-MM-DD. */
export function saEasterSunday(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return ymd(year, month, day);
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}
function ymd(y: number, m: number, d: number): string {
  return `${y}-${pad(m)}-${pad(d)}`;
}
function utcDate(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
function addDays(s: string, n: number): string {
  const d = utcDate(s);
  d.setUTCDate(d.getUTCDate() + n);
  return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}
/** 0 = Sunday .. 6 = Saturday. */
function dow(s: string): number {
  return utcDate(s).getUTCDay();
}

const FIXED_HOLIDAYS: Array<[number, number]> = [
  [1, 1], // New Year's Day
  [3, 21], // Human Rights Day
  [4, 27], // Freedom Day
  [5, 1], // Workers' Day
  [6, 16], // Youth Day
  [8, 9], // National Women's Day
  [9, 24], // Heritage Day
  [12, 16], // Day of Reconciliation
  [12, 25], // Christmas Day
  [12, 26], // Day of Goodwill
];

/**
 * SA public holiday: the 10 fixed days, Good Friday, Family Day (Easter
 * Monday), and the following Monday when a fixed holiday falls on a Sunday
 * (Public Holidays Act s2(1)).
 */
export function isSaPublicHoliday(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const year = Number(date.slice(0, 4));
  const easter = saEasterSunday(year);
  if (date === addDays(easter, -2) || date === addDays(easter, 1)) return true;
  for (const [m, d] of FIXED_HOLIDAYS) {
    const h = ymd(year, m, d);
    if (date === h) return true;
    if (dow(h) === 0 && date === addDays(h, 1)) return true;
  }
  return false;
}

/** The SAST calendar date (YYYY-MM-DD) of an instant. */
export function sastDate(instant: Date): string {
  const d = new Date(instant.getTime() + SAST_OFFSET_MS);
  return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export type PoliceDeadlineInput = {
  occurredAt: Date | string;
  anyInjuryOrFatality: boolean;
  reportedAtScene?: boolean;
  /** Instant to measure against; defaults to now. */
  now?: Date;
  /** The police report has already been made (not overdue). */
  policeReported?: boolean;
};

export type PoliceDeadlines = {
  legalDeadlineAt: Date;
  /** occurredAt + 24h: the "Report within 24 hours" nudge. */
  nudgeDeadlineAt: Date;
  ruleLabel: string;
  isOverdue: boolean;
  isDueSoon: boolean;
  /** Hours to the legal deadline (negative once passed). */
  hoursRemaining: number;
};

export function computePoliceDeadlines(input: PoliceDeadlineInput): PoliceDeadlines {
  const occurred = input.occurredAt instanceof Date ? input.occurredAt : new Date(input.occurredAt);
  const now = input.now ?? new Date();
  const nudge = new Date(occurred.getTime() + 24 * HOUR_MS);

  let legal: Date;
  let ruleLabel: string;
  if (input.reportedAtScene) {
    legal = occurred;
    ruleLabel = "Reported to police at the scene";
  } else if (input.anyInjuryOrFatality) {
    legal = nudge;
    ruleLabel = "Injury or fatality: report within 24 hours (NRTA s61(1)(f))";
  } else {
    let day = addDays(sastDate(occurred), 1);
    while (dow(day) === 0 || dow(day) === 6 || isSaPublicHoliday(day)) day = addDays(day, 1);
    const [y, m, d] = day.split("-").map(Number);
    legal = new Date(Date.UTC(y, m - 1, d, 23, 59, 59) - SAST_OFFSET_MS);
    ruleLabel = "Damage only: report by the end of the next working day (NRTA s61(1)(f))";
  }

  const hoursRemaining = (legal.getTime() - now.getTime()) / HOUR_MS;
  const satisfied = Boolean(input.reportedAtScene || input.policeReported);
  return {
    legalDeadlineAt: legal,
    nudgeDeadlineAt: nudge,
    ruleLabel,
    isOverdue: !satisfied && hoursRemaining < 0,
    isDueSoon: !satisfied && hoursRemaining >= 0 && hoursRemaining <= DUE_SOON_HOURS,
    hoursRemaining,
  };
}

const MONTHS_TIME = new Intl.DateTimeFormat("en-ZA", {
  timeZone: "Africa/Johannesburg",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

/**
 * The one display format for incident dates and times: "25 Dec 2026 · 22:49"
 * (24-hour, SAST). Used on the incident form and every incident detail view.
 */
export function formatSastDateTime(instant: Date | string): string {
  const parts = Object.fromEntries(MONTHS_TIME.formatToParts(new Date(instant)).map((p) => [p.type, p.value]));
  const month = MONTH_ABBR[Number(parts.month) - 1] ?? parts.month;
  return `${Number(parts.day)} ${month} ${parts.year} · ${parts.hour}:${parts.minute}`;
}

/** Same format from a local date ("YYYY-MM-DD") and time ("HH:mm") string pair; "" when either is incomplete. */
export function formatDateTimeParts(date: string, time: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m || !/^\d{2}:\d{2}$/.test(time)) return "";
  return `${Number(m[3])} ${MONTH_ABBR[Number(m[2]) - 1] ?? m[2]} ${m[1]} · ${time}`;
}
