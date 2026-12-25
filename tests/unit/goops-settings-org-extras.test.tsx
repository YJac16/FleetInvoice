import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DashboardCardPicker } from "@/features/dashboard/components/dashboard-card-picker";
import { CompanyProfileCard, CurrentPlanCard, DriversCompletenessCard, VehiclesCompletenessCard } from "@/features/settings/components/org-profile-extras";
import { companyFromRow, companyPatch, countDriversMissingExpiry, countVehiclesMissingExpiry } from "@/features/settings/lib/completeness";

const svc = vi.hoisted(() => ({
  getOrgCompanyRow: vi.fn(), patchOrgCompany: vi.fn(), getDriverExpiryRows: vi.fn(), getVehicleExpiryRows: vi.fn(),
  getOrganisationSubscription: vi.fn(), listEntitledModules: vi.fn(),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/services/org-company.service", () => svc);
vi.mock("@/services/subscriptions.service", () => ({ getOrganisationSubscription: svc.getOrganisationSubscription, listEntitledModules: svc.listEntitledModules }));

const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
afterEach(cleanup);
beforeEach(() => {
  for (const f of Object.values(svc)) f.mockReset();
  svc.getOrgCompanyRow.mockResolvedValue(null);
  svc.patchOrgCompany.mockResolvedValue(undefined);
});

describe("company profile", () => {
  it("no org_settings row = empty fields; slug is read only", async () => {
    wrap(<CompanyProfileCard organisationId="o" slug="acme-shuttles" />);
    const slug = screen.getByLabelText("Slug") as HTMLInputElement;
    expect(slug.value).toBe("acme-shuttles");
    expect(slug.readOnly).toBe(true);
    await waitFor(() => expect(svc.getOrgCompanyRow).toHaveBeenCalled());
    expect((screen.getByLabelText("Legal name") as HTMLInputElement).value).toBe("");
  });
  it("saves only the six company keys through the patch RPC", async () => {
    svc.getOrgCompanyRow.mockResolvedValue({ company_legal_name: "Acme (Pty) Ltd", company_address_lines: ["1 Main Rd", "Cape Town"] });
    wrap(<CompanyProfileCard organisationId="o" slug="s" />);
    await waitFor(() => expect((screen.getByLabelText("Legal name") as HTMLInputElement).value).toBe("Acme (Pty) Ltd"));
    fireEvent.change(screen.getByLabelText("VAT number"), { target: { value: "4123456789" } });
    fireEvent.click(screen.getByRole("button", { name: "Save company details" }));
    await waitFor(() => expect(svc.patchOrgCompany).toHaveBeenCalled());
    const patch = svc.patchOrgCompany.mock.calls[0][1];
    expect(Object.keys(patch).sort()).toEqual(["company_address_lines", "company_email", "company_legal_name", "company_phone", "company_registration_number", "company_vat_number"]);
    expect(patch).toMatchObject({ company_vat_number: "4123456789", company_address_lines: ["1 Main Rd", "Cape Town"], company_email: null });
  });
  it("row mapping helpers", () => {
    expect(companyFromRow(null).company_legal_name).toBe("");
    expect(companyPatch(companyFromRow({ company_address_lines: [] })).company_address_lines).toBeNull();
  });
});

describe("plan card", () => {
  it("shows No plan when there is no subscription", async () => {
    svc.getOrganisationSubscription.mockResolvedValue(null);
    wrap(<CurrentPlanCard organisationId="o" />);
    expect((await screen.findAllByText("No plan")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: /change|upgrade|switch/i })).toBeNull();
  });
  it("shows plan name, status and modules, read only", async () => {
    svc.getOrganisationSubscription.mockResolvedValue({ status: "active", plans: { name: "Growth" } });
    svc.listEntitledModules.mockResolvedValue(["core", "maintenance"]);
    wrap(<CurrentPlanCard organisationId="o" />);
    expect(await screen.findByText("Growth")).toBeInTheDocument();
    expect(await screen.findByText("Fleet maintenance")).toBeInTheDocument();
  });
});

describe("completeness", () => {
  it("counts and links", async () => {
    svc.getDriverExpiryRows.mockResolvedValue([{ license_expires_on: "2027-01-01", pdp_expires_on: null }, { license_expires_on: "2027-01-01", pdp_expires_on: "2027-01-01" }]);
    svc.getVehicleExpiryRows.mockResolvedValue({
      vehicles: [{ id: "a", operating_permit_expires_on: "2027-01-01", license_disc_expires_on: "2027-01-01" }, { id: "b", operating_permit_expires_on: null, license_disc_expires_on: "2027-01-01" }],
      docs: [{ vehicle_id: "a", doc_type: "insurance", expires_at: "2027-01-01" }],
    });
    wrap(<><DriversCompletenessCard organisationId="o" /><VehiclesCompletenessCard organisationId="o" /></>);
    await waitFor(() => expect(screen.getByTestId("drivers-count")).toHaveTextContent("1 driver is missing a licence or PrDP expiry date"));
    await waitFor(() => expect(screen.getByTestId("vehicles-count")).toHaveTextContent("1 vehicle is missing"));
    expect(screen.getByRole("link", { name: "Open Drivers" })).toHaveAttribute("href", "/drivers");
    expect(screen.getByRole("link", { name: "Open Vehicles" })).toHaveAttribute("href", "/vehicles");
  });
  it("vehicle with no insurance doc counts as missing", () => {
    expect(countVehiclesMissingExpiry([{ id: "a", operating_permit_expires_on: "x", license_disc_expires_on: "x" }], [])).toBe(1);
    expect(countDriversMissingExpiry([])).toBe(0);
  });
  it("each section is a collapsible card", async () => {
    svc.getOrganisationSubscription.mockResolvedValue(null);
    wrap(<CurrentPlanCard organisationId="o" />);
    expect(document.querySelector("details summary")).toBeTruthy();
  });
});

describe("card picker phone layout", () => {
  it("rows wrap on phones: label takes its own line, controls grouped and right-aligned", () => {
    render(<DashboardCardPicker role="manager" initial={["invoice_totals"]} note="n" onSave={() => {}} onReset={() => {}} idPrefix="t" />);
    const row = screen.getAllByTestId("picker-row")[0];
    expect(row.className).toMatch(/flex-wrap/);
    expect(row.className).toMatch(/sm:flex-nowrap/);
    expect(row.querySelector("span")!.className).toMatch(/w-full/);
    expect(screen.getAllByTestId("picker-controls")[0].querySelectorAll("button").length).toBe(2);
  });
});
