import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TripRulesCard, WorkshopsCard } from "@/features/settings/components/trips-maintenance-extras";
import { TRIP_RULES_OFF, cleanRequiredFields, missingTripFields, previewTripNumber, validateTripNumberFormat } from "@/features/settings/lib/trip-rules";

const org = vi.hoisted(() => ({ value: { isPlatformOwner: false, activeRole: "organisation_admin" as string | null } }));
const svc = vi.hoisted(() => ({ getTripRulesState: vi.fn(), getWorkshopsState: vi.fn(), addServiceType: vi.fn(), updateServiceType: vi.fn() }));
const patch = vi.hoisted(() => vi.fn());
const prefer = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/layout/org-context", () => ({ useOrg: () => org.value }));
vi.mock("@/services/org-extras.service", () => svc);
vi.mock("@/services/org-company.service", () => ({ patchOrgCompany: patch }));
vi.mock("@/features/maintenance/actions", () => ({ setSupplierPreferredAction: prefer }));

const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const isOff = (el: Element) => el.getAttribute("aria-disabled") === "true" || (el as HTMLButtonElement).disabled === true;
afterEach(cleanup);
beforeEach(() => {
  for (const f of Object.values(svc)) f.mockReset();
  patch.mockReset().mockResolvedValue(undefined);
  prefer.mockReset().mockResolvedValue({ ok: true, id: "s1" });
  org.value = { isPlatformOwner: false, activeRole: "organisation_admin" };
});

describe("trip rules", () => {
  const on = { flagOn: true, required: ["vehicle", "total_km"] as ("vehicle" | "total_km")[], format: null };
  it("enforces nothing while the flag is off", () => {
    expect(missingTripFields(TRIP_RULES_OFF, {})).toEqual([]);
    expect(missingTripFields({ flagOn: false, required: ["vehicle"], format: null }, { vehicle: "" })).toEqual([]);
  });
  it("lists empty required fields only", () => {
    expect(missingTripFields(on, { vehicle: "", total_km: 0 })).toEqual(["Vehicle", "Kilometres"]);
    expect(missingTripFields(on, { vehicle: "v1", total_km: "12.5" })).toEqual([]);
    expect(missingTripFields(on, { vehicle: " ", total_km: undefined })).toEqual(["Vehicle", "Kilometres"]);
  });
  it("ignores unknown stored field keys", () => {
    expect(cleanRequiredFields(["notes", "flight_number", "price"])).toEqual(["notes"]);
  });
  it("validates and previews the trip number format", () => {
    expect(validateTripNumberFormat("  ")).toEqual({ ok: true, value: null });
    expect(validateTripNumberFormat("TRP-{YYYY}-{SEQ:5}")).toEqual({ ok: true, value: "TRP-{YYYY}-{SEQ:5}" });
    expect(validateTripNumberFormat("TRP-{YYYY}").ok).toBe(false);
    expect(validateTripNumberFormat("{SEQ}{SEQ}").ok).toBe(false);
    expect(validateTripNumberFormat("T-{WEEK}-{SEQ}").ok).toBe(false);
    expect(validateTripNumberFormat("T<{SEQ}>").ok).toBe(false);
    expect(previewTripNumber("TRP-{YYYY}{MM}-{SEQ:5}", new Date("2026-03-05T10:00:00Z"), 42)).toBe("TRP-202603-00042");
  });
});

describe("Trip rules card", () => {
  it("flag off: locked with a note", async () => {
    svc.getTripRulesState.mockResolvedValue({ flagOn: false, required: [], format: null });
    wrap(<TripRulesCard organisationId="o" />);
    await screen.findByTestId("trip-rules-disabled-note");
    const sw = screen.getByTestId("trip-fields-list").querySelectorAll("[role=switch]");
    expect(sw.length).toBe(4);
    for (const s of sw) expect(isOff(s)).toBe(true);
    expect(isOff(screen.getByRole("button", { name: "Save format" }))).toBe(true);
  });
  it("flag on: saves required fields and a valid format through the patch RPC; rejects a bad one", async () => {
    svc.getTripRulesState.mockResolvedValue({ flagOn: true, required: ["notes"], format: null });
    wrap(<TripRulesCard organisationId="o" />);
    const veh = await screen.findByRole("switch", { name: "Vehicle" });
    await waitFor(() => expect(isOff(veh)).toBe(false));
    fireEvent.click(veh);
    await waitFor(() => expect(patch).toHaveBeenCalledWith("o", { trip_required_fields: ["vehicle", "notes"] }));
    const input = screen.getByLabelText("Trip number format");
    fireEvent.change(input, { target: { value: "TRP-{YYYY}" } });
    expect(isOff(screen.getByRole("button", { name: "Save format" }))).toBe(true);
    fireEvent.change(input, { target: { value: "TRP-{YYYY}-{SEQ:4}" } });
    expect(screen.getByTestId("trip-format-hint").textContent).toMatch(/Example: TRP-\d{4}-0042/);
    fireEvent.click(screen.getByRole("button", { name: "Save format" }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith("o", { trip_number_format: "TRP-{YYYY}-{SEQ:4}" }));
  });
});

describe("Workshops card", () => {
  const state = (flagOn: boolean) => ({
    flagOn,
    serviceTypes: [{ id: "t1", name: "Oil and filter", active: true, sort_order: 10 }],
    suppliers: [{ id: "s1", name: "Fast Fit", active: true, preferred: false }],
  });
  it("flag off: locked with a note, no writes", async () => {
    svc.getWorkshopsState.mockResolvedValue(state(false));
    wrap(<WorkshopsCard organisationId="o" />);
    await screen.findByTestId("workshops-disabled-note");
    expect(isOff(screen.getByRole("switch", { name: "Fast Fit" }))).toBe(true);
    expect(isOff(screen.getByRole("button", { name: "Add service type" }))).toBe(true);
    expect(prefer).not.toHaveBeenCalled();
  });
  it("flag on: marks a supplier preferred and adds a service type (duplicates refused)", async () => {
    svc.getWorkshopsState.mockResolvedValue(state(true));
    svc.addServiceType.mockResolvedValue(undefined);
    wrap(<WorkshopsCard organisationId="o" />);
    const sw = await screen.findByRole("switch", { name: "Fast Fit" });
    await waitFor(() => expect(isOff(sw)).toBe(false));
    fireEvent.click(sw);
    await waitFor(() => expect(prefer).toHaveBeenCalledWith("s1", true));
    const add = screen.getByRole("button", { name: "Add service type" });
    fireEvent.change(screen.getByLabelText("New service type"), { target: { value: "oil and filter" } });
    fireEvent.click(add);
    await new Promise((r) => setTimeout(r, 20));
    expect(svc.addServiceType).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("New service type"), { target: { value: " Brake pads " } });
    fireEvent.click(add);
    await waitFor(() => expect(svc.addServiceType).toHaveBeenCalledWith("o", "Brake pads", 20));
  });
});
