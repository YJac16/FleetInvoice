export type IntervalPair = { interval_km: number | null; interval_months: number | null };
export type VehicleOverride = IntervalPair & { vehicle_id: string; category_id: string };

/** Vehicle override for that category, else the org + category interval, else none. */
export function resolveInterval(
  vehicleId: string,
  categoryId: string,
  overrides: readonly VehicleOverride[],
  orgInterval: IntervalPair | null | undefined
): IntervalPair | null {
  const o = overrides.find((x) => x.vehicle_id === vehicleId && x.category_id === categoryId && (x.interval_km != null || x.interval_months != null));
  if (o) return { interval_km: o.interval_km, interval_months: o.interval_months };
  if (orgInterval && (orgInterval.interval_km != null || orgInterval.interval_months != null)) return orgInterval;
  return null;
}
