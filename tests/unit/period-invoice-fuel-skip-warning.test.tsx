/**
 * GO.md 10.9.1: the period invoice skips fill-ups with no slip amount (00108)
 * and is still created; the form warns first with the count and a link to the
 * fuel checklist, and the admin confirms or cancels.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import React, { type ReactNode } from "react";
import { Controller } from "react-hook-form";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  FUEL_CHECKLIST_HREF,
  fuelSkipWarningMessage,
} from "@/features/invoices/lib/fuel-skip-warning";

vi.mock("next/link", () => ({
  default: ({ href, children, className }: { href: string; children: ReactNode; className?: string }) => (
    <a href={href} className={className}>
      {children}
    </a>
  ),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock("@/components/layout/org-context", () => ({ useOrg: () => ({ can: () => true }) }));
vi.mock("@/hooks/use-active-org-id", () => ({ useActiveOrgId: () => "org-1" }));
vi.mock("@/hooks/use-entity-options", () => ({
  useEntityOptions: () => ({ companies: [{ label: "Example Client", value: "c0000000-0000-4000-8000-000000000001" }] }),
}));
vi.mock("@/components/forms/form-fields", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/components/forms/form-fields")>();
  return {
    ...actual,
    SelectField: ({ control, name, label, options }: { control: never; name: string; label: string; options: { label: string; value: string }[] }) => (
      <Controller
        control={control}
        name={name as never}
        render={({ field }) => (
          <label>
            {label}
            <select aria-label={label} value={field.value ?? ""} onChange={(e) => field.onChange(e.target.value)}>
              <option value="">—</option>
              {options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        )}
      />
    ),
  };
});

const countUnpriced = vi.fn();
const generatePeriod = vi.fn();
vi.mock("@/services/invoices.service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/services/invoices.service")>();
  return {
    ...actual,
    countUnpricedFuelFillups: (...a: unknown[]) => countUnpriced(...a),
    generatePeriodInvoice: (...a: unknown[]) => generatePeriod(...a),
  };
});

import { GeneratePeriodInvoiceForm } from "@/features/invoices/components/invoices-page";

const COMPANY = "c0000000-0000-4000-8000-000000000001";
const onDone = vi.fn();

function renderForm() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <GeneratePeriodInvoiceForm organisationId="org-1" onDone={onDone} />
    </QueryClientProvider>
  );
  fireEvent.change(screen.getByLabelText("Company"), { target: { value: COMPANY } });
  fireEvent.click(screen.getByRole("button", { name: /generate period invoice/i }));
}

afterEach(cleanup);

beforeEach(() => {
  countUnpriced.mockReset();
  generatePeriod.mockReset().mockResolvedValue({ id: "inv-1", status: "issued", currency: "ZAR", total: 100 });
  onDone.mockReset();
});

describe("fuelSkipWarningMessage", () => {
  it("is null when nothing is skipped", () => {
    expect(fuelSkipWarningMessage(0)).toBeNull();
    expect(fuelSkipWarningMessage(Number.NaN)).toBeNull();
  });
  it("uses the Product wording", () => {
    expect(fuelSkipWarningMessage(3)).toBe("3 fill-ups this period have no slip amount and won't be on this invoice");
    expect(fuelSkipWarningMessage(1)).toBe("1 fill-up this period has no slip amount and won't be on this invoice");
  });
});

describe("GeneratePeriodInvoiceForm fuel skip warning", () => {
  it("generates straight away when no fill-up is skipped", async () => {
    countUnpriced.mockResolvedValue(0);
    renderForm();
    await waitFor(() => expect(generatePeriod).toHaveBeenCalledTimes(1));
    expect(countUnpriced).toHaveBeenCalledWith("org-1", COMPANY, expect.any(String), expect.any(String));
    expect(screen.queryByTestId("fuel-skip-warning")).not.toBeInTheDocument();
  });

  it("warns with the count and checklist link, and does not generate yet", async () => {
    countUnpriced.mockResolvedValue(2);
    renderForm();
    const warning = await screen.findByTestId("fuel-skip-warning");
    expect(warning).toHaveTextContent("2 fill-ups this period have no slip amount and won't be on this invoice");
    expect(screen.getByRole("link", { name: /fuel checklist/i })).toHaveAttribute("href", FUEL_CHECKLIST_HREF);
    expect(generatePeriod).not.toHaveBeenCalled();
  });

  it("confirm generates the invoice", async () => {
    countUnpriced.mockResolvedValue(2);
    renderForm();
    fireEvent.click(await screen.findByRole("button", { name: /generate anyway/i }));
    await waitFor(() => expect(generatePeriod).toHaveBeenCalledTimes(1));
    expect(generatePeriod).toHaveBeenCalledWith("org-1", COMPANY, expect.any(String), expect.any(String));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });

  it("cancel generates nothing", async () => {
    countUnpriced.mockResolvedValue(2);
    renderForm();
    fireEvent.click(await screen.findByRole("button", { name: /cancel/i }));
    expect(screen.queryByTestId("fuel-skip-warning")).not.toBeInTheDocument();
    expect(generatePeriod).not.toHaveBeenCalled();
  });
});
