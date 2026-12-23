import { afterEach, describe, expect, it, vi } from "vitest";

const rows = [{ id: "tp1", employee_id: "e1", trip_id: "t1", status: "booked", employees: null }];
const events = [{ id: "ev1", employee_id: "e1", employees: null }];
let current: unknown[] = rows;

const rpc = vi.fn(async () => ({ data: null, error: { code: "XX000", message: "boom" } }));
function chain() {
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "neq", "in", "order", "limit"]) b[m] = () => b;
  b.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: current, error: null }).then(resolve);
  return b;
}
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ rpc, from: () => chain() }) }));
vi.mock("@/services/tenant-entity.service", () => ({
  createTenantRow: vi.fn(), createTenantRows: vi.fn(), listTenantRows: vi.fn(),
  restoreTenantRow: vi.fn(), softDeleteTenantRow: vi.fn(), updateTenantRow: vi.fn(),
}));
vi.mock("@/services/audit.service", () => ({ writeAuditLog: vi.fn() }));

import { listAttendanceEvents } from "@/services/attendance.service";
import { listTripPassengers } from "@/services/trip-passengers.service";

afterEach(() => vi.restoreAllMocks());

describe("directory lookup failures are logged, lists still returned", () => {
  it("trip passengers", async () => {
    current = rows;
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const out = await listTripPassengers("org", "t1");
    expect(out).toHaveLength(1);
    expect(log).toHaveBeenCalledWith("staff_passenger_directory lookup failed", expect.anything());
  });

  it("attendance events", async () => {
    current = events;
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const out = await listAttendanceEvents("org");
    expect(out).toHaveLength(1);
    expect(log).toHaveBeenCalledWith("staff_passenger_directory lookup failed", expect.anything());
  });
});
