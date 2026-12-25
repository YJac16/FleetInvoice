// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  bankFromSettings,
  bankingPayload,
  footerPatch,
  termsPatch,
  validateBank,
  validateFooter,
  validateTerms,
  EMPTY_BANK,
} from "@/features/settings/lib/invoices-section";
import { invoicePrintSavePayload } from "@/features/settings/lib/invoice-print-settings-form";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("@/features/settings/components/invoice-print-preview", () => ({
  InvoicePrintPreview: ({ values }: { values: { account_number: string } }) => <div data-testid="preview-number">{values.account_number}</div>,
}));
const updateInvoiceBanking = vi.fn(async () => {});
const updateInvoicePrint = vi.fn(async () => {});
vi.mock("@/services/organisations.service", () => ({
  updateInvoiceBanking: (...a: unknown[]) => (updateInvoiceBanking as (...x: unknown[]) => unknown)(...a),
  updateInvoicePrint: (...a: unknown[]) => (updateInvoicePrint as (...x: unknown[]) => unknown)(...a),
}));
const patchOrgCompany = vi.fn<(id: string, patch: Record<string, unknown>) => Promise<void>>(async () => {});
vi.mock("@/services/org-company.service", () => ({
  getOrgInvoiceLocksRow: vi.fn(async () => ({ invoice_numbering_enabled: false, invoice_vat_enabled: false, invoice_vat_rate: 15, invoice_vat_inclusive: true, week_starts_on: 1, pay_run_cutoff_dow: null })),
  getOrgInvoiceTextRow: vi.fn(async () => ({ invoice_footer_text: "Thanks", invoice_payment_terms_days: 30, invoice_payment_terms_text: "Net 30" })),
  patchOrgCompany: (id: string, patch: Record<string, unknown>) => patchOrgCompany(id, patch),
}));
vi.mock("@/services/org-logo.service", () => ({ uploadOrganisationLogo: vi.fn(), removeOrganisationLogo: vi.fn() }));

import { InvoicesSection } from "@/features/settings/components/invoices-section";

const BANK = { bank: "FNB", account_name: "Acme", account_number: "1234567890", branch_code: "250655", account_type: "Cheque" };
const org = {
  id: "o1",
  name: "Org",
  slug: "org",
  logo_url: null,
  settings: {
    invoice: { supplier: { name: "Acme Hauliers", address_lines: ["1 Road"] } },
    invoice_print: { banking: BANK, contact: { name: "Sam" }, owners: { yaseen: { name: "Y", banking: { ...BANK, account_number: "9999111122" } } }, extra_key: "kept" },
  },
} as never;

const wrap = (canEdit = true) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <InvoicesSection organisation={org} organisationId="o1" canEdit={canEdit} />
    </QueryClientProvider>
  );

beforeEach(() => {
  updateInvoiceBanking.mockClear();
  updateInvoicePrint.mockClear();
  patchOrgCompany.mockClear();
});
afterEach(cleanup);

describe("invoices section helpers", () => {
  it("reads the default and owner bank blocks", () => {
    const s = (org as { settings: unknown }).settings;
    expect(bankFromSettings(s, null).account_number).toBe("1234567890");
    expect(bankFromSettings(s, "yaseen").account_number).toBe("9999111122");
    expect(bankFromSettings(s, "fadia")).toEqual(EMPTY_BANK);
  });
  it("account name and number go together", () => {
    expect(validateBank({ ...EMPTY_BANK, bank: "FNB" })).toMatch(/go together/);
    expect(validateBank({ ...EMPTY_BANK, account_name: "A" })).toMatch(/go together/);
    expect(validateBank({ ...EMPTY_BANK, account_name: "A", account_number: "1" })).toBeNull();
    expect(validateBank(EMPTY_BANK)).toBeNull();
    expect(bankingPayload(EMPTY_BANK)).toEqual({});
  });
  it("footer and terms limits and patches", () => {
    expect(validateFooter("x".repeat(501))).toBeTruthy();
    expect(validateFooter("x".repeat(500))).toBeNull();
    expect(validateTerms("366", "")).toBeTruthy();
    expect(validateTerms("1.5", "")).toBeTruthy();
    expect(validateTerms("", "x".repeat(201))).toBeTruthy();
    expect(validateTerms("0", "")).toBeNull();
    expect(footerPatch("  hi ")).toEqual({ invoice_footer_text: "hi" });
    expect(footerPatch(" ")).toEqual({ invoice_footer_text: null });
    expect(termsPatch("30", " Net 30 ")).toEqual({ invoice_payment_terms_days: 30, invoice_payment_terms_text: "Net 30" });
    expect(termsPatch("", "")).toEqual({ invoice_payment_terms_days: null, invoice_payment_terms_text: null });
  });
  it("invoice_print payload keeps every non-banking key and drops banking", () => {
    const v = { supplier_name: "S", supplier_address: "", supplier_phone: "", supplier_email: "", ...EMPTY_BANK, contact_name: "", contact_phone: "", contact_email: "", vehicle_reg: "", driver_label: "" };
    const p = invoicePrintSavePayload(v, (org as { settings: Record<string, unknown> }).settings);
    expect(p.invoicePrint.extra_key).toBe("kept");
    expect(p.invoicePrint.contact).toBeUndefined();
    expect(JSON.stringify(p.invoicePrint)).not.toMatch(/banking|1234567890|9999111122/);
  });
});

describe("InvoicesSection", () => {
  it("masks account numbers until Change, and never prints the full number", () => {
    wrap();
    expect(screen.getByTestId("bank-default-masked").textContent).toBe("**** 7890");
    expect(screen.getByTestId("bank-yaseen-masked").textContent).toBe("**** 1122");
    expect(screen.getByTestId("preview-number").textContent).toBe("**** 7890");
    expect(document.body.textContent).not.toContain("1234567890");
    const block = screen.getByTestId("bank-default-block");
    fireEvent.click(within(block).getByRole("button", { name: "Change" }));
    expect((within(block).getByLabelText("Account number") as HTMLInputElement).value).toBe("1234567890");
  });

  it("saves the default block with no owner tag and an owner block with its tag", async () => {
    wrap();
    fireEvent.click(screen.getByRole("button", { name: "Save Default bank details" }));
    await waitFor(() => expect(updateInvoiceBanking).toHaveBeenCalledWith("o1", BANK, null));
    fireEvent.click(screen.getByRole("button", { name: "Save Yaseen bank details" }));
    await waitFor(() => expect(updateInvoiceBanking).toHaveBeenCalledWith("o1", { ...BANK, account_number: "9999111122" }, "yaseen"));
  });

  it("blocks a half-filled owner block", async () => {
    wrap();
    const block = screen.getByTestId("bank-fadia-block");
    fireEvent.change(within(block).getByLabelText("Bank"), { target: { value: "ABSA" } });
    fireEvent.click(screen.getByRole("button", { name: "Save Fadia bank details" }));
    await waitFor(() => expect(screen.getAllByRole("alert").length).toBeGreaterThan(0));
    expect(updateInvoiceBanking).not.toHaveBeenCalled();
  });

  it("saves the invoice print with the full invoice_print object and no banking", async () => {
    wrap();
    fireEvent.click(screen.getByRole("button", { name: "Save invoice print settings" }));
    await waitFor(() => expect(updateInvoicePrint).toHaveBeenCalled());
    const [id, print, supplier] = updateInvoicePrint.mock.calls[0] as unknown as [string, Record<string, unknown>, Record<string, unknown>];
    expect(id).toBe("o1");
    expect(print.extra_key).toBe("kept");
    expect(print.contact).toEqual({ name: "Sam" });
    expect(JSON.stringify(print)).not.toMatch(/banking|1234567890/);
    expect(supplier).toMatchObject({ name: "Acme Hauliers", address_lines: ["1 Road"] });
    expect(updateInvoiceBanking).not.toHaveBeenCalled();
  });

  it("stores footer text and payment terms through the settings patch, and nothing about numbering or VAT", async () => {
    wrap();
    await waitFor(() => expect((screen.getByLabelText("Footer text") as HTMLTextAreaElement).value).toBe("Thanks"));
    fireEvent.change(screen.getByLabelText("Footer text"), { target: { value: "Pay promptly" } });
    fireEvent.click(screen.getByRole("button", { name: "Save footer text" }));
    await waitFor(() => expect(patchOrgCompany).toHaveBeenCalledWith("o1", { invoice_footer_text: "Pay promptly" }));
    fireEvent.change(screen.getByLabelText("Days to pay"), { target: { value: "14" } });
    fireEvent.click(screen.getByRole("button", { name: "Save payment terms" }));
    await waitFor(() => expect(patchOrgCompany).toHaveBeenCalledWith("o1", { invoice_payment_terms_days: 14, invoice_payment_terms_text: "Net 30" }));
    for (const c of patchOrgCompany.mock.calls) expect(Object.keys(c[1]).join()).not.toMatch(/numbering|vat|prefix|next_number/);
  });

  it("shows numbering, VAT and week start locked, disabled and unwired", async () => {
    wrap();
    const locked = screen.getByTestId("invoice-locked");
    await waitFor(() => expect(within(locked).getByText("Off (15%, VAT-inclusive)")).toBeTruthy());
    expect(within(locked).getAllByText("Locked until signed off")).toHaveLength(4);
    expect(within(locked).getByText("Monday")).toBeTruthy();
    const switches = within(locked).getAllByRole("switch");
    expect(switches).toHaveLength(2);
    for (const sw of switches) {
      expect(sw.getAttribute("aria-checked")).toBe("false");
      expect(sw.hasAttribute("disabled") || sw.getAttribute("aria-disabled") === "true" || sw.hasAttribute("data-disabled")).toBe(true);
      fireEvent.click(sw);
    }
    expect(within(locked).queryAllByRole("textbox")).toHaveLength(0);
    expect(within(locked).queryAllByRole("button")).toHaveLength(0);
    expect(patchOrgCompany).not.toHaveBeenCalled();
  });

  it("without edit rights every save is disabled", () => {
    wrap(false);
    expect((screen.getByRole("button", { name: "Save invoice print settings" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Save Default bank details" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
