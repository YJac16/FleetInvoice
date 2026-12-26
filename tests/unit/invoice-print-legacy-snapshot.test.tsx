// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/features/invoices/components/invoice-delivery-panel", () => ({ InvoiceDeliveryPanel: () => <div data-testid="panel" /> }));

import { InvoicePrintView } from "@/features/invoices/components/invoice-print-view";
import { resolveInvoicePrintSettings } from "@/features/invoices/lib/invoice-print-settings";

export const ORG = {
  id: "o1", name: "Demo Haulage", logo_url: null,
  settings: {
    invoice: { supplier: { name: "Demo Haulage (Pty) Ltd", address_lines: ["12 Example Road"], phone: "021 555 0100" } },
    invoice_print: { banking: { bank: "Demo Bank", account_name: "Demo Haulage", account_number: "62012345678", branch_code: "250655" }, contact: { name: "A. Admin" } },
  },
};
const lines = [
  { id: "l1", organisation_id: "o1", invoice_id: "i1", line_type: "manual", description: "Cape Town to Paarl", quantity: 1, unit_price: 3000, line_total: 3000, trips: null, created_at: "2026-12-14T08:00:00Z" },
];
export const BASE = {
  id: "i1", organisation_id: "o1", company_id: "c1", driver_id: null, trip_company: null, period_start: "2026-12-14", period_end: "2026-12-20",
  status: "issued", currency: "ZAR", subtotal: 4200, total: 4200, notes: null, generated_by: null, issued_at: "2026-12-21T08:00:00Z", paid_at: null,
  created_at: "2026-12-21T08:00:00Z", updated_at: "2026-12-21T08:00:00Z", deleted_at: null, companies: { id: "c1", name: "Example Client" }, drivers: null,
};

afterEach(cleanup);

describe("existing invoices print exactly as before (golden captured before the VAT and numbering change)", () => {
  it("invoice without any 00118 snapshot columns", async () => {
    const { container } = render(
      <InvoicePrintView organisation={ORG as never} company={null} invoice={BASE as never} lines={lines as never} printSettings={resolveInvoicePrintSettings(ORG as never, null)} backHref="/invoices" />
    );
    await expect(container.innerHTML).toMatchFileSnapshot("./__fixtures__/invoice-print-legacy.html");
    expect(container.textContent).not.toMatch(/Tax Invoice|Invoice No|VAT/);
  });
});
