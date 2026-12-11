/**
 * GO.md 10.9.4: trips has no driver_id. A trip's driver (and vehicle) is the
 * OPEN trip_assignments row (released_at is null). Released rows are history.
 */
export type TripAssignmentLike = {
  driver_id: string | null;
  vehicle_id?: string | null;
  released_at: string | null;
};

export function openAssignment<T extends TripAssignmentLike>(
  assignments: readonly T[] | null | undefined
): T | null {
  return (assignments ?? []).find((a) => a.released_at == null) ?? null;
}

export function tripDriverId(
  assignments: readonly TripAssignmentLike[] | null | undefined
): string | null {
  return openAssignment(assignments)?.driver_id ?? null;
}
