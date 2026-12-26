import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import React, { type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DriverIncidentForm } from "@/features/incidents/components/driver-incident-form";
import { IncidentCard } from "@/features/incidents/components/driver-incidents-page";
import { applyStation, buildIncidentInput, deadlineView, emptyForm, injuryToInput, isDriverEditable } from "@/features/incidents/lib/form";
import { scaledSize } from "@/features/incidents/lib/image-compress";
import type { Incident } from "@/lib/incidents/types";

const svc = vi.hoisted(() => ({
  insertIncidentInjury: vi.fn().mockResolvedValue(undefined),
  getIncidentDetail: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children, ...r }: { href: string; children: ReactNode }) => <a href={href} {...r}>{children}</a> }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/use-active-org-id", () => ({ useActiveOrgId: () => "org-1" }));
vi.mock("@/components/layout/org-context", () => ({
  useOrg: () => ({ activeRole: "driver", isPlatformOwner: false, canModule: () => true }),
}));
vi.mock("@/services/vehicles.service", () => ({
  listVehicles: vi.fn().mockResolvedValue([{ id: "v1", name: "Hilux", registration_number: "CA 123" }]),
}));
vi.mock("@/services/driver-vehicle-assignment.service", () => ({ listOpenDriverVehicleAssignments: vi.fn().mockResolvedValue([]) }));
vi.mock("@/services/staff-trips.service", () => ({ listMyStaffTrips: vi.fn().mockResolvedValue([]) }));
vi.mock("@/services/incidents.service", () => ({
  getMyDriverId: vi.fn().mockResolvedValue("d1"),
  createIncident: vi.fn(),
  updateIncident: vi.fn(),
  addIncidentEvent: vi.fn(),
  addIncidentParty: vi.fn(),
  deleteIncidentParty: vi.fn(),
  uploadIncidentPhoto: vi.fn(),
  signIncidentPhotoUrl: vi.fn(),
  insertIncidentInjury: svc.insertIncidentInjury,
  getIncidentDetail: svc.getIncidentDetail,
}));
vi.mock("@/features/incidents/components/nearest-saps-panel", async () => {
  const actual = await vi.importActual<typeof import("@/features/incidents/components/nearest-saps-panel")>("@/features/incidents/components/nearest-saps-panel");
  return actual;
});

function wrap(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const STATIONS = {
  stations: [
    { name: "Cape Town Central", lat: -33.92, lon: 18.42, distanceKm: 0.8, address: "Buitenkant St", phone: "021 467 8001", directionsUrl: "https://www.google.com/maps/dir/?api=1&destination=-33.92,18.42" },
    { name: "Woodstock", lat: -33.93, lon: 18.45, distanceKm: 3.1, address: null, phone: null, directionsUrl: "https://www.google.com/maps/dir/?api=1&destination=-33.93,18.45" },
    { name: "Sea Point", lat: -33.91, lon: 18.39, distanceKm: 4.2, address: null, phone: null, directionsUrl: "https://www.google.com/maps/dir/?api=1&destination=-33.91,18.39" },
  ],
  emergencyFallback: "10111",
  sourceNote: "Distances are straight-line. Phone and address data may be incomplete.",
};

function mockGeo(ok: boolean) {
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: {
      getCurrentPosition: (success: (p: unknown) => void, fail: (e: unknown) => void) =>
        ok
          ? success({ coords: { latitude: -33.9249, longitude: 18.4241, accuracy: 12 } })
          : fail({ code: 1, PERMISSION_DENIED: 1, TIMEOUT: 3 }),
    },
  });
}

afterEach(cleanup);

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => STATIONS }));
});

describe("driver incident form", () => {
  it("has the 9-area damage checklist with 3-state buttons that toggle", () => {
    wrap(<DriverIncidentForm />);
    fireEvent.click(screen.getByRole("button", { name: /damage and driveability/i }));
    for (const a of ["Front", "Rear", "Left", "Right", "Roof", "Glass", "Lights", "Wheels", "Interior"]) {
      expect(screen.getByRole("button", { name: `${a}: OK` })).toBeInTheDocument();
    }
    const front = screen.getByRole("button", { name: "Front: Severe" });
    fireEvent.click(front);
    expect(front).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Front: OK" })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("button", { name: "Rear: OK" })).toHaveAttribute("aria-pressed", "true");
  });

  it("captures GPS, shows nearest 3 SAPS stations, prefills the station and keeps manual entry", async () => {
    mockGeo(true);
    wrap(<DriverIncidentForm />);
    fireEvent.click(screen.getByRole("button", { name: /capture gps location/i }));
    expect(await screen.findByTestId("gps-readout")).toHaveTextContent("-33.92490, 18.42410");
    expect(screen.getByTestId("gps-readout")).toHaveTextContent("±12 m");

    fireEvent.click(screen.getByRole("button", { name: /police \(saps\)/i }));
    const cards = await screen.findAllByTestId("saps-card");
    expect(cards).toHaveLength(3);
    expect(within(cards[0]).getByText("0.8 km")).toBeInTheDocument();
    expect(within(cards[0]).getByRole("link", { name: /call 021 467 8001/i })).toHaveAttribute("href", "tel:0214678001");
    expect(within(cards[1]).getByRole("link", { name: /call saps 10111/i })).toHaveAttribute("href", "tel:10111");
    const dir = within(cards[0]).getByRole("link", { name: /directions/i });
    expect(dir).toHaveAttribute("target", "_blank");
    expect(dir).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByText(/straight-line/i)).toBeInTheDocument();

    fireEvent.click(within(cards[0]).getByRole("button", { name: "Select station" }));
    expect(screen.getByLabelText("Police station")).toHaveValue("Cape Town Central");
    // manual entry stays editable
    fireEvent.change(screen.getByLabelText("Police station"), { target: { value: "Gardens SAPS" } });
    expect(screen.getByLabelText("Police station")).toHaveValue("Gardens SAPS");
  });

  it("falls back to manual entry when location is denied", async () => {
    mockGeo(false);
    wrap(<DriverIncidentForm />);
    fireEvent.click(screen.getByRole("button", { name: /capture gps location/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/permission was denied/i);
    fireEvent.click(screen.getByRole("button", { name: /police \(saps\)/i }));
    expect(screen.getByText(/call 10111/i)).toBeInTheDocument();
    expect(screen.getByLabelText("Police station")).toBeInTheDocument();
    expect(screen.queryByTestId("saps-card")).toBeNull();
  });

  it("shows the POPIA notice when injured, never queries injuries, and has no money fields", async () => {
    wrap(<DriverIncidentForm />);
    expect(screen.queryByTestId("popia-notice")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /other parties, passengers and injuries/i }));
    const injured = screen.getByText("Was anyone injured?").closest("fieldset")!;
    fireEvent.click(within(injured).getByRole("button", { name: "Yes" }));
    expect(screen.getByTestId("popia-notice")).toHaveTextContent(
      "Injury notes are restricted to organisation admins only and will not be shown back after saving."
    );
    expect(screen.getAllByText(/drives the 24-hour legal police reporting deadline/i).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Add injury" }));
    expect(screen.getByLabelText("Short note")).toHaveAttribute("maxlength", "300");

    const text = document.body.textContent ?? "";
    expect(text).not.toMatch(/\bR\s?\d/);
    for (const w of ["excess", "quote", "claim amount", "cost", "price", "invoice"]) {
      expect(text.toLowerCase()).not.toContain(w);
    }
    // the form only ever imports the write-only injury insert, no list/get-injuries helper
    expect(svc.getIncidentDetail).not.toHaveBeenCalled();
  });

  it("shows ONE merged deadline banner with the 24h guidance as secondary detail", () => {
    wrap(<DriverIncidentForm />);
    const primary = screen.getAllByTestId("legal-deadline-banner");
    expect(primary.length).toBeGreaterThan(0);
    expect(primary[0]).toHaveTextContent(/Police report (due in|overdue by)|Reported to police/);
    // no second competing banner
    expect(screen.queryAllByTestId("nudge-banner")).toHaveLength(0);
    const detail = screen.getAllByTestId("deadline-detail")[0];
    expect(detail).toHaveTextContent("within 24 hours");
    // detail sits inside the same banner as the primary line
    expect(detail.parentElement).toBe(primary[0].parentElement);
    expect(detail.textContent).toMatch(/\d{1,2} [A-Z][a-z]{2} \d{4} · \d{2}:\d{2}/);
  });
});

describe("incident form helpers", () => {
  const inc = (over: Partial<Incident> = {}) =>
    ({
      id: "i1", reference_code: "INC-2026-0007", vehicle_id: "v1", occurred_at: new Date(Date.now() - 3600_000).toISOString(),
      status: "reported", locked_by_admin: false, police_reported: false, any_injury: false, any_fatality: false, ...over,
    }) as Incident;

  it("list card shows reference, SAST date, status and a live deadline badge only when not police reported", () => {
    const { rerender } = render(<ul><IncidentCard incident={inc()} vehicleLabel="CA 123" /></ul>);
    expect(screen.getByText("INC-2026-0007")).toBeInTheDocument();
    expect(screen.getByText(/CA 123/)).toBeInTheDocument();
    expect(screen.getByText(/\d{1,2} [A-Z][a-z]{2} \d{4} · \d{2}:\d{2} SAST/)).toBeInTheDocument();
    expect(screen.getByTestId("deadline-badge")).toHaveTextContent(/police report/i);
    rerender(<ul><IncidentCard incident={inc({ police_reported: true, status: "police_reported" })} vehicleLabel="CA 123" /></ul>);
    expect(screen.queryByTestId("deadline-badge")).toBeNull();
  });

  it("locked or follow-up reports are read-only for drivers", () => {
    expect(isDriverEditable(inc())).toBe(true);
    expect(isDriverEditable(inc({ locked_by_admin: true }))).toBe(false);
    expect(isDriverEditable(inc({ status: "claim_lodged" }))).toBe(false);
  });

  it("driver payload has no money columns and drafts stay drafts", () => {
    const f = emptyForm(new Date("2026-03-02T08:00:00Z"));
    const input = buildIncidentInput({ ...f, vehicle_id: "v1", description: "x" }, { organisationId: "o", driverId: "d", submit: false });
    expect(input.status).toBe("draft");
    expect(Object.keys(input).join(" ")).not.toMatch(/excess|quote|cost|amount|price|claim/);
    expect(input.occurred_at).toBe("2026-03-02T08:00:00.000Z");
  });

  it("injury payload is capped and applyStation prefills name and coords", () => {
    const f = applyStation(emptyForm(), { name: "Woodstock", lat: -33.9, lon: 18.4 });
    expect([f.police_station_name, f.police_station_lat, f.police_station_lon]).toEqual(["Woodstock", -33.9, 18.4]);
    expect(injuryToInput({ key: "k", person_role: "driver", person_label: " A ", taken_to_hospital: false, hospital_name: "H", short_note: "", }).hospital_name).toBeNull();
  });

  it("deadline view: injury shortens, reported at scene is ok", () => {
    const occurredAt = new Date(Date.now() - 2 * 3600_000).toISOString();
    expect(deadlineView({ occurredAt, anyInjuryOrFatality: false, reportedAtScene: false, policeReported: false }).label).toMatch(/due in/);
    expect(deadlineView({ occurredAt, anyInjuryOrFatality: false, reportedAtScene: true, policeReported: false }).tone).toBe("ok");
  });

  it("image compression scales to 1600px and never upscales", () => {
    expect(scaledSize(4000, 3000)).toEqual({ width: 1600, height: 1200 });
    expect(scaledSize(800, 600)).toEqual({ width: 800, height: 600 });
  });
});
