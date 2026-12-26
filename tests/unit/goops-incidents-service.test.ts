import { beforeEach, describe, expect, it, vi } from "vitest";

const tables: string[] = [];
function builder(table: string) {
  tables.push(table);
  const result = table === "incidents"
    ? { data: { id: "i1", organisation_id: "o1" }, error: null }
    : { data: [], error: null };
  const b: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "order", "limit"]) b[m] = () => b;
  b.maybeSingle = async () => result;
  b.then = (res: (v: unknown) => unknown) => Promise.resolve(result).then(res);
  return b;
}
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ from: builder, auth: { getUser: async () => ({ data: { user: { id: "u1" } } }) } }) }));

import { getIncidentDetail, listIncidentInjuries, saveIncidentFinancials } from "@/services/incidents.service";
import { incidentAccess } from "@/lib/incidents/access";

const on = () => true;
beforeEach(() => (tables.length = 0));

describe("incident table separation", () => {
  it("never touches money or injury tables for a dispatcher", async () => {
    await getIncidentDetail("o1", "i1", incidentAccess("dispatcher", false, on));
    expect(tables).toContain("incidents");
    expect(tables).not.toContain("incident_financials");
    expect(tables).not.toContain("incident_quotes");
    expect(tables).not.toContain("incident_injuries");
  });
  it("manager gets follow-up tables but not injuries", async () => {
    await getIncidentDetail("o1", "i1", incidentAccess("manager", false, on));
    expect(tables).toContain("incident_financials");
    expect(tables).toContain("incident_quotes");
    expect(tables).not.toContain("incident_injuries");
  });
  it("no follow-up tables when the maintenance module is off", async () => {
    await getIncidentDetail("o1", "i1", incidentAccess("organisation_admin", false, () => false));
    expect(tables).not.toContain("incident_financials");
    expect(tables).toContain("incident_injuries");
  });
  it("admin gets everything; guarded writers throw without access", async () => {
    await getIncidentDetail("o1", "i1", incidentAccess("organisation_admin", false, on));
    expect(tables).toEqual(expect.arrayContaining(["incident_injuries", "incident_financials", "incident_quotes"]));
    const driver = incidentAccess("driver", false, on);
    await expect(listIncidentInjuries("o1", "i1", driver)).rejects.toThrow();
    await expect(saveIncidentFinancials("o1", "i1", {}, driver)).rejects.toThrow();
  });
});
