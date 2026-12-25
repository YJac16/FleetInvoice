import type { CardId } from "@/features/dashboard/lib/card-catalogue";

type Caps = { can: (permission: never) => boolean; canModule: (module: never) => boolean };

/**
 * Whether the viewer's permissions and modules allow a card at all (data
 * emptiness is decided by each card). Same gates the dashboard used before.
 */
export function isCardAvailable(id: CardId | string, caps: Caps): boolean {
  const can = caps.can as unknown as (p: string) => boolean;
  const canModule = caps.canModule as unknown as (m: string) => boolean;
  switch (id) {
    case "unpaid_invoices":
    case "invoice_totals":
      return can("invoices:view") && canModule("billing");
    case "vehicle_papers":
    case "compliance_expiries":
      return can("vehicles:view");
    case "driver_trips":
      return can("trips:view") && can("drivers:view");
    case "workshop_costs":
    case "maintenance_due":
      return can("maintenance:view") && canModule("maintenance");
    case "ops_counts":
    case "trips_by_status":
      return can("dashboard:view") && (can("trips:view") || can("dispatch:view"));
    case "org_counts":
      return can("dashboard:view");
    case "fuel_litres":
    case "fuel_cost":
      return can("fuel:view") || can("fuel:manage");
    case "driver_docs_attention":
      return true;
    case "driver_week_summary":
      return can("trips:self");
    default:
      return false;
  }
}
