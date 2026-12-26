import dayjs from "dayjs";

import type { IncidentStatus } from "@/lib/incidents/types";

/** Ordered claim workflow. "no_claim" is the other terminal close. */
export const STATUS_FLOW: { status: IncidentStatus; label: string }[] = [
  { status: "reported", label: "Reported" },
  { status: "police_reported", label: "Police reported" },
  { status: "claim_lodged", label: "Claim lodged" },
  { status: "assessed", label: "Assessed" },
  { status: "repair_approved", label: "Repair approved" },
  { status: "in_repair", label: "In repair" },
  { status: "closed", label: "Closed" },
];
export const NO_CLAIM_STEP = { status: "no_claim" as IncidentStatus, label: "No claim" };

export function stepState(current: IncidentStatus, step: IncidentStatus): "done" | "current" | "todo" {
  if (current === step) return "current";
  const ci = STATUS_FLOW.findIndex((s) => s.status === current);
  const si = STATUS_FLOW.findIndex((s) => s.status === step);
  if (ci === -1 || si === -1) return "todo"; // draft, no_claim
  return si < ci ? "done" : "todo";
}

/**
 * Parses a typed rand amount: "1035", "R1,035.00", "1 035,50", "1035.5". Returns null for
 * empty input and NaN for junk so the form can flag it. Never negative.
 */
export function parseZarInput(raw: string): number | null {
  const t = raw.replace(/[R\s\u00a0]/gi, "");
  if (t === "") return null;
  let n: string;
  if (t.includes(",") && t.includes(".")) n = t.replace(/,/g, "");
  else if (/^\d+,\d{1,2}$/.test(t)) n = t.replace(",", ".");
  else n = t.replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(n)) return Number.NaN;
  return Math.round(Number(n) * 100) / 100;
}

/** Plain number text for an input (no R, no grouping). */
export function moneyInputText(n: number | null | undefined): string {
  return n === null || n === undefined ? "" : String(n);
}

export type Downtime = { days: number; ongoing: boolean; label: string } | null;

/** Inclusive days off road. Open-ended periods count up to today (SAST date passed in). */
export function downtime(from: string | null, to: string | null, todayIso: string): Downtime {
  if (!from) return null;
  const end = to ?? todayIso;
  const days = Math.max(0, dayjs(end).diff(dayjs(from), "day") + 1);
  return to ? { days, ongoing: false, label: `${days} ${days === 1 ? "day" : "days"}` } : { days, ongoing: true, label: `Ongoing: ${days} ${days === 1 ? "day" : "days"} so far` };
}

export function validateOffRoad(from: string, to: string): string | null {
  if (to && !from) return "Enter the date it went off road.";
  if (from && to && to < from) return "Back on road date cannot be before the off-road date.";
  return null;
}

export const CLAIM_OUTCOMES = [
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
  { value: "settled", label: "Settled" },
  { value: "no_claim", label: "No claim" },
] as const;
