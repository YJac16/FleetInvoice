import { createClient } from "@/lib/supabase/client";

export type OpenDriverAssignment = {
  id: string;
  driver_id: string;
  vehicle_id: string;
  drivers?: { id: string; full_name: string } | null;
  vehicles?: {
    id: string;
    name: string;
    registration_number: string | null;
  } | null;
};

export async function listOpenDriverVehicleAssignments(
  organisationId: string
): Promise<OpenDriverAssignment[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("driver_vehicle_assignments")
    .select(
      "id, driver_id, vehicle_id, drivers:driver_id (id, full_name), vehicles:vehicle_id (id, name, registration_number)"
    )
    .eq("organisation_id", organisationId)
    .is("deleted_at", null)
    .is("ends_on", null);
  if (error) throw error;
  return (data ?? []) as OpenDriverAssignment[];
}

export async function assignVehicleToDriver(
  driverId: string,
  vehicleId: string
): Promise<string> {
  const supabase = createClient();
  const { data, error } = await supabase.rpc("assign_vehicle_to_driver", {
    p_driver_id: driverId,
    p_vehicle_id: vehicleId,
  });
  if (error) throw error;
  return data as string;
}

export async function unassignVehicleFromDriver(driverId: string): Promise<void> {
  const supabase = createClient();
  const { error } = await supabase.rpc("unassign_vehicle", {
    p_driver_id: driverId,
  });
  if (error) throw error;
}

/**
 * Active rental agreements as assignments (vehicle -> driver name). Rental tables are admin-only under RLS,
 * so for anyone else this is simply empty and the column keeps showing the staff assignment or a dash.
 */
export async function listActiveRentalHolders(
  organisationId: string
): Promise<{ vehicle_id: string; driver_name: string }[]> {
  const supabase = createClient();
  const { data, error } = await supabase
    .from("rental_agreements")
    .select("vehicle_id, drivers:driver_id (full_name)")
    .eq("organisation_id", organisationId)
    .eq("status", "active");
  if (error || !data) return [];
  return (data as unknown as { vehicle_id: string; drivers: { full_name: string } | { full_name: string }[] | null }[])
    .map((r) => ({ vehicle_id: r.vehicle_id, driver_name: (Array.isArray(r.drivers) ? r.drivers[0] : r.drivers)?.full_name ?? "" }))
    .filter((r) => r.driver_name);
}
