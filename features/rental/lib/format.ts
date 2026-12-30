/** Plain helpers: no client directive, safe to call from Server Components and client components alike. */

const NBSP = "\u00A0";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Rand: "R 12 500,00" / "-R 4 600,00". Non-breaking spaces so a figure never wraps. */
export function zar(n: number | null | undefined): string {
  const v = Number(n ?? 0);
  const abs = Math.abs(Number.isFinite(v) ? v : 0);
  const [int, dec] = abs.toFixed(2).split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  const neg = v < 0 && abs >= 0.005;
  return `${neg ? "-" : ""}R${NBSP}${grouped},${dec}`;
}

/** Class for every currency figure. */
export const AMOUNT_CLS = "whitespace-nowrap tabular-nums";

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})/;

/** "31 Dec 2026" from an ISO date or timestamp. Timestamps are shown in SAST. */
export function dateSA(value: string | null | undefined): string {
  if (!value) return "—";
  const s = String(value);
  if (s.length > 10 && /T|\s/.test(s)) {
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) {
      const sast = new Date(d.getTime() + 2 * 3600_000);
      return `${sast.getUTCDate()} ${MONTHS[sast.getUTCMonth()]} ${sast.getUTCFullYear()}`;
    }
  }
  const m = ISO_DATE.exec(s);
  if (!m) return s;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

/** "31 Dec 2026, 18:30" (SAST). */
export function dateTimeSA(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  const sast = new Date(d.getTime() + 2 * 3600_000);
  const hh = String(sast.getUTCHours()).padStart(2, "0");
  const mm = String(sast.getUTCMinutes()).padStart(2, "0");
  return `${dateSA(sast.toISOString().slice(0, 10))}, ${hh}:${mm}`;
}

/** ISO yyyy-mm-dd to DD/MM/YYYY (input hint format). */
export function isoToInput(iso: string): string {
  const m = ISO_DATE.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

/** DD/MM/YYYY to ISO, or null when it is not a real date. */
export function inputToIso(text: string): string | null {
  const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(text);
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = new Date(Date.UTC(y, mo - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** "DD/MM/YYYY HH:MM" (SAST) to a UTC ISO timestamp, or null. */
export function inputToIsoDateTime(text: string): string | null {
  const m = /^\s*(\S+)\s+(\d{1,2}):(\d{2})\s*$/.exec(text);
  if (!m) return null;
  const date = inputToIso(m[1]);
  const h = Number(m[2]);
  const min = Number(m[3]);
  if (!date || h > 23 || min > 59) return null;
  return new Date(`${date}T${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}:00+02:00`).toISOString();
}

/** Effective statement date: the due date when there is one, else the posting time. */
export function statementDate(row: { due_date?: string | null; created_at?: string | null; at?: string | null }): string {
  return row.due_date ?? row.created_at ?? row.at ?? "";
}

/** Newest first by effective date, then posting time, then id. */
export function sortStatementDesc<T extends { due_date?: string | null; created_at?: string | null; at?: string | null; id?: string }>(rows: readonly T[]): T[] {
  const ts = (r: T) => {
    const d = statementDate(r);
    return /^\d{4}-\d{2}-\d{2}$/.test(d) ? Date.parse(`${d}T00:00:00+02:00`) : Date.parse(d) || 0;
  };
  const posted = (r: T) => Date.parse(r.created_at ?? r.at ?? "") || 0;
  return [...rows].sort((a, b) => ts(b) - ts(a) || posted(b) - posted(a) || String(b.id ?? "").localeCompare(String(a.id ?? "")));
}

export type StatementTag = "deposit" | "scheduled" | null;

/** Deposit rows are labelled apart from rent; charges due in the future are "Scheduled". */
export function statementTag(row: { entry_type?: string; label?: string; bucket?: string; due_date?: string | null }, today: string): StatementTag {
  const t = row.entry_type ?? "";
  const label = (row.label ?? "").toLowerCase();
  if (row.bucket === "deposit" || t.startsWith("deposit") || label.startsWith("deposit")) return "deposit";
  const isPayment = t === "payment" || label.startsWith("payment");
  if (!isPayment && row.due_date && row.due_date > today) return "scheduled";
  return null;
}

/** Rewrites any ISO dates inside free text ("Valid to 2027-07-18") as SA dates ("18 Jul 2027"). */
export function datesInText(text: string | null | undefined): string {
  return (text ?? "").replace(/\b(\d{4}-\d{2}-\d{2})\b/g, (m) => dateSA(m));
}

/** "0 days", "1 day", "8 days". */
export const daysLabel = (n: number): string => `${n} day${n === 1 ? "" : "s"}`;
