import { countPassengers } from "@/services/employees.service";
import {
  countTripsPerDriver,
  sumBillsByMonth,
  sumIssuedInvoices,
  summariseVehicleDue,
  totalsByInvoiceStatus,
  type DashboardSummary,
} from "@/features/dashboard/lib/summary";
import { mondayOfWeek, weekPeriodEnd } from "@/features/invoices/lib/week";
import { createClient } from "@/lib/supabase/client";
import { listComplianceRenewals } from "@/services/compliance.service";
import type { DashboardCounts, DashboardOpsSummary } from "@/types";

async function countRows(
  table: string,
  organisationId: string,
  column = "id",
  fleet: "all" | "staff_travel" | "rental_fleet" = "all"
): Promise<number> {
  const supabase = createClient();
  let q = supabase
    .from(table)
    .select(column, { count: "exact", head: true })
    .eq("organisation_id", organisationId)
    .is("deleted_at", null);
  if (fleet !== "all") q = q.eq("fleet_label", fleet);
  const { count, error } = await q;
  if (error) throw error;
  return count ?? 0;
}

export async function getDashboardCounts(
  organisationId: string,
  fleet: "all" | "staff_travel" | "rental_fleet" = "all"
): Promise<DashboardCounts> {
  const [
    drivers,
    employees,
    vehicles,
    companies,
    sites,
    pickup_points,
    users,
  ] = await Promise.all([
    countRows("drivers", organisationId, "id", fleet),
    countPassengers(organisationId),
    countRows("vehicles", organisationId, "id", fleet),
    countRows("companies", organisationId),
    countRows("sites", organisationId),
    countRows("pickup_points", organisationId),
    countRows("organisation_members", organisationId),
  ]);

  return {
    drivers,
    employees,
    vehicles,
    companies,
    sites,
    pickup_points,
    users,
  };
}

export async function getDashboardOpsSummary(
  organisationId: string,
  fromInclusive: string,
  toExclusive: string
): Promise<DashboardOpsSummary> {
  const supabase = createClient();
  const rangeStart = `${fromInclusive}T00:00:00+02:00`;
  const rangeEnd = `${toExclusive}T00:00:00+02:00`;

  const { data, error } = await supabase
    .from("trips")
    .select(
      "id, status, trip_assignments(id, released_at)"
    )
    .eq("organisation_id", organisationId)
    .is("deleted_at", null)
    .gte("planned_start", rangeStart)
    .lt("planned_start", rangeEnd);
  if (error) throw error;

  const rows = (data ?? []) as Array<{
    id: string;
    status: string;
    trip_assignments?: Array<{ id: string; released_at: string | null }> | null;
  }>;

  let today_planned = 0;
  let today_assigned = 0;
  let today_in_progress = 0;
  let today_completed = 0;
  let unassigned = 0;

  for (const trip of rows) {
    if (trip.status === "planned") today_planned += 1;
    if (trip.status === "assigned") today_assigned += 1;
    if (trip.status === "in_progress") today_in_progress += 1;
    if (trip.status === "completed") today_completed += 1;

    const hasActiveAssignment = (trip.trip_assignments ?? []).some(
      (a) => !a.released_at
    );
    if (
      (trip.status === "planned" || trip.status === "assigned") &&
      !hasActiveAssignment
    ) {
      unassigned += 1;
    }
  }

  return {
    today_planned,
    today_assigned,
    today_in_progress,
    today_completed,
    unassigned,
  };
}

export type DashboardSummaryAccess = {
  /** invoices:view: the only gate for money. Drivers never have it. */
  invoices: boolean;
  vehicles: boolean;
  trips: boolean;
  /** Platform owner / organisation_admin only: Final workshop bill costs. */
  maintenanceCosts?: boolean;
};

/**
 * Morning summary. Only runs the queries the viewer is allowed to see; every
 * query is scoped to the organisation. Never reads invoices without `access.invoices`.
 */
/** Postgres 42P01 (undefined_table) or PostgREST "relation not in schema cache". */
export function isMissingRelationError(error: { code?: string } | null | undefined): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

export async function getDashboardSummary(
  organisationId: string,
  access: DashboardSummaryAccess,
  now: Date = new Date()
): Promise<DashboardSummary> {
  const supabase = createClient();

  const invoices = access.invoices
    ? (async () => {
        const { data, error } = await supabase
          .from("invoices")
          .select("total")
          .eq("organisation_id", organisationId)
          .eq("status", "issued")
          .is("deleted_at", null);
        if (error) throw error;
        return sumIssuedInvoices(data ?? []);
      })()
    : Promise.resolve(null);

  const invoiceStatusTotals = access.invoices
    ? (async () => {
        const { data, error } = await supabase
          .from("invoices")
          .select("status, total")
          .eq("organisation_id", organisationId)
          .is("deleted_at", null);
        if (error) throw error;
        return totalsByInvoiceStatus(data ?? []);
      })()
    : Promise.resolve(null);

  const maintenanceCosts = access.maintenanceCosts
    ? (async () => {
        const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 5, 1));
        const { data, error } = await supabase
          .from("workshop_bills")
          .select("bill_date, total_incl")
          .eq("organisation_id", organisationId)
          .eq("status", "approved")
          .is("deleted_at", null)
          .gte("bill_date", since.toISOString().slice(0, 10));
        // Until the maintenance migrations are applied to a database, the table
        // is missing. Platform owners bypass entitlements on the client, so a
        // missing table must mean "no chart", never a broken dashboard.
        if (error) {
          if (isMissingRelationError(error)) return null;
          throw error;
        }
        return sumBillsByMonth(data ?? [], now);
      })()
    : Promise.resolve(null);

  const vehiclesDue = access.vehicles
    ? listComplianceRenewals(organisationId, 30).then(summariseVehicleDue)
    : Promise.resolve(null);

  const driverTrips = access.trips
    ? (async () => {
        const monday = mondayOfWeek(now);
        const nextMonday = new Date(`${weekPeriodEnd(monday)}T00:00:00+02:00`);
        nextMonday.setUTCDate(nextMonday.getUTCDate() + 1);
        const { data, error } = await supabase
          .from("trips")
          .select(
            "status, trip_assignments(driver_id, released_at, drivers:driver_id (full_name))"
          )
          .eq("organisation_id", organisationId)
          .is("deleted_at", null)
          .gte("planned_start", `${monday}T00:00:00+02:00`)
          .lt("planned_start", nextMonday.toISOString());
        if (error) throw error;
        return countTripsPerDriver(
          (data ?? []) as Parameters<typeof countTripsPerDriver>[0]
        );
      })()
    : Promise.resolve(null);

  const [inv, statusTotals, costs, veh, trips] = await Promise.all([
    invoices,
    invoiceStatusTotals,
    maintenanceCosts,
    vehiclesDue,
    driverTrips,
  ]);
  return {
    invoices: inv,
    invoiceStatusTotals: statusTotals,
    maintenanceCosts: costs,
    vehiclesDue: veh,
    driverTrips: trips,
  };
}
