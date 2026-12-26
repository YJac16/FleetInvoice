import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import React, { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { IncidentDetailPage } from "@/features/incidents/components/incident-detail-page";
import { IncidentsListPage } from "@/features/incidents/components/incidents-list-page";
import { computeKpis, filterIncidents, DEFAULT_FILTERS, officeCapabilities, policeState, statusFilterOptions } from "@/features/incidents/lib/office";
import { incidentAccess } from "@/lib/incidents/access";
import type { AppRole } from "@/lib/constants";
import type { AppModule } from "@/lib/entitlements";
import type { Incident } from "@/lib/incidents/types";
import { MAIN_NAV, isNavItemVisible } from "@/lib/navigation";

const state = vi.hoisted(() => ({ role: "organisation_admin" as string, owner: false, modules: ["core"] as string[] }));
const svc = vi.hoisted(() => ({ getIncidentDetail: vi.fn(), listIncidents: vi.fn() }));

vi.mock("next/link", () => ({ default: ({ href, children, ...r }: { href: string; children: ReactNode }) => <a href={href} {...r}>{children}</a> }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/use-active-org-id", () => ({ useActiveOrgId: () => "org-1" }));
vi.mock("@/components/layout/org-context", () => ({
  useOrg: () => ({ activeRole: state.role, isPlatformOwner: state.owner, canModule: (m: string) => state.owner || state.modules.includes(m) }),
}));
vi.mock("@/services/vehicles.service", () => ({ listVehicles: vi.fn().mockResolvedValue([{ id: "v1", name: "Hilux", registration_number: "CA 123" }]) }));
vi.mock("@/services/drivers.service", () => ({ listDrivers: vi.fn().mockResolvedValue([{ id: "d1", full_name: "Thandi Driver" }]) }));
vi.mock("@/services/incidents.service", () => ({
  listIncidents: svc.listIncidents,
  getIncidentDetail: svc.getIncidentDetail,
  updateIncident: vi.fn(),
  addIncidentEvent: vi.fn(),
  addIncidentParty: vi.fn(),
  deleteIncidentParty: vi.fn(),
  insertIncidentInjury: vi.fn(),
  updateIncidentInjury: vi.fn(),
  deleteIncidentInjury: vi.fn(),
  uploadIncidentPhoto: vi.fn(),
  signIncidentPhotoUrl: vi.fn(),
}));

const FUTURE = new Date(Date.now() + 40 * 3600_000).toISOString();
const PAST = new Date(Date.now() - 5 * 3600_000).toISOString();

function inc(over: Partial<Incident> = {}): Incident {
  return {
    id: "i1", organisation_id: "org-1", reference_code: "INC-2026-0001", driver_id: "d1", vehicle_id: "v1", trip_id: null, reported_by: "u1",
    occurred_at: new Date(Date.now() - 3600_000).toISOString(), latitude: null, longitude: null, location_accuracy_m: null, location_address: "N1 Cape Town",
    weather_conditions: null, road_surface: null, description: "Rear-ended at lights", vehicle_driveable: true,
    damage_checklist: { front: "ok", rear: "severe", left: "ok", right: "ok", roof: "ok", glass: "damaged", lights: "ok", wheels: "ok", interior: "ok" },
    tow_company: null, tow_truck_reg: null, tow_driver_name: null, passenger_count: 0, any_injury: true, any_fatality: false,
    police_reported: false, police_reported_at_scene: false, police_attended_scene: false, police_report_channel: null, police_station_name: "Cape Town Central",
    police_station_lat: null, police_station_lon: null, police_ref_type: null, police_ref_number: null, police_officer_name: null, police_reported_at: null,
    police_legal_deadline_at: FUTURE, police_nudge_deadline_at: FUTURE, status: "reported", locked_by_admin: false, off_road_from: null, off_road_to: null,
    ...over,
  } as unknown as Incident;
}

function detailFor(i: Incident) {
  return { incident: i, parties: [], photos: [], events: [], injuries: null, financials: null, quotes: null };
}

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

afterEach(cleanup);
beforeEach(() => {
  state.role = "organisation_admin";
  state.owner = false;
  state.modules = ["core"];
  svc.listIncidents.mockReset().mockResolvedValue([inc(), inc({ id: "i2", reference_code: "INC-2026-0002", police_legal_deadline_at: PAST, status: "claim_lodged" })]);
  svc.getIncidentDetail.mockReset().mockImplementation(async (_o: string, _id: string, access: { injuries: boolean }) => ({
    ...detailFor(inc()),
    injuries: access.injuries ? [{ id: "ij1", person_label: "Other driver", person_role: "other_driver", taken_to_hospital: true, hospital_name: "Groote Schuur", short_note: "Neck pain", fatal: false }] : null,
  }));
});

describe("nav visibility", () => {
  const item = MAIN_NAV.find((n) => n.href === "/incidents")!;
  const ctx = (role: AppRole, modules: AppModule[]) => ({ role, isPlatformOwner: false, entitledModules: modules });

  it("is in the fleet group, core module", () => {
    expect(item.group).toBe("fleet");
    expect(item.module).toBe("core");
  });
  it("shows on Starter and Growth for admin, manager, dispatcher, supervisor", () => {
    const starter: AppModule[] = ["core"];
    const growth: AppModule[] = ["core", "maintenance"];
    for (const role of ["organisation_admin", "manager", "dispatcher", "supervisor"] as AppRole[]) {
      expect(isNavItemVisible(item, ctx(role, starter))).toBe(true);
      expect(isNavItemVisible(item, ctx(role, growth))).toBe(true);
    }
    expect(isNavItemVisible(item, { role: null, isPlatformOwner: true, entitledModules: starter })).toBe(true);
  });
  it("drivers never reach the admin shell: /incidents sends them to /driver/incidents", async () => {
    const { readFileSync } = await import("node:fs");
    const layout = readFileSync("app/(dashboard)/incidents/layout.tsx", "utf8");
    expect(layout).toContain('redirect("/driver/incidents")');
    expect(readFileSync("app/(dashboard)/layout.tsx", "utf8")).toContain('redirect("/driver/incidents")');
  });
});

describe("list page", () => {
  it("has status, vehicle, police and search controls; Starter hides follow-up statuses", async () => {
    state.modules = ["core"];
    wrap(<IncidentsListPage />);
    expect(await screen.findAllByText("INC-2026-0001")).not.toHaveLength(0);
    expect(screen.getByLabelText("Status")).toBeInTheDocument();
    expect(screen.getByLabelText("Vehicle")).toBeInTheDocument();
    expect(screen.getByLabelText("Police deadline")).toBeInTheDocument();
    expect(screen.getByPlaceholderText(/reference, driver, reg/i)).toBeInTheDocument();
    const opts = Array.from((screen.getByLabelText("Status") as HTMLSelectElement).options).map((o) => o.text);
    expect(opts).toContain("Police reported");
    expect(opts).not.toContain("Claim lodged");
  });

  it("Growth shows follow-up statuses and Open claims for admin; dispatcher never sees claims", async () => {
    state.modules = ["core", "maintenance"];
    wrap(<IncidentsListPage />);
    await screen.findAllByText("INC-2026-0001");
    expect(Array.from((screen.getByLabelText("Status") as HTMLSelectElement).options).map((o) => o.text)).toContain("Claim lodged");
    expect(screen.getByText("Open claims")).toBeInTheDocument();
    cleanup();
    state.role = "dispatcher";
    wrap(<IncidentsListPage />);
    await screen.findAllByText("INC-2026-0001");
    expect(screen.queryByText("Open claims")).toBeNull();
    expect(screen.getByRole("link", { name: /log incident/i })).toBeInTheDocument();
  });

  it("supervisor cannot log incidents", async () => {
    state.role = "supervisor";
    wrap(<IncidentsListPage />);
    await screen.findAllByText("INC-2026-0001");
    expect(screen.queryByRole("link", { name: /log incident/i })).toBeNull();
    expect(screen.getByText(/view-only access/i)).toBeInTheDocument();
  });

  it("filters and KPI maths", () => {
    const list = [inc(), inc({ id: "i2", reference_code: "INC-2", police_legal_deadline_at: PAST }), inc({ id: "i3", reference_code: "INC-3", police_reported: true, status: "closed", off_road_from: "2020-01-01" })];
    const look = { driverName: () => "Thandi", vehicleReg: () => "CA 123" };
    expect(filterIncidents(list, { ...DEFAULT_FILTERS, police: "overdue" }, look).map((i) => i.id)).toEqual(["i2"]);
    expect(filterIncidents(list, { ...DEFAULT_FILTERS, status: "open" }, look)).toHaveLength(2);
    expect(filterIncidents(list, { ...DEFAULT_FILTERS, search: "thandi" }, look)).toHaveLength(3);
    const k = computeKpis(list, "2026-06-01");
    expect(k).toMatchObject({ open: 2, policeOverdue: 1, offRoad: 1 });
    expect(policeState(list[0]).label).toMatch(/due in/);
    expect(statusFilterOptions(false).map((o) => o.value)).not.toContain("closed_x");
  });
});

describe("detail page and POPIA s26", () => {
  for (const role of ["manager", "dispatcher", "supervisor"]) {
    it(`${role}: injuries are never fetched or rendered, only the flag`, async () => {
      state.role = role;
      state.modules = ["core", "maintenance"];
      wrap(<IncidentDetailPage incidentId="i1" />);
      expect(await screen.findByText("INC-2026-0001")).toBeInTheDocument();
      expect(screen.queryByRole("tab", { name: "Injuries" })).toBeNull();
      expect(screen.queryByTestId("injuries-panel")).toBeNull();
      expect(screen.getByTestId("injury-flag")).toHaveTextContent(/details restricted to admin/i);
      for (const call of svc.getIncidentDetail.mock.calls) expect(call[2].injuries).toBe(false);
      expect(document.body.textContent).not.toMatch(/Groote Schuur|Neck pain/);
    });
  }

  it("organisation_admin: injuries fetched and shown with the POPIA badge", async () => {
    wrap(<IncidentDetailPage incidentId="i1" />);
    await screen.findByText("INC-2026-0001");
    expect(svc.getIncidentDetail.mock.calls[0][2].injuries).toBe(true);
    fireEvent.click(screen.getByRole("tab", { name: "Injuries" }));
    expect(await screen.findByTestId("popia-badge")).toHaveTextContent("POPIA s26: Admin and Owner only");
    expect(screen.getByText(/Groote Schuur/)).toBeInTheDocument();
    expect(screen.getByText("Neck pain")).toBeInTheDocument();
    expect(screen.queryByTestId("injury-flag")).toBeNull();
  });

  it("platform owner also sees injuries", async () => {
    state.role = "";
    state.owner = true;
    wrap(<IncidentDetailPage incidentId="i1" />);
    await screen.findByText("INC-2026-0001");
    expect(svc.getIncidentDetail.mock.calls[0][2].injuries).toBe(true);
    expect(screen.getByRole("tab", { name: "Injuries" })).toBeInTheDocument();
  });

  it("lock toggle: admin and manager yes, dispatcher and supervisor no", async () => {
    for (const [role, shown] of [["organisation_admin", true], ["manager", true], ["dispatcher", false], ["supervisor", false]] as const) {
      state.role = role;
      wrap(<IncidentDetailPage incidentId="i1" />);
      await screen.findByText("INC-2026-0001");
      expect(!!screen.queryByTestId("lock-toggle"), role).toBe(shown);
      cleanup();
    }
  });

  it("supervisor is read-only: no add-note form, no upload, no add person, police fields read-only", async () => {
    state.role = "supervisor";
    wrap(<IncidentDetailPage incidentId="i1" />);
    await screen.findByText("INC-2026-0001");
    expect(screen.getByTestId("readonly-note")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Timeline" }));
    expect(screen.queryByLabelText("Add note")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Photos" }));
    expect(screen.queryByText("Upload photo")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "People" }));
    expect(screen.queryByText("Add person")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Police" }));
    expect(screen.getByTestId("police-readonly")).toBeInTheDocument();
    expect(screen.queryByText("Save police details")).toBeNull();
  });

  it("dispatcher can edit police fields and add notes", async () => {
    state.role = "dispatcher";
    wrap(<IncidentDetailPage incidentId="i1" />);
    await screen.findByText("INC-2026-0001");
    fireEvent.click(screen.getByRole("tab", { name: "Police" }));
    expect(screen.getByText("Save police details")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("tab", { name: "Timeline" }));
    expect(screen.getByLabelText("Add note")).toBeInTheDocument();
  });

  it("follow-up tab: admin/manager only (upgrade card on Starter), never dispatcher or supervisor; damage grid shows", async () => {
    state.modules = ["core"];
    wrap(<IncidentDetailPage incidentId="i1" />);
    await screen.findByText("INC-2026-0001");
    expect(screen.getByRole("tab", { name: "Follow-up" })).toBeInTheDocument();
    expect(screen.getByTestId("damage-grid").children).toHaveLength(9);
    for (const role of ["dispatcher", "supervisor"]) {
      cleanup();
      state.role = role;
      wrap(<IncidentDetailPage incidentId="i1" />);
      await screen.findByText("INC-2026-0001");
      expect(screen.queryByRole("tab", { name: "Follow-up" }), role).toBeNull();
    }
    // detail never loads money itself: the follow-up panel does, behind its own gates
    expect(svc.getIncidentDetail.mock.calls.every((c) => c[2].followup === false)).toBe(true);
  });
});

describe("capabilities", () => {
  it("matrix", () => {
    const cap = (role: string) => officeCapabilities(role, false, incidentAccess(role, false, () => true));
    expect(cap("organisation_admin")).toMatchObject({ edit: true, lock: true, injuries: true, followupStatus: true });
    expect(cap("manager")).toMatchObject({ edit: true, lock: true, injuries: false, followupStatus: true });
    expect(cap("dispatcher")).toMatchObject({ edit: true, lock: false, injuries: false, followupStatus: false });
    expect(cap("supervisor")).toMatchObject({ edit: false, lock: false, injuries: false, readOnly: true });
  });
});

describe("chunk 2 follow-ups", () => {
  it("dock clearance covers focused fields, and drivers get a labelled Incidents entry", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync("app/globals.css", "utf8");
    expect(css).toMatch(/\.driver-tab-clearance :is\([^)]*\) \{\s*scroll-margin-bottom: calc\(66px \+ 12px[^;]*safe-area-inset-bottom/);
    const { DriverIncidentsLink } = await import("@/features/incidents/components/driver-incidents-link");
    render(<DriverIncidentsLink />);
    expect(screen.getByRole("link", { name: /incidents: report an accident/i })).toHaveAttribute("href", "/driver/incidents");
    expect(readFileSync("features/driver-portal/components/driver-today-page.tsx", "utf8")).toContain("<DriverIncidentsLink />");
  });
});
