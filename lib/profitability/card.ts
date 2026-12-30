/**
 * Vehicle selection for the dashboard Profitability card. Pure, no I/O.
 *
 * Shows a mix instead of only the worst: up to 3 top earners and up to 3 that need
 * attention, never the same vehicle twice. Vehicles with no revenue and no costs are
 * skipped. With few vehicles the list is split between the two groups (top half /
 * bottom half), and a vehicle making a loss is never called a top earner.
 */
export const CARD_GROUP_SIZE = 3;

export type CardVehicle = {
  id: string;
  name: string;
  registration: string | null;
  profit: number;
  revenue: number;
};

export type CardPick = {
  top: CardVehicle[];
  attention: CardVehicle[];
  /** Vehicles with activity (revenue or costs) that are in neither group. */
  hidden: number;
  /** Vehicles with activity. */
  active: number;
  /** Every active fleet vehicle: the count /profitability lists (idle ones included). */
  fleet: number;
};

export function pickCardVehicles(
  vehicles: readonly (CardVehicle & { totalCosts: number })[]
): CardPick {
  const active = vehicles.filter((v) => v.revenue !== 0 || v.totalCosts !== 0);
  // Best first; ties keep a stable name order so the card does not shuffle.
  const ranked = [...active].sort((a, b) => b.profit - a.profit || a.name.localeCompare(b.name));
  const topSize = Math.min(CARD_GROUP_SIZE, Math.ceil(ranked.length / 2));
  const top = ranked.slice(0, topSize).filter((v) => v.profit > 0);
  const rest = ranked.slice(top.length);
  const attention = rest.slice(-CARD_GROUP_SIZE).reverse(); // worst first
  const strip = (v: CardVehicle & { totalCosts: number }): CardVehicle => ({
    id: v.id,
    name: v.name,
    registration: v.registration,
    profit: v.profit,
    revenue: v.revenue,
  });
  return {
    top: top.map(strip),
    attention: attention.map(strip),
    hidden: active.length - top.length - attention.length,
    active: active.length,
    fleet: vehicles.length,
  };
}
