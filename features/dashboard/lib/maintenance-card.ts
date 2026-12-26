import {
  serviceProgress,
  serviceStatus,
  type ServiceProgress,
  type ServiceStatus,
} from "@/features/maintenance/lib/service-status";

/** Plain, serialisable data for the dashboard "Maintenance due" card. No rand amounts. */
export type MaintenanceCardRow = {
  key: string;
  vehicle: string;
  part: string;
  status: ServiceStatus;
  /** Estimates from the existing forecast. null = not known. */
  dueKm: number | null;
  dueDate: string | null;
  progress: ServiceProgress | null;
};

export type MaintenanceDueCardData = {
  rows: MaintenanceCardRow[];
  overdue: number;
  dueSoon: number;
  /** Total vehicle + part rows the forecast produced (rows above is the top few). */
  total: number;
  /** The organisation has at least one interval (km or months) set. */
  hasIntervals: boolean;
  /** Only admins can edit intervals; managers just see the card. */
  canEditIntervals: boolean;
};

export const MAINTENANCE_CARD_ROWS = 5;

const ORDER: Record<ServiceStatus, number> = { overdue: 0, due_soon: 1, ok: 2, unknown: 3 };

type DueLike = {
  key: string;
  vehicle_label: string;
  category_name: string;
  last_bill_date: string;
  dueKm: number | null;
  dueDate: string | null;
  overdue: boolean;
  hasEstimate: boolean;
  lastOdometerKm?: number | null;
  currentKm?: number | null;
};

/** Overdue first, then due soon, then the rest. Within a status the forecast order is kept. */
export function buildMaintenanceCard(
  due: readonly DueLike[],
  today: string,
  opts: { hasIntervals: boolean; canEditIntervals: boolean; limit?: number; dueSoonDays?: number }
): MaintenanceDueCardData {
  const rows = due.map((r, i) => ({
    i,
    row: {
      key: r.key,
      vehicle: r.vehicle_label,
      part: r.category_name,
      status: serviceStatus(r, today, opts.dueSoonDays),
      dueKm: r.dueKm,
      dueDate: r.dueDate,
      progress: serviceProgress({ ...r, last_bill_date: r.last_bill_date }, today),
    } satisfies MaintenanceCardRow,
  }));
  rows.sort((a, b) => ORDER[a.row.status] - ORDER[b.row.status] || a.i - b.i);
  return {
    rows: rows.slice(0, opts.limit ?? MAINTENANCE_CARD_ROWS).map((r) => r.row),
    overdue: rows.filter((r) => r.row.status === "overdue").length,
    dueSoon: rows.filter((r) => r.row.status === "due_soon").length,
    total: rows.length,
    hasIntervals: opts.hasIntervals,
    canEditIntervals: opts.canEditIntervals,
  };
}
