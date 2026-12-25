import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import React, { type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { InvoicePrintPage } from "@/features/invoices/components/invoice-print-page";

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("@/components/layout/org-context", () => ({
  useOrg: () => ({ can: () => true }),
}));
vi.mock("@/hooks/use-active-org-id", () => ({ useActiveOrgId: () => "org-1" }));

const printView = vi.fn((_props: unknown) => <div>PRINT VIEW</div>);
vi.mock("@/features/invoices/components/invoice-print-view", () => ({
  InvoicePrintView: (props: unknown) => printView(props),
}));
vi.mock("@/services/organisations.service", () => ({
  getOrganisationWithBanking: vi.fn(async () => ({
    id: "org-1",
    name: "Demo Fadia Org",
    settings: {
      invoice_print: { banking: { account_number: "DEMO-ACC-0002" } },
    },
  })),
}));
vi.mock("@/services/companies.service", () => ({
  getCompany: vi.fn(async () => null),
}));
vi.mock("@/services/invoices.service", () => ({
  getInvoice: vi.fn(async () => ({
    id: "inv-1",
    company_id: "co-1",
    driver_id: "drv-1",
  })),
  listInvoiceLinesWithTrips: vi.fn(async () => []),
}));
vi.mock("@/services/driver-invoice-print-override.service", () => ({
  getDriverInvoicePrintOverride: vi.fn(async () => {
    throw { code: "42501", message: "permission denied" };
  }),
}));

describe("InvoicePrintPage driver override error", () => {
  it("shows an error and never prints with org banking", async () => {
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <InvoicePrintPage invoiceId="inv-1" backHref="/invoices" />
      </QueryClientProvider>
    );
    await waitFor(() =>
      expect(screen.getByText("Could not load invoice issuer")).toBeTruthy()
    );
    expect(printView).not.toHaveBeenCalled();
    expect(screen.queryByText("PRINT VIEW")).toBeNull();
  });
});
