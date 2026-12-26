import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React, { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { IncidentFollowupPanel } from "@/features/incidents/components/incident-followup-panel";
import { pickIncidentTrip } from "@/features/incidents/lib/form";
import { downtime, parseZarInput, stepState, validateOffRoad } from "@/features/incidents/lib/followup";
import type { Incident, IncidentFinancials, IncidentQuote } from "@/lib/incidents/types";
import { formatZarAmount } from "@/lib/money";

const state = vi.hoisted(() => ({ role: "organisation_admin" as string, owner: false, modules: ["core", "maintenance"] as string[] }));
const svc = vi.hoisted(() => ({
  getIncidentFinancials: vi.fn(),
  listIncidentQuotes: vi.fn(),
  listIncidentSuppliers: vi.fn(),
  listVehicleWorkshopBills: vi.fn(),
  saveIncidentFinancials: vi.fn(),
  updateIncident: vi.fn(),
  addIncidentEvent: vi.fn(),
  addIncidentQuote: vi.fn(),
  updateIncidentQuote: vi.fn(),
  deleteIncidentQuote: vi.fn(),
  uploadIncidentQuoteFile: vi.fn(),
  signIncidentQuoteUrl: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/use-active-org-id", () => ({ useActiveOrgId: () => "org-1" }));
vi.mock("@/components/layout/org-context", () => ({
  useOrg: () => ({ activeRole: state.role, isPlatformOwner: state.owner, canModule: (m: string) => state.owner || state.modules.includes(m) }),
}));
vi.mock("@/services/incidents.service", () => svc);

const incident = { id: "i1", organisation_id: "org-1", vehicle_id: "v1", status: "police_reported", off_road_from: null, off_road_to: null } as unknown as Incident;

const FIN = {
  incident_id: "i1", insurer_name: "Santam", policy_number: "P-1", claim_number: "C-9", claim_lodged_at: "2026-03-02", claim_outcome: "pending",
  excess_amount: 1035, excess_paid: false, excess_paid_at: null, claim_amount: 25500.5, settlement_amount: null, third_party_recovery_amount: null,
  assessor_name: null, assessment_date: null, repair_approved_at: null, chosen_supplier_id: null, workshop_bill_id: null, notes: null,
} as unknown as IncidentFinancials;
const QUOTES = [
  { id: "q1", workshop_name: "Cape Panel", supplier_id: "s1", quote_reference: "Q-1", amount_incl: 18400, quote_date: "2026-03-05", is_chosen: false, attachment_path: "org/u/a.pdf" },
  { id: "q2", workshop_name: "Bellville Bodyworks", supplier_id: null, quote_reference: null, amount_incl: 16250.75, quote_date: null, is_chosen: true, attachment_path: null },
] as unknown as IncidentQuote[];

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}
const moneyCalls = () => svc.getIncidentFinancials.mock.calls.length + svc.listIncidentQuotes.mock.calls.length + svc.listIncidentSuppliers.mock.calls.length + svc.listVehicleWorkshopBills.mock.calls.length;

afterEach(cleanup);
beforeEach(() => {
  state.role = "organisation_admin";
  state.owner = false;
  state.modules = ["core", "maintenance"];
  for (const f of Object.values(svc)) f.mockReset();
  svc.getIncidentFinancials.mockResolvedValue(FIN);
  svc.listIncidentQuotes.mockResolvedValue(QUOTES);
  svc.listIncidentSuppliers.mockResolvedValue([{ id: "s1", name: "Cape Panel" }]);
  svc.listVehicleWorkshopBills.mockResolvedValue([{ id: "b1", invoice_ref: "INV-77", bill_date: "2026-03-10", total_incl: 4210.5, supplier_id: "s1" }]);
  svc.saveIncidentFinancials.mockResolvedValue(FIN);
  svc.updateIncident.mockResolvedValue(incident);
  svc.addIncidentEvent.mockResolvedValue(undefined);
  svc.updateIncidentQuote.mockResolvedValue(undefined);
});

describe("Growth and Scale: admin, manager, owner", () => {
  for (const [role, owner] of [["organisation_admin", false], ["manager", false], ["", true]] as const) {
    it(`${role || "platform owner"} sees claims, quotes, workshop and downtime in ZAR`, async () => {
      state.role = role;
      state.owner = owner;
      wrap(<IncidentFollowupPanel incident={incident} />);
      expect(await screen.findByTestId("claim-summary")).toHaveTextContent("R1,035.00");
      expect(screen.getByTestId("claim-summary")).toHaveTextContent("R25,500.50");
      expect(await screen.findByText("R18,400.00")).toBeInTheDocument();
      expect(screen.getByText("R16,250.75")).toBeInTheDocument();
      expect(screen.getByTestId("chosen-badge")).toBeInTheDocument();
      expect(await screen.findByText(/INV-77 · 10\/03\/2026 · R4,210\.50/)).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /open maintenance workshop bills/i })).toHaveAttribute("href", "/maintenance/bills");
      expect(screen.getByTestId("downtime-card")).toBeInTheDocument();
    });
  }

  it("status stepper writes the status and a status_changed event with no money", async () => {
    wrap(<IncidentFollowupPanel incident={incident} />);
    await screen.findByTestId("status-stepper");
    fireEvent.change(screen.getByLabelText("Move to"), { target: { value: "claim_lodged" } });
    fireEvent.click(screen.getByRole("button", { name: "Update status" }));
    await waitFor(() => expect(svc.updateIncident).toHaveBeenCalledWith("org-1", "i1", { status: "claim_lodged" }));
    expect(svc.addIncidentEvent).toHaveBeenCalledWith("org-1", "i1", "status_changed", { fromStatus: "police_reported", toStatus: "claim_lodged" });
    expect(JSON.stringify(svc.addIncidentEvent.mock.calls)).not.toMatch(/R\d|1035|25500/);
  });

  it("saving claim details upserts financials with parsed rand values and logs a note-free event", async () => {
    wrap(<IncidentFollowupPanel incident={incident} />);
    await screen.findByTestId("claim-card");
    await screen.findByDisplayValue("Santam");
    fireEvent.change(screen.getByLabelText("Settlement amount (R)"), { target: { value: "R12,345.60" } });
    fireEvent.click(screen.getByRole("button", { name: "Save claim details" }));
    await waitFor(() => expect(svc.saveIncidentFinancials).toHaveBeenCalled());
    const patch = svc.saveIncidentFinancials.mock.calls[0][2];
    expect(patch).toMatchObject({ insurer_name: "Santam", excess_amount: 1035, claim_amount: 25500.5, settlement_amount: 12345.6 });
    expect(svc.addIncidentEvent).toHaveBeenCalledWith("org-1", "i1", "claim_updated", { note: "Claim details updated" });
  });

  it("junk amounts are rejected before saving", async () => {
    wrap(<IncidentFollowupPanel incident={incident} />);
    await screen.findByDisplayValue("Santam");
    fireEvent.change(screen.getByLabelText("Claim amount (R)"), { target: { value: "abc" } });
    fireEvent.click(screen.getByRole("button", { name: "Save claim details" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/claim amount is not a valid amount/i);
    expect(svc.saveIncidentFinancials).not.toHaveBeenCalled();
  });

  it("mark as chosen unsets the others and links the supplier on the financials", async () => {
    wrap(<IncidentFollowupPanel incident={incident} />);
    fireEvent.click(await screen.findByRole("button", { name: "Mark as chosen" }));
    await waitFor(() => expect(svc.saveIncidentFinancials).toHaveBeenCalled());
    expect(svc.updateIncidentQuote.mock.calls.map((c) => [c[1], c[2]])).toEqual([["q2", { is_chosen: false }], ["q1", { is_chosen: true }]]);
    expect(svc.saveIncidentFinancials.mock.calls[0][2]).toEqual({ chosen_supplier_id: "s1" });
  });

  it("off-road dates: to must not precede from, valid dates save with an off_road_updated event", async () => {
    wrap(<IncidentFollowupPanel incident={{ ...incident, off_road_from: "2026-03-10", off_road_to: null }} />);
    await screen.findByTestId("downtime-card");
    expect(screen.getByTestId("downtime-days")).toHaveTextContent(/Ongoing: \d+ days? so far/);
    const to = screen.getByLabelText("Back on road");
    fireEvent.change(to, { target: { value: "05/03/2026" } });
    fireEvent.click(screen.getByRole("button", { name: "Save off-road dates" }));
    expect(await screen.findByText(/cannot be before the off-road date/i)).toBeInTheDocument();
    expect(svc.updateIncident).not.toHaveBeenCalled();
    fireEvent.change(to, { target: { value: "12/03/2026" } });
    fireEvent.click(screen.getByRole("button", { name: "Save off-road dates" }));
    await waitFor(() => expect(svc.updateIncident).toHaveBeenCalledWith("org-1", "i1", { off_road_from: "2026-03-10", off_road_to: "2026-03-12" }));
    expect(svc.addIncidentEvent).toHaveBeenCalledWith("org-1", "i1", "off_road_updated", { note: "Off-road dates updated" });
  });
});

describe("Starter: admin and manager", () => {
  for (const role of ["organisation_admin", "manager"]) {
    it(`${role} gets the plan card and fires 0 money queries`, async () => {
      state.role = role;
      state.modules = ["core"];
      wrap(<IncidentFollowupPanel incident={incident} />);
      expect(screen.getByTestId("followup-upgrade")).toHaveTextContent("Admin follow-up (claims, quotes, workshop & downtime) is available on Growth and Scale plans");
      await new Promise((r) => setTimeout(r, 30));
      expect(moneyCalls()).toBe(0);
      expect(screen.queryByTestId("claim-card")).toBeNull();
    });
  }
});

describe("dispatcher, supervisor, driver", () => {
  for (const role of ["dispatcher", "supervisor", "driver"]) {
    it(`${role} renders nothing and fires 0 money queries (even on Growth)`, async () => {
      state.role = role;
      const { container } = wrap(<IncidentFollowupPanel incident={incident} />);
      await new Promise((r) => setTimeout(r, 30));
      expect(container).toBeEmptyDOMElement();
      expect(moneyCalls()).toBe(0);
      expect(document.body.textContent).not.toMatch(/R\d|excess|settlement|quote/i);
    });
  }
});

describe("follow-up helpers", () => {
  it("parses rand input, ZAR format, steps and downtime", () => {
    expect(parseZarInput("R1,035.00")).toBe(1035);
    expect(parseZarInput("1 035,50")).toBe(1035.5);
    expect(parseZarInput("")).toBeNull();
    expect(parseZarInput("12x")).toBeNaN();
    expect(formatZarAmount(1035)).toBe("R1,035.00");
    expect(stepState("assessed", "claim_lodged")).toBe("done");
    expect(stepState("assessed", "assessed")).toBe("current");
    expect(stepState("assessed", "closed")).toBe("todo");
    expect(downtime("2026-03-10", "2026-03-12", "2026-04-01")).toMatchObject({ days: 3, ongoing: false });
    expect(downtime("2026-03-10", null, "2026-03-12")).toMatchObject({ days: 3, ongoing: true });
    expect(validateOffRoad("2026-03-10", "2026-03-09")).toMatch(/cannot be before/);
  });
});

describe("chunk 3 gap (a): vehicle from the next trip today (SAST)", () => {
  const T = (id: string, status: string, start: string, vehicle: string | null) => ({ id, status, planned_start: start, trip_assignments: vehicle ? [{ vehicle_id: vehicle, released_at: null }] : [] });
  const now = new Date("2026-03-02T06:00:00Z"); // 08:00 SAST

  it("in-progress trip wins; en_route counts as in progress", () => {
    const r = pickIncidentTrip([T("a", "assigned", "2026-03-02T09:00:00Z", "vNext"), T("b", "en_route_pickup", "2026-03-02T05:00:00Z", "vNow")], "2026-03-02", now);
    expect(r).toMatchObject({ activeTripId: "b", activeVehicleId: "vNow" });
  });
  it("with nothing in progress, the next upcoming trip today supplies the vehicle (trip not linked)", () => {
    const r = pickIncidentTrip([T("old", "completed", "2026-03-02T03:00:00Z", "vOld"), T("a", "assigned", "2026-03-02T12:00:00Z", "vLater"), T("b", "assigned", "2026-03-02T08:00:00Z", "vNext")], "2026-03-02", now);
    expect(r).toMatchObject({ activeTripId: "", activeVehicleId: "", nextTripVehicleId: "vNext" });
  });
  it("uses the SAST day, not UTC: a trip at 22:30 UTC is tomorrow in SAST", () => {
    const r = pickIncidentTrip([T("x", "assigned", "2026-03-02T22:30:00Z", "vTomorrow")], "2026-03-02", now);
    expect(r.nextTripVehicleId).toBe("");
  });
  it("cancelled trips and trips without a vehicle never pre-fill", () => {
    const r = pickIncidentTrip([T("c", "cancelled", "2026-03-02T08:00:00Z", "vX"), T("n", "assigned", "2026-03-02T09:00:00Z", null)], "2026-03-02", now);
    expect(r.nextTripVehicleId).toBe("");
  });
});

describe("chunk 3 gap (b): dock clearance on driver incident pages", () => {
  it("css pads content and scroll by dock height plus the safe area", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync("app/globals.css", "utf8");
    expect(css).toMatch(/\.driver-incident-page \{\s*padding-bottom: calc\(66px \+ 12px \+ 1rem \+ env\(safe-area-inset-bottom/);
    expect(css).toMatch(/html:has\(\.driver-tab-clearance\) \{\s*scroll-padding-bottom: calc\(66px \+ 12px/);
    for (const f of ["driver-incident-form", "driver-incidents-page", "driver-incident-detail"]) {
      expect(readFileSync(`features/incidents/components/${f}.tsx`, "utf8")).toContain("driver-incident-page");
    }
  });
});
