import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CsvExportButton } from "@/features/settings/components/csv-export-button";
import { InsightsBrandingCard } from "@/features/settings/components/insights-branding-extras";
import {
  accentCss, accentForTheme, ACCENT_SURFACES, canSeeFuelIncomeFlag, contrastRatio, fuelCsv, fuelIncomeFlag, invoicesCsv, parseAccent, parseFuelPct, safeCsvText, tripsCsv,
} from "@/features/settings/lib/insights-branding";

const org = vi.hoisted(() => ({ value: { isPlatformOwner: false, activeRole: "organisation_admin" as string | null } }));
const svc = vi.hoisted(() => ({ getInsightsState: vi.fn(), readOrgFlag: vi.fn() }));
const patch = vi.hoisted(() => vi.fn());
const dl = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/layout/org-context", () => ({ useOrg: () => org.value }));
vi.mock("@/services/org-extras.service", () => svc);
vi.mock("@/services/org-company.service", () => ({ patchOrgCompany: patch }));
vi.mock("@/features/reports/lib/csv", async (orig) => ({ ...(await orig<typeof import("@/features/reports/lib/csv")>()), downloadCsv: dl }));

const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);
const isOff = (el: Element) => el.getAttribute("aria-disabled") === "true" || (el as HTMLButtonElement).disabled === true;
afterEach(cleanup);
beforeEach(() => {
  svc.getInsightsState.mockReset();
  svc.readOrgFlag.mockReset();
  patch.mockReset().mockResolvedValue(undefined);
  dl.mockReset();
  org.value = { isPlatformOwner: false, activeRole: "organisation_admin" };
});

describe("fuel vs income rules", () => {
  it("finance roles only", () => {
    expect(canSeeFuelIncomeFlag("organisation_admin", false)).toBe(true);
    expect(canSeeFuelIncomeFlag("manager", false)).toBe(true);
    expect(canSeeFuelIncomeFlag(null, true)).toBe(true);
    for (const r of ["driver", "dispatcher", "supervisor", "company_manager"] as const) expect(canSeeFuelIncomeFlag(r as never, false)).toBe(false);
  });
  it("parses the threshold", () => {
    expect(parseFuelPct("")).toEqual({ ok: true, value: null });
    expect(parseFuelPct("27,5")).toEqual({ ok: true, value: 27.5 });
    expect(parseFuelPct("0").ok).toBe(false);
    expect(parseFuelPct("101").ok).toBe(false);
    expect(parseFuelPct("abc").ok).toBe(false);
  });
  it("flags only above the threshold and never divides by no income", () => {
    expect(fuelIncomeFlag({ cost: 350, income: 1000, thresholdPct: 30 })).toEqual({ ratioPct: 35, over: true });
    expect(fuelIncomeFlag({ cost: 300, income: 1000, thresholdPct: 30 })).toEqual({ ratioPct: 30, over: false });
    expect(fuelIncomeFlag({ cost: 100, income: 0, thresholdPct: 30 })).toBeNull();
    expect(fuelIncomeFlag({ cost: 100, income: 500, thresholdPct: null })).toBeNull();
  });
});

describe("brand accent contrast", () => {
  it("accepts only #RRGGBB", () => {
    expect(parseAccent("#0a7c66")).toEqual({ ok: true, value: "#0A7C66" });
    expect(parseAccent("")).toEqual({ ok: true, value: null });
    for (const bad of ["red", "#fff", "0A7C66", "#0A7C6G"]) expect(parseAccent(bad).ok).toBe(false);
  });
  it("every colour ends at 4.5:1 or better on both surfaces in both themes, with readable text on it", () => {
    for (const hex of ["#FFFF00", "#FFFFFF", "#000000", "#0A7C66", "#FF8800", "#6B21A8", "#006DFF", "#F5F5F5", "#101010"]) {
      for (const theme of ["light", "dark"] as const) {
        const a = accentForTheme(hex, theme);
        for (const s of ACCENT_SURFACES[theme]) expect(contrastRatio(a.accent, s)).toBeGreaterThanOrEqual(4.5);
        expect(contrastRatio(a.accent, a.foreground)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
  it("leaves a passing colour unchanged and only overrides accent tokens", () => {
    expect(accentForTheme("#0B5FD0", "light").accent).toBe("#0B5FD0");
    const css = accentCss("#0A7C66");
    expect(css).toMatch(/^:root\{/);
    expect(css).toContain(".dark{");
    expect(css).not.toMatch(/--background|--card|--primary:|--foreground:/);
  });
});

describe("csv builders", () => {
  it("neutralises spreadsheet formulas but keeps numbers", () => {
    expect(safeCsvText("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(safeCsvText("-12.5")).toBe("-12.5");
    expect(safeCsvText("Ann")).toBe("Ann");
  });
  it("fuel file has no money columns unless finance", () => {
    const fills = [{ filled_at: "2026-03-01", vehicle: "V1", litres: 40, odometer_km: 1000, station_name: "Shell", fuel_type: null, total_amount: 900, currency: "ZAR" }];
    expect(fuelCsv(fills, false).headers).not.toContain("Total amount");
    expect(Object.keys(fuelCsv(fills, false).rows[0])).not.toContain("Total amount");
    expect(fuelCsv(fills, true).headers).toEqual(expect.arrayContaining(["Total amount", "Currency"]));
  });
  it("trips file has no price columns and invoices carry no flight numbers", () => {
    expect(tripsCsv([]).headers.join()).not.toMatch(/price|amount|flight/i);
    expect(invoicesCsv([]).headers.join()).not.toMatch(/flight/i);
  });
});

describe("CsvExportButton", () => {
  const table = { headers: ["A"], rows: [{ A: "x" }] };
  it("renders nothing while the flag is off or unreadable", async () => {
    svc.readOrgFlag.mockResolvedValue(false);
    const { container } = wrap(<CsvExportButton organisationId="o" filename="t" build={() => table} />);
    await waitFor(() => expect(svc.readOrgFlag).toHaveBeenCalled());
    expect(container.innerHTML).toBe("");
  });
  it("downloads a dated csv when on", async () => {
    svc.readOrgFlag.mockResolvedValue(true);
    wrap(<CsvExportButton organisationId="o" filename="trips" build={() => table} />);
    fireEvent.click(await screen.findByRole("button", { name: /Export CSV/ }));
    expect(dl).toHaveBeenCalledWith(expect.stringMatching(/^trips-\d{4}-\d{2}-\d{2}$/), "A\r\nx");
  });
});

describe("Insights, branding and exports card", () => {
  const state = (on: boolean) => ({ fuelFlagOn: on, fuelPct: on ? 30 : null, accentFlagOn: on, accent: on ? "#0A7C66" : null, csvOn: on });
  it("all off: every control locked with a note", async () => {
    svc.getInsightsState.mockResolvedValue(state(false));
    wrap(<InsightsBrandingCard organisationId="o" />);
    for (const id of ["ib-fuel", "ib-accent", "ib-csv"]) await screen.findByTestId(`${id}-disabled-note`);
    expect(isOff(screen.getByRole("button", { name: "Save threshold" }))).toBe(true);
    expect(isOff(screen.getByRole("button", { name: "Save colour" }))).toBe(true);
    expect(isOff(screen.getByLabelText(/Flag when fuel/))).toBe(true);
    expect(screen.queryByTestId("accent-preview")).toBeNull();
  });
  it("on: saves threshold and colour through the patch RPC, rejects bad input, previews both themes", async () => {
    svc.getInsightsState.mockResolvedValue(state(true));
    wrap(<InsightsBrandingCard organisationId="o" />);
    const save = await screen.findByRole("button", { name: "Save threshold" });
    await waitFor(() => expect(isOff(save)).toBe(false));
    fireEvent.change(screen.getByLabelText(/Flag when fuel/), { target: { value: "150" } });
    expect(isOff(save)).toBe(true);
    fireEvent.change(screen.getByLabelText(/Flag when fuel/), { target: { value: "25" } });
    fireEvent.click(save);
    await waitFor(() => expect(patch).toHaveBeenCalledWith("o", { fuel_income_flag_pct: 25 }));
    expect(screen.getByTestId("accent-preview")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/Accent colour/), { target: { value: "#12" } });
    expect(isOff(screen.getByRole("button", { name: "Save colour" }))).toBe(true);
    fireEvent.change(screen.getByLabelText(/Accent colour/), { target: { value: "#1a2b3c" } });
    fireEvent.click(screen.getByRole("button", { name: "Save colour" }));
    await waitFor(() => expect(patch).toHaveBeenCalledWith("o", { brand_accent_color: "#1A2B3C" }));
  });
  it("only the platform owner switches the flags", async () => {
    svc.getInsightsState.mockResolvedValue(state(false));
    wrap(<InsightsBrandingCard organisationId="o" />);
    const sw = await screen.findByRole("switch", { name: "Export buttons on lists" });
    expect(isOff(sw)).toBe(true);
  });
});
