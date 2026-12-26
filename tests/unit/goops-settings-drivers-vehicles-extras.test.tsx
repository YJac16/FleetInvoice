import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CustomFieldsPanel } from "@/features/settings/components/custom-fields-panel";
import { CustomFieldsCard, RequiredDocsCard } from "@/features/settings/components/drivers-vehicles-extras";
import { defsForEntity, parseOptions, validateFieldDef, validateFieldValue, type CustomFieldDef } from "@/features/settings/lib/custom-fields";
import { findMissingRequiredDocs, requiredDocTypes } from "@/features/settings/lib/required-docs";

const org = vi.hoisted(() => ({ value: { isPlatformOwner: false, activeRole: "organisation_admin" as string | null } }));
const svc = vi.hoisted(() => ({
  getRequiredDocsState: vi.fn(), saveRequiredDoc: vi.fn(), getCustomFieldsState: vi.fn(), addVehicleCategory: vi.fn(), updateVehicleCategory: vi.fn(),
  addCustomFieldDef: vi.fn(), updateCustomFieldDef: vi.fn(), getCustomFieldsRuntime: vi.fn(), saveCustomFieldValues: vi.fn(), setVehicleCategory: vi.fn(),
}));
const patch = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/layout/org-context", () => ({ useOrg: () => org.value }));
vi.mock("@/services/org-extras.service", () => svc);
vi.mock("@/services/org-company.service", () => ({ patchOrgCompany: patch }));

const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
afterEach(cleanup);
beforeEach(() => {
  for (const f of Object.values(svc)) f.mockReset();
  patch.mockReset().mockResolvedValue(undefined);
  org.value = { isPlatformOwner: false, activeRole: "organisation_admin" };
});

const isOff = (el: Element) => el.getAttribute("aria-disabled") === "true" || (el as HTMLButtonElement).disabled === true;

const field = (extra: Partial<CustomFieldDef> = {}): CustomFieldDef => ({ id: "f1", entity: "vehicle", label: "Fleet no", field_type: "text", options: null, required: false, sort_order: 10, active: true, ...extra });

describe("required documents rules", () => {
  const drivers = [{ id: "d1", name: "Ann" }, { id: "d2", name: "Ben" }];
  const doc = (driver_id: string, doc_type: string, extra = {}) => ({ driver_id, doc_type, is_current: true, deleted_at: null, review_status: "accepted", ...extra });
  it("an empty checklist flags nothing", () => {
    expect(findMissingRequiredDocs(drivers, [], [])).toEqual([]);
    expect(findMissingRequiredDocs(drivers, [], [{ doc_type: "prdp", required: false }])).toEqual([]);
  });
  it("flags drivers without an accepted current copy", () => {
    const req = [{ doc_type: "driver_licence", required: true }, { doc_type: "prdp", required: true }];
    const docs = [doc("d1", "driver_licence"), doc("d1", "prdp"), doc("d2", "driver_licence", { review_status: "pending_review" }), doc("d2", "prdp", { is_current: false })];
    expect(findMissingRequiredDocs(drivers, docs, req).map((m) => `${m.driverName}:${m.docType}`)).toEqual(["Ben:driver_licence", "Ben:prdp"]);
    expect(requiredDocTypes(req)).toEqual(["driver_licence", "prdp"]);
  });
});

describe("custom field rules", () => {
  it("parses and validates definitions", () => {
    expect(parseOptions("Red, blue\nRed,  Green ")).toEqual(["Red", "blue", "Green"]);
    expect(validateFieldDef({ label: " ", field_type: "text", optionsText: "" }).ok).toBe(false);
    expect(validateFieldDef({ label: "Colour", field_type: "select", optionsText: "Red" }).ok).toBe(false);
    expect(validateFieldDef({ label: "Colour", field_type: "select", optionsText: "Red, Blue" })).toMatchObject({ ok: true, options: ["Red", "Blue"] });
  });
  it("validates values by type and required", () => {
    expect(validateFieldValue(field({ required: true }), " ")).toMatch(/required/);
    expect(validateFieldValue(field({ field_type: "number" }), "12.5")).toBeNull();
    expect(validateFieldValue(field({ field_type: "number" }), "abc")).toMatch(/number/);
    expect(validateFieldValue(field({ field_type: "date" }), "2026-02-30x")).toMatch(/date/);
    expect(validateFieldValue(field({ field_type: "select", options: ["A", "B"] }), "C")).toMatch(/choose/);
    expect(validateFieldValue(field({ field_type: "checkbox", required: true }), "")).toBeNull();
  });
  it("shows only active definitions of the entity, in order", () => {
    const defs = [field({ id: "a", sort_order: 20, label: "B" }), field({ id: "b", sort_order: 10, label: "A" }), field({ id: "c", active: false }), field({ id: "d", entity: "driver" })];
    expect(defsForEntity(defs, "vehicle").map((d) => d.id)).toEqual(["b", "a"]);
  });
});

describe("Required driver documents card", () => {
  it("flag off: locked with a note and writes nothing", async () => {
    svc.getRequiredDocsState.mockResolvedValue({ flagOn: false, rows: [] });
    wrap(<RequiredDocsCard organisationId="o" />);
    await screen.findByTestId("required-docs-disabled-note");
    const switches = screen.getByTestId("required-docs-list").querySelectorAll("[role=switch]");
    expect(switches.length).toBe(2);
    for (const sw of switches) expect(isOff(sw)).toBe(true);
    expect(svc.saveRequiredDoc).not.toHaveBeenCalled();
  });
  it("flag on: an admin can tick a document, the flag stays platform-owner only", async () => {
    svc.getRequiredDocsState.mockResolvedValue({ flagOn: true, rows: [] });
    svc.saveRequiredDoc.mockResolvedValue(undefined);
    wrap(<RequiredDocsCard organisationId="o" />);
    const sw = await screen.findByRole("switch", { name: "Driver licence" });
    await waitFor(() => expect(isOff(sw)).toBe(false));
    fireEvent.click(sw);
    await waitFor(() => expect(svc.saveRequiredDoc).toHaveBeenCalledWith("o", "driver_licence", true));
    expect(isOff(screen.getByRole("switch", { name: "Required documents checklist" }))).toBe(true);
  });
  it("platform owner switches the flag through the patch RPC", async () => {
    org.value = { isPlatformOwner: true, activeRole: null };
    svc.getRequiredDocsState.mockResolvedValue({ flagOn: false, rows: [] });
    wrap(<RequiredDocsCard organisationId="o" />);
    const sw = await screen.findByRole("switch", { name: "Required documents checklist" });
    await waitFor(() => expect(isOff(sw)).toBe(false));
    fireEvent.click(sw);
    await waitFor(() => expect(patch).toHaveBeenCalledWith("o", { feature_required_driver_docs: true }));
  });
});

describe("Vehicle categories and custom fields card", () => {
  it("flag off: everything locked with a note", async () => {
    svc.getCustomFieldsState.mockResolvedValue({ flagOn: false, categories: [], defs: [] });
    wrap(<CustomFieldsCard organisationId="o" />);
    await screen.findByTestId("custom-fields-disabled-note");
    expect((screen.getByRole("button", { name: "Add category" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Add field" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("flag on: adds a category and a field, rejecting duplicates and bad choice lists", async () => {
    svc.getCustomFieldsState.mockResolvedValue({ flagOn: true, categories: [{ id: "c1", name: "Bus", active: true }], defs: [] });
    svc.addVehicleCategory.mockResolvedValue(undefined);
    svc.addCustomFieldDef.mockResolvedValue(undefined);
    wrap(<CustomFieldsCard organisationId="o" />);
    const add = await screen.findByRole("button", { name: "Add category" });
    await waitFor(() => expect(isOff(add)).toBe(false));
    fireEvent.change(screen.getByLabelText("New category"), { target: { value: "bus" } });
    fireEvent.click(add);
    await new Promise((r) => setTimeout(r, 20));
    expect(svc.addVehicleCategory).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("New category"), { target: { value: "  Minibus " } });
    fireEvent.click(add);
    await waitFor(() => expect(svc.addVehicleCategory).toHaveBeenCalledWith("o", "Minibus"));
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "Fleet no" } });
    fireEvent.click(screen.getByRole("button", { name: "Add field" }));
    await waitFor(() => expect(svc.addCustomFieldDef).toHaveBeenCalledWith("o", expect.objectContaining({ entity: "vehicle", label: "Fleet no", field_type: "text", options: null, required: false })));
  });
});

describe("Custom fields panel on Drivers, Vehicles and Trips", () => {
  it("renders nothing while the flag is off", async () => {
    svc.getCustomFieldsRuntime.mockResolvedValue({ flagOn: false, defs: [], values: {}, categories: [], categoryId: null });
    const { container } = wrap(<CustomFieldsPanel organisationId="o" entity="vehicle" entityId="v1" />);
    await waitFor(() => expect(svc.getCustomFieldsRuntime).toHaveBeenCalled());
    expect(container.innerHTML).toBe("");
  });
  it("on: saves values and the vehicle category; required blank blocks the save", async () => {
    svc.getCustomFieldsRuntime.mockResolvedValue({
      flagOn: true, defs: [field({ required: true })], values: {}, categories: [{ id: "c1", name: "Bus", active: true }], categoryId: null,
    });
    svc.saveCustomFieldValues.mockResolvedValue(undefined);
    svc.setVehicleCategory.mockResolvedValue(undefined);
    wrap(<CustomFieldsPanel organisationId="o" entity="vehicle" entityId="v1" />);
    const save = await screen.findByRole("button", { name: "Save" });
    fireEvent.click(save);
    await new Promise((r) => setTimeout(r, 20));
    expect(svc.saveCustomFieldValues).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/Fleet no/), { target: { value: "FN-7" } });
    fireEvent.change(screen.getByLabelText("Category"), { target: { value: "c1" } });
    fireEvent.click(save);
    await waitFor(() => expect(svc.saveCustomFieldValues).toHaveBeenCalledWith("o", "v1", { f1: "FN-7" }));
    expect(svc.setVehicleCategory).toHaveBeenCalledWith("o", "v1", "c1");
  });
  it("non-admins see values read only with no save button", async () => {
    org.value = { isPlatformOwner: false, activeRole: "manager" };
    svc.getCustomFieldsRuntime.mockResolvedValue({ flagOn: true, defs: [field({ entity: "driver" })], values: { f1: "X" }, categories: [], categoryId: null });
    wrap(<CustomFieldsPanel organisationId="o" entity="driver" entityId="d1" />);
    const input = (await screen.findByLabelText(/Fleet no/)) as HTMLInputElement;
    expect(input.disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });
});
