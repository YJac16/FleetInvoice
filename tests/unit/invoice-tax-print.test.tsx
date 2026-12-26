// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/features/invoices/components/invoice-delivery-panel", () => ({ InvoiceDeliveryPanel: () => <div data-testid="panel" /> }));

import { InvoicePrintView } from "@/features/invoices/components/invoice-print-view";
import { resolveInvoicePrintSettings } from "@/features/invoices/lib/invoice-print-settings";

const ORG = {
  id: "o1", name: "Demo Haulage", logo_url: null,
  settings: {
    invoice: { supplier: { name: "Demo Haulage (Pty) Ltd", address_lines: ["12 Example Road"], phone: "021 555 0100" } },
    invoice_print: { banking: { bank: "Demo Bank", account_name: "Demo Haulage", account_number: "62012345678", branch_code: "250655" }, contact: { name: "A. Admin" } },
  },
};
const lines = [
  { id: "l1", organisation_id: "o1", invoice_id: "i1", line_type: "manual", description: "Cape Town to Paarl", quantity: 1, unit_price: 3000, line_total: 3000, trips: null, created_at: "2026-12-14T08:00:00Z" },
];
const BASE = {
  id: "i1", organisation_id: "o1", company_id: "c1", driver_id: null, trip_company: null, period_start: "2026-12-14", period_end: "2026-12-20",
  status: "issued", currency: "ZAR", subtotal: 4200, total: 4200, notes: null, generated_by: null, issued_at: "2026-12-21T08:00:00Z", paid_at: null,
  created_at: "2026-12-21T08:00:00Z", updated_at: "2026-12-21T08:00:00Z", deleted_at: null, companies: { id: "c1", name: "Example Client" }, drivers: null,
};

import { readFileSync } from "node:fs";
import { draftTaxPreview, formatVatRate, invoiceTaxSplit, printedInvoiceNumber } from "@/features/invoices/lib/invoice-tax";

afterEach(cleanup);

const view = (invoice: object, tax?: object) =>
  render(
    <InvoicePrintView organisation={ORG as never} company={null} invoice={invoice as never} lines={lines as never} printSettings={resolveInvoicePrintSettings(ORG as never, null)} backHref="/invoices" tax={tax as never} />
  );
const legacy = readFileSync("tests/unit/__fixtures__/invoice-print-legacy.html", "utf8");

describe("snapshot NULL or VAT off prints byte-for-byte as before", () => {
  it.each([
    ["all NULL", { vat_enabled: null, vat_rate: null, vat_inclusive: null, vat_amount: null, total_incl_vat: null, invoice_number: null }],
    ["issued with VAT off", { vat_enabled: false, vat_inclusive: true, invoice_number: null }],
    ["blank number", { invoice_number: "  " }],
  ])("%s", (_n, extra) => {
    const { container } = view({ ...BASE, ...extra }, { supplierVatNumber: "4123456789" });
    expect(container.innerHTML).toBe(legacy);
  });
});

describe("VAT-inclusive tax invoice from the issue snapshot", () => {
  const snap = { ...BASE, vat_enabled: true, vat_rate: 15, vat_inclusive: true, vat_amount: 547.83, total_incl_vat: 4200, invoice_number: "INV-0007" };
  it("shows Tax Invoice, supplier VAT number, split and the unchanged total", () => {
    const { container } = view(snap, { supplierVatNumber: "4123456789" });
    const t = container.textContent ?? "";
    expect(t).toContain("Tax Invoice");
    expect(t).toContain("VAT No: 4123456789");
    expect(t).toContain("Invoice No: INV-0007");
    expect(t).toMatch(/Subtotal \(excl\. VAT\)R3,652\.17/);
    expect(t).toMatch(/VAT 15%R547\.83/);
    expect(t).toMatch(/Total:\s*R4,200\.00/);
  });
  it("uses the snapshot, not the live setting or a draft preview", () => {
    const { container } = view(snap, { supplierVatNumber: null, draftPreview: draftTaxPreview(4200, 20) });
    expect(container.textContent).toContain("VAT 15%");
    expect(container.textContent).not.toContain("VAT 20%");
    expect(container.textContent).not.toContain("VAT No:");
  });
  it("split maths: total - vat_amount, total never changes", () => {
    expect(invoiceTaxSplit({ total: 4200, vat_enabled: true, vat_rate: 15, vat_amount: 547.83 })).toEqual({ rate: 15, subtotalExVat: 3652.17, vatAmount: 547.83, total: 4200 });
    expect(invoiceTaxSplit({ total: 4200, vat_enabled: false, vat_rate: 15, vat_amount: 547.83 })).toBeNull();
    expect(invoiceTaxSplit({ total: 4200, vat_enabled: null, vat_rate: null, vat_amount: null })).toBeNull();
    expect(draftTaxPreview(4200, 15)).toEqual({ rate: 15, subtotalExVat: 3652.17, vatAmount: 547.83, total: 4200 });
    expect(formatVatRate(15.0)).toBe("15");
    expect(formatVatRate(14.5)).toBe("14.5");
  });
});

describe("drafts and numbers", () => {
  it("a draft may show a preview from the current setting", () => {
    const { container } = view({ ...BASE, status: "draft", issued_at: null }, { draftPreview: draftTaxPreview(4200, 15) });
    expect(container.textContent).toContain("VAT preview (draft, not stored)");
    expect(container.textContent).not.toContain("Tax Invoice");
  });
  it("an issued invoice never shows a preview", () => {
    const { container } = view(BASE, { draftPreview: draftTaxPreview(4200, 15) });
    expect(container.innerHTML).toBe(legacy);
  });
  it("prints the number only when one is assigned", () => {
    expect(printedInvoiceNumber({ invoice_number: null })).toBeNull();
    expect(printedInvoiceNumber({ invoice_number: "" })).toBeNull();
    expect(printedInvoiceNumber({ invoice_number: "A-0001" })).toBe("A-0001");
    expect(view({ ...BASE, invoice_number: "A-0001" }).container.textContent).toContain("Invoice No: A-0001");
  });
});

describe("00118 trigger guards (numbering and VAT stay off until switched on)", () => {
  const sql = readFileSync("supabase/migrations/00118_settings_and_bank_details.sql", "utf8");
  it("defaults are off and 15", () => {
    expect(sql).toMatch(/invoice_vat_enabled boolean not null default false/);
    expect(sql).toMatch(/invoice_vat_rate numeric\(5, 2\) not null default 15\.00/);
    expect(sql).toMatch(/invoice_numbering_enabled boolean not null default false/);
  });
  it("the issue trigger numbers only when numbering is on, and the app never writes snapshot or numbering columns", () => {
    expect(sql).toMatch(/v_cfg\.invoice_numbering_enabled then/);
    for (const f of ["services/invoices.service.ts", "features/invoices/components/invoice-print-page.tsx"]) {
      expect(readFileSync(f, "utf8")).not.toMatch(/invoice_number\s*:|vat_enabled\s*:|vat_amount\s*:|invoice_numbering_enabled/);
    }
  });
});
