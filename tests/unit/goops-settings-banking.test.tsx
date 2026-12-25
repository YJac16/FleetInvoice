// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { canReadInvoiceBanking, mergeOrgSettings, stripBanking } from "@/features/settings/lib/org-settings-merge";
import { invoicePrintSavePayload, maskAccountNumber } from "@/features/settings/lib/invoice-print-settings-form";
import { resolveInvoicePrintSettings } from "@/features/invoices/lib/invoice-print-settings";

const rpc = vi.fn();
const orgRow = { id: "o1", name: "Org", slug: "org", logo_url: null, settings: { invoice: { supplier: { name: "S" }, banking: { bank: "LEAK" } }, invoice_print: { banking: { bank: "LEAK" }, owners: { yaseen: { banking: { bank: "LEAK" }, name: "Y" } } } } };
vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({
    rpc,
    from: () => ({ select: () => ({ eq: () => ({ is: () => ({ maybeSingle: () => Promise.resolve({ data: orgRow, error: null }) }) }) }) }),
  }),
}));

import { getOrganisationWithBanking, updateInvoiceBanking, updateOrgLogo, updateOrgProfile, updateInvoicePrint } from "@/services/organisations.service";

beforeEach(() => rpc.mockReset());
afterEach(cleanup);

const BANK = { bank: "FNB", account_name: "Acme", account_number: "1234567890", branch_code: "250655", account_type: "Cheque" };

describe("safe banking read path", () => {
  it("only platform owner, organisation_admin and manager read banking", () => {
    expect(canReadInvoiceBanking("organisation_admin", false)).toBe(true);
    expect(canReadInvoiceBanking("manager", false)).toBe(true);
    expect(canReadInvoiceBanking("dispatcher", false)).toBe(false);
    expect(canReadInvoiceBanking("supervisor", false)).toBe(false);
    expect(canReadInvoiceBanking("driver", false)).toBe(false);
    expect(canReadInvoiceBanking("company_manager", false)).toBe(false);
    expect(canReadInvoiceBanking(null, true)).toBe(true);
  });

  it("merges the RPC settings over the row; print helpers then show banking", async () => {
    rpc.mockResolvedValue({ data: { invoice_print: { banking: BANK } }, error: null });
    const org = await getOrganisationWithBanking("o1", true);
    expect(rpc).toHaveBeenCalledWith("settings_get_org_settings", { p_organisation_id: "o1" });
    const print = resolveInvoicePrintSettings({ name: "Org", settings: org!.settings as Record<string, unknown> }, null);
    expect(print.banking?.bank).toBe("FNB");
  });

  it("never calls the RPC for other roles, and never falls back to organisations.settings banking", async () => {
    const org = await getOrganisationWithBanking("o1", false);
    expect(rpc).not.toHaveBeenCalled();
    expect(JSON.stringify(org!.settings)).not.toContain("LEAK");
  });

  it("RPC NULL or error means no bank details (no fallback)", async () => {
    for (const r of [{ data: null, error: null }, { data: null, error: { message: "x" } }]) {
      rpc.mockResolvedValue(r);
      const org = await getOrganisationWithBanking("o1", true);
      const print = resolveInvoicePrintSettings({ name: "Org", settings: org!.settings as Record<string, unknown> }, null);
      expect(print.banking?.bank).toBeUndefined();
      expect(JSON.stringify(org!.settings)).not.toContain("LEAK");
    }
  });

  it("strip/merge keep non-banking keys", () => {
    expect((stripBanking(orgRow.settings).invoice_print as Record<string, unknown>).owners).toEqual({ yaseen: { name: "Y" } });
    expect(mergeOrgSettings({ a: 1 }, { b: 2 })).toEqual({ a: 1, b: 2 });
  });
});

describe("safe save path", () => {
  it("calls the 00118 RPCs with the right argument names", async () => {
    rpc.mockResolvedValue({ error: null });
    await updateOrgProfile("o1", "New");
    await updateOrgLogo("o1", null);
    await updateInvoicePrint("o1", { vehicle_reg: "X" }, { name: "S" });
    await updateInvoiceBanking("o1", {});
    expect(rpc.mock.calls).toEqual([
      ["settings_update_org_profile", { p_organisation_id: "o1", p_name: "New" }],
      ["settings_update_org_logo", { p_organisation_id: "o1", p_logo_url: null }],
      ["settings_update_invoice_print", { p_organisation_id: "o1", p_invoice_print: { vehicle_reg: "X" }, p_supplier: { name: "S" } }],
      ["settings_update_invoice_banking", { p_organisation_id: "o1", p_banking: {}, p_owner_tag: null }],
    ]);
  });

  it("splits the form: invoice_print has no banking (owners kept), banking separate", () => {
    const values = { supplier_name: "S", supplier_address: "1 Road", supplier_phone: "", supplier_email: "", ...BANK, contact_name: "C", contact_phone: "", contact_email: "", vehicle_reg: "", driver_label: "" };
    const p = invoicePrintSavePayload(values, { invoice_print: { owners: { fadia: { name: "F", banking: { bank: "OWN" } } } } });
    expect(JSON.stringify(p.invoicePrint)).not.toMatch(/banking|1234567890|OWN/);
    expect((p.invoicePrint.owners as Record<string, unknown>).fadia).toEqual({ name: "F" });
    expect(p.banking).toMatchObject({ bank: "FNB", account_number: "1234567890" });
    expect(p.supplier).toMatchObject({ name: "S", address_lines: ["1 Road"] });
  });

  it("masks the account number", () => {
    expect(maskAccountNumber("1234567890")).toBe("**** 7890");
    expect(maskAccountNumber("")).toBe("");
  });
});

let canManage = true;
vi.mock("@/components/layout/org-context", () => ({
  useOrg: () => ({ can: (p: string) => (p === "settings:manage" ? canManage : true), activeRole: canManage ? "organisation_admin" : "manager", isPlatformOwner: false, activeOrganisationId: "o1", profile: { id: "u1" }, canModule: () => true }),
}));
vi.mock("@/hooks/use-active-org-id", () => ({ useActiveOrgId: () => "o1" }));
vi.mock("@/features/profile/components/profile-page", () => ({ ProfilePage: () => <div>PROFILE FORM</div> }));
vi.mock("@/features/notifications/components/notification-preferences", () => ({ NotificationPreferences: () => <div>NP</div>, NotificationSection: () => null }));
vi.mock("@/features/settings/components/invoice-print-preview", () => ({ InvoicePrintPreview: () => null }));
vi.mock("@/features/settings/components/service-locations-settings", () => ({ ServiceLocationsSettings: () => null }));

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SettingsPage } from "@/features/settings/components/settings-page";

const wrap = () => render(<QueryClientProvider client={new QueryClient()}><SettingsPage /></QueryClientProvider>);

describe("Settings shell", () => {
  it("manager (no settings:manage) lands on My account with no Organisation tab and no access-denied", () => {
    canManage = false;
    wrap();
    expect(screen.getByText("PROFILE FORM")).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Organisation" })).toBeNull();
    expect(screen.queryByText(/access denied/i)).toBeNull();
  });

  it("organisation admin gets both tabs, Organisation first, and can switch", () => {
    canManage = true;
    wrap();
    const tabs = screen.getAllByRole("tab").map((t) => t.textContent);
    expect(tabs).toEqual(["Organisation", "My account"]);
    expect(screen.getByRole("tab", { name: "Organisation" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByRole("tab", { name: "My account" }));
    expect(screen.getByText("PROFILE FORM")).toBeTruthy();
  });
});
