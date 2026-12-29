import type {
  CostFrequency,
  CostItem,
  CostKind,
  FaultValue,
  IncidentRow,
  PayConfig,
  PayMode,
  RawCombination,
  RawVehicle,
} from "@/lib/profitability/engine";
import { COST_KINDS, FAULT_VALUES, PAY_MODES } from "@/lib/profitability/engine";

/** Row shape of the profitability_rows RPC (numerics may arrive as strings). */
export type ProfitabilityRpcRow = {
  driver_id: string;
  driver_name: string;
  vehicle_id: string;
  vehicle_name: string;
  vehicle_registration: string | null;
  trips: number | string | null;
  revenue: number | string | null;
  fuel_cost: number | string | null;
  fuel_records: number | string | null;
  fuel_unpriced: number | string | null;
  maintenance_cost: number | string | null;
  maintenance_records: number | string | null;
};

export type PayConfigRow = {
  driver_id: string | null;
  pay_mode: string;
  per_trip_amount: number | string | null;
  percent_revenue: number | string | null;
  flat_period_amount: number | string | null;
};

const n = (v: number | string | null | undefined): number => {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};
/** null stays null: absent data must never turn into a 0 cost. */
const nullable = (v: number | string | null | undefined): number | null => {
  if (v === null || v === undefined) return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};

export function mapRpcRow(r: ProfitabilityRpcRow): RawCombination {
  return {
    driverId: r.driver_id,
    driverName: r.driver_name,
    vehicleId: r.vehicle_id,
    vehicleName: r.vehicle_name,
    vehicleRegistration: r.vehicle_registration,
    trips: n(r.trips),
    revenue: n(r.revenue),
    fuelCost: nullable(r.fuel_cost),
    fuelRecords: n(r.fuel_records),
    fuelUnpriced: n(r.fuel_unpriced),
    maintenanceCost: nullable(r.maintenance_cost),
    maintenanceRecords: n(r.maintenance_records),
  };
}

export function toPayConfig(row: PayConfigRow): PayConfig {
  const mode: PayMode = (PAY_MODES as readonly string[]).includes(row.pay_mode)
    ? (row.pay_mode as PayMode)
    : "none";
  return {
    mode,
    perTripAmount: nullable(row.per_trip_amount),
    percentRevenue: nullable(row.percent_revenue),
    flatPeriodAmount: nullable(row.flat_period_amount),
  };
}

export function splitPayConfigs(rows: readonly PayConfigRow[]): {
  orgDefault: PayConfig | null;
  overrides: Record<string, PayConfig>;
} {
  let orgDefault: PayConfig | null = null;
  const overrides: Record<string, PayConfig> = {};
  for (const row of rows) {
    if (row.driver_id === null) orgDefault = toPayConfig(row);
    else overrides[row.driver_id] = toPayConfig(row);
  }
  return { orgDefault, overrides };
}

export type VehicleRpcRow = {
  vehicle_id: string;
  vehicle_name: string;
  vehicle_registration: string | null;
  trips: number | string | null;
  revenue: number | string | null;
  fuel_cost: number | string | null;
  fuel_records: number | string | null;
  fuel_unpriced: number | string | null;
  maintenance_cost: number | string | null;
  maintenance_records: number | string | null;
};

export function mapVehicleRow(r: VehicleRpcRow): RawVehicle {
  return {
    vehicleId: r.vehicle_id,
    vehicleName: r.vehicle_name,
    vehicleRegistration: r.vehicle_registration,
    trips: n(r.trips),
    revenue: n(r.revenue),
    fuelCost: nullable(r.fuel_cost),
    fuelRecords: n(r.fuel_records),
    fuelUnpriced: n(r.fuel_unpriced),
    maintenanceCost: nullable(r.maintenance_cost),
    maintenanceRecords: n(r.maintenance_records),
  };
}

export type CostItemRow = {
  id: string;
  vehicle_id: string;
  kind: string;
  name: string;
  frequency: string;
  amount: number | string | null;
  start_date: string | null;
  end_date: string | null;
};

export function mapCostItem(r: CostItemRow): CostItem {
  return {
    id: r.id,
    vehicleId: r.vehicle_id,
    kind: ((COST_KINDS as readonly string[]).includes(r.kind) ? r.kind : "custom") as CostKind,
    name: r.name,
    frequency: (r.frequency === "once_off" ? "once_off" : "monthly") as CostFrequency,
    amount: n(r.amount),
    startDate: r.start_date,
    endDate: r.end_date,
  };
}

export type IncidentRpcRow = {
  incident_id: string;
  reference_code: string;
  vehicle_id: string;
  driver_id: string | null;
  driver_name: string | null;
  occurred_on: string;
  excess_amount: number | string | null;
  excess_paid: boolean | null;
  cost_date: string;
  driver_at_fault: string | null;
  linked_bill_counted: boolean | null;
};

export function mapIncident(r: IncidentRpcRow): IncidentRow {
  return {
    incidentId: r.incident_id,
    referenceCode: r.reference_code,
    vehicleId: r.vehicle_id,
    driverId: r.driver_id,
    driverName: r.driver_name,
    occurredOn: r.occurred_on,
    excessAmount: n(r.excess_amount),
    excessPaid: r.excess_paid === true,
    costDate: r.cost_date,
    // anything unexpected is "unknown": it never marks a driver down
    driverAtFault: ((FAULT_VALUES as readonly string[]).includes(r.driver_at_fault ?? "") ? r.driver_at_fault : "unknown") as FaultValue,
    linkedBillCounted: r.linked_bill_counted === true,
  };
}
