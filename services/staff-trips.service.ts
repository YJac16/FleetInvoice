import { createClient } from "@/lib/supabase/client";
import type { StaffTransportCompany } from "@/lib/constants";
import type { DriverPresence, StaffTrip } from "@/types";
import { todayDateString } from "@/features/driver-portal/lib/dates";
import { TRIP_COLUMNS } from "@/lib/trip-columns";
import type { WaybillBillingReadiness } from "@/features/trips/lib/waybill-billing-readiness";
import { isMissingRpcError } from "@/lib/postgrest-errors";

export const STAFF_TRIP_SELECT =
  `${TRIP_COLUMNS}, trip_assignments(id, driver_id, vehicle_id, released_at, drivers:driver_id (id, full_name)), companies:company_id (name)`;

// STAFF_TRIP_SELECT already embeds companies:company_id (name); embedding it a
// second time made PostgREST fail with 42712 (trips_companies_1 specified twice).
export const STAFF_TRIP_ADMIN_SELECT = STAFF_TRIP_SELECT;

async function getCurrentDriverId(organisationId: string): Promise<string | null> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data, error } = await supabase
    .from("drivers")
    .select("id")
    .eq("organisation_id", organisationId)
    .eq("profile_id", user.id)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) throw error;
  return (data as { id: string } | null)?.id ?? null;
}

function inDateRange(iso: string, from: string, toExclusive: string): boolean {
  const day = iso.slice(0, 10);
  return day >= from && day < toExclusive;
}

export async function listMyStaffTrips(
  organisationId: string,
  from: string,
  toExclusive: string
): Promise<StaffTrip[]> {
  const driverId = await getCurrentDriverId(organisationId);
  if (!driverId) return [];

  const supabase = createClient();
  const { data, error } = await supabase
    .from("trip_assignments")
    .select(`id, driver_id, released_at, trips:trip_id (${STAFF_TRIP_SELECT})`)
    .eq("organisation_id", organisationId)
    .eq("driver_id", driverId)
    .is("deleted_at", null)
    .is("released_at", null)
    .order("assigned_at", { ascending: false });

  if (error) throw error;

  return ((data ?? []) as unknown as Array<{ trips: StaffTrip | null }>)
    .map((row) => row.trips)
    .filter(
      (t): t is StaffTrip =>
        Boolean(
          t &&
            !t.deleted_at &&
            t.is_staff_transport &&
            t.status !== "cancelled" &&
            !(
              t.submitted_by_driver &&
              !t.approved_at &&
              !t.rejected_reason?.trim()
            ) &&
            inDateRange(t.planned_start, from, toExclusive)
        )
    )
    .sort((a, b) => a.planned_start.localeCompare(b.planned_start));
}

export async function listStaffTripsForAdmin(
  organisationId: string,
  from: string,
  toExclusive: string
): Promise<StaffTrip[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("trips")
    .select(STAFF_TRIP_ADMIN_SELECT)
    .eq("organisation_id", organisationId)
    .eq("is_staff_transport", true)
    .is("deleted_at", null)
    .gte("planned_start", `${from}T00:00:00+02:00`)
    .lt("planned_start", `${toExclusive}T00:00:00+02:00`)
    .order("planned_start", { ascending: true });
  if (error) throw error;
  return ((data ?? []) as unknown as StaffTrip[]);
}

/**
 * Creation-time billing check for staff waybills (migration 00058). Uses the same
 * server-side lookups as completion/invoice sync. Returns null when the RPC is not
 * deployed yet so the UI fails open (the server-side checks still apply).
 */
export async function getStaffWaybillBillingReadiness(
  organisationId: string,
  companyId: string,
  plannedStart: string
): Promise<WaybillBillingReadiness | null> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("staff_waybill_billing_readiness", {
    p_organisation_id: organisationId,
    p_company_id: companyId,
    p_planned_start: plannedStart,
  });
  if (error) {
    if (isMissingRpcError(error)) {
      console.warn("staff_waybill_billing_readiness unavailable", error.message);
      return null;
    }
    throw error;
  }
  const row = (Array.isArray(data) ? data[0] : data) as
    | { has_trip_rate?: boolean; has_bill_to?: boolean }
    | null
    | undefined;
  if (!row) return null;
  return {
    hasTripRate: row.has_trip_rate === true,
    hasBillTo: row.has_bill_to === true,
  };
}

export async function assignStaffTrip(
  organisationId: string,
  driverId: string,
  plannedStart: string,
  companyId: string,
  areaText: string,
  paxCount: number,
  vehicleId?: string | null
): Promise<string> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("assign_staff_trip", {
    p_organisation_id: organisationId,
    p_driver_id: driverId,
    p_planned_start: plannedStart,
    p_area_text: areaText,
    p_pax_count: paxCount,
    p_company_id: companyId,
    p_staff_company: null,
    p_vehicle_id: vehicleId ?? null,
  });
  if (error) throw error;
  return data as string;
}

export async function backfillStaffWaybill(
  organisationId: string,
  driverId: string,
  plannedStart: string,
  companyId: string,
  areaText: string,
  paxCount: number,
  vehicleId: string,
  openingKm?: number | null,
  closingKm?: number | null
): Promise<string> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("backfill_staff_waybill", {
    p_organisation_id: organisationId,
    p_driver_id: driverId,
    p_planned_start: plannedStart,
    p_area_text: areaText,
    p_pax_count: paxCount,
    p_company_id: companyId,
    p_staff_company: null,
    p_opening_km: openingKm ?? null,
    p_closing_km: closingKm ?? null,
    p_vehicle_id: vehicleId,
  });
  if (error) throw error;
  return data as string;
}

export async function updateStaffTrip(
  tripId: string,
  fields: {
    plannedStart?: string;
    companyId?: string;
    staffCompany?: StaffTransportCompany | null;
    areaText?: string;
    paxCount?: number;
    totalKm?: number;
    notes?: string;
    vehicleId?: string;
    editReason: string;
    unitPrice?: number | null;
    applyUnitPrice?: boolean;
  }
): Promise<StaffTrip> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("update_staff_trip", {
    p_trip_id: tripId,
    p_planned_start: fields.plannedStart ?? null,
    p_company_id: fields.companyId ?? null,
    p_staff_company: fields.staffCompany ?? null,
    p_area_text: fields.areaText ?? null,
    p_pax_count: fields.paxCount ?? null,
    p_total_km: fields.totalKm ?? null,
    p_notes: fields.notes ?? null,
    p_vehicle_id: fields.vehicleId ?? null,
    p_edit_reason: fields.editReason,
    p_unit_price: fields.applyUnitPrice ? fields.unitPrice ?? null : null,
    p_apply_unit_price: fields.applyUnitPrice ?? false,
  });
  if (error) throw error;
  return data as StaffTrip;
}

export async function cancelStaffTrip(tripId: string): Promise<StaffTrip> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("cancel_staff_trip", {
    p_trip_id: tripId,
  });
  if (error) throw error;
  return data as StaffTrip;
}

export async function advanceStaffTripEnRoute(tripId: string): Promise<StaffTrip> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("advance_staff_trip_en_route", {
    p_trip_id: tripId,
  });
  if (error) throw error;
  return data as StaffTrip;
}

export async function startStaffTrip(
  tripId: string,
  openingKm: number,
  waybillConfirmed = true
): Promise<StaffTrip> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("start_staff_trip", {
    p_trip_id: tripId,
    p_opening_km: openingKm,
    p_waybill_confirmed: waybillConfirmed,
  });
  if (error) throw error;
  return data as StaffTrip;
}

export async function endStaffTrip(
  tripId: string,
  closingKm: number
): Promise<StaffTrip> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("end_staff_trip", {
    p_trip_id: tripId,
    p_closing_km: closingKm,
  });
  if (error) throw error;
  return data as StaffTrip;
}

export async function declareNoTripDay(
  organisationId: string,
  tripDate?: string
): Promise<string> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("declare_driver_no_trip_day", {
    p_organisation_id: organisationId,
    p_trip_date: tripDate ?? todayDateString(),
  });
  if (error) throw error;
  return data as string;
}

export async function listNoTripDays(
  organisationId: string,
  from: string,
  toExclusive: string
): Promise<string[]> {
  const driverId = await getCurrentDriverId(organisationId);
  if (!driverId) return [];

  const supabase = createClient();
  const { data, error } = await supabase
    .from("driver_no_trip_days")
    .select("trip_date")
    .eq("organisation_id", organisationId)
    .eq("driver_id", driverId)
    .gte("trip_date", from)
    .lt("trip_date", toExclusive)
    .is("deleted_at", null);
  if (error) throw error;
  return ((data ?? []) as Array<{ trip_date: string }>).map((r) => r.trip_date);
}

export async function heartbeatDriverPresence(
  organisationId: string
): Promise<string> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("heartbeat_driver_presence", {
    p_organisation_id: organisationId,
  });
  if (error) throw error;
  return data as string;
}

export async function listDriverPresence(
  organisationId: string
): Promise<DriverPresence[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("driver_presence")
    .select("*, drivers:driver_id (id, full_name)")
    .eq("organisation_id", organisationId);
  if (error) throw error;
  return (data as DriverPresence[]) ?? [];
}

export function isDriverOnline(
  presence: DriverPresence | undefined,
  thresholdSeconds = 60
): boolean {
  if (!presence?.last_seen_at) return false;
  const ageMs = Date.now() - new Date(presence.last_seen_at).getTime();
  return ageMs <= thresholdSeconds * 1000;
}
