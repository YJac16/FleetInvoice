/** Today's SAST date as YYYY-MM-DD. */
export function sastToday(now: Date = new Date()): string {
  return new Date(now.getTime() + 2 * 3_600_000).toISOString().slice(0, 10);
}

type Window = { vehicle_id: string; off_road_from: string | null; off_road_to: string | null };

/** off_road_from <= today and (off_road_to is null or >= today). */
export function vehicleOffRoadNow(w: Pick<Window, "off_road_from" | "off_road_to">, today: string): boolean {
  return Boolean(w.off_road_from) && w.off_road_from! <= today && (w.off_road_to === null || w.off_road_to >= today);
}

export function offRoadVehicleIds(rows: readonly Window[], today: string): Set<string> {
  return new Set(rows.filter((r) => vehicleOffRoadNow(r, today)).map((r) => r.vehicle_id));
}
