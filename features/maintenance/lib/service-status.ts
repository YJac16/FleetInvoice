/**
 * Status + progress for the maintenance "Due" list. Built only from the
 * existing forecast (computeDue via listDue): nothing new is measured here.
 * Every figure stays an estimate and the UI keeps its "Estimate" labels.
 */

/** Same 30-day look-ahead the dashboard uses for "due in 30 days". */
export const DUE_SOON_DAYS = 30;

export type ServiceStatus = "overdue" | "due_soon" | "ok" | "unknown";

export type StatusInput = {
  hasEstimate: boolean;
  overdue: boolean;
  dueDate: string | null;
  dueKm: number | null;
  lastOdometerKm?: number | null;
  currentKm?: number | null;
  last_bill_date: string;
};

const DAY_MS = 86_400_000;
const day = (iso: string) => Math.floor(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);

/** `dueSoonDays` = org_settings.maintenance_due_soon_days (default 30 = today). */
export function serviceStatus(row: StatusInput, today: string, dueSoonDays: number = DUE_SOON_DAYS): ServiceStatus {
  if (!row.hasEstimate) return "unknown";
  if (row.overdue) return "overdue";
  if (row.dueDate && day(row.dueDate) - day(today) <= dueSoonDays) return "due_soon";
  return "ok";
}

export type ServiceProgress = { percent: number; basis: "km" | "date" };

/**
 * How far along toward the next service, from the existing km and/or date
 * estimates: whichever is further along. null when neither can be worked out.
 */
export function serviceProgress(row: StatusInput, today: string): ServiceProgress | null {
  const candidates: ServiceProgress[] = [];
  if (
    row.dueKm != null &&
    row.lastOdometerKm != null &&
    row.currentKm != null &&
    row.dueKm > row.lastOdometerKm
  ) {
    candidates.push({
      basis: "km",
      percent: ((row.currentKm - row.lastOdometerKm) / (row.dueKm - row.lastOdometerKm)) * 100,
    });
  }
  if (row.dueDate) {
    const span = day(row.dueDate) - day(row.last_bill_date);
    if (span > 0) {
      candidates.push({
        basis: "date",
        percent: ((day(today) - day(row.last_bill_date)) / span) * 100,
      });
    }
  }
  if (candidates.length === 0) return null;
  const best = candidates.reduce((a, b) => (b.percent > a.percent ? b : a));
  return { basis: best.basis, percent: Math.min(100, Math.max(0, Math.round(best.percent))) };
}
