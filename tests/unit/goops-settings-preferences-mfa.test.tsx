// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { landingOptions, prefsFromRow, resolveLandingPath } from "@/features/settings/lib/user-preferences";

const replace = vi.fn();
let pathname = "/dashboard";
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }), usePathname: () => pathname }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
const setTheme = vi.fn();
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "system", setTheme, resolvedTheme: "light" }) }));

let role = "dispatcher";
vi.mock("@/components/layout/org-context", () => ({
  useOrg: () => ({ activeRole: role, isPlatformOwner: false, entitledModules: "all" }),
}));

const getMyPreferences = vi.fn();
const saveMyPreferences = vi.fn<(p: Record<string, unknown>) => Promise<void>>(async () => {});
vi.mock("@/services/user-preferences.service", () => ({
  getMyPreferences: () => getMyPreferences(),
  saveMyPreferences: (p: Record<string, unknown>) => saveMyPreferences(p),
}));

const listTotpFactors = vi.fn();
const startTotpEnrolment = vi.fn();
const verifyTotpCode = vi.fn<(f: string, c: string) => Promise<void>>(async () => {});
const removeTotpFactor = vi.fn<(f: string) => Promise<void>>(async () => {});
vi.mock("@/services/mfa.service", () => ({
  listTotpFactors: () => listTotpFactors(),
  startTotpEnrolment: (n: string) => startTotpEnrolment(n),
  verifyTotpCode: (f: string, c: string) => verifyTotpCode(f, c),
  removeTotpFactor: (f: string) => removeTotpFactor(f),
}));

import { DisplaySection } from "@/features/settings/components/display-section";
import { LandingRedirect, PreferencesApplier } from "@/features/settings/components/preferences-applier";
import { TwoStepLogin } from "@/features/settings/components/two-step-login";

const wrap = (ui: React.ReactElement) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

beforeEach(() => {
  role = "dispatcher";
  pathname = "/dashboard";
  replace.mockReset();
  setTheme.mockReset();
  saveMyPreferences.mockClear();
  verifyTotpCode.mockClear();
  removeTotpFactor.mockClear();
  getMyPreferences.mockResolvedValue({ theme: null, table_density: "comfortable", default_landing_path: null });
  listTotpFactors.mockResolvedValue([]);
  window.sessionStorage.clear();
  document.documentElement.classList.remove("density-compact");
});
afterEach(cleanup);

describe("landing page rules", () => {
  const ctx = (r: string) => ({ role: r as never, isPlatformOwner: false, entitledModules: "all" as const });
  it("only offers routes the role can open: no hidden routes, no pricing screens", () => {
    const admin = landingOptions(ctx("organisation_admin")).map((o) => o.href);
    expect(admin).toContain("/trips");
    expect(admin).not.toContain("/routes"); // hidden route
    expect(admin).not.toContain("/payroll"); // hidden route
    for (const p of ["/rate-cards", "/route-prices", "/pay-rates"]) expect(admin).not.toContain(p);
    const dispatcher = landingOptions(ctx("dispatcher")).map((o) => o.href);
    expect(dispatcher).not.toContain("/invoices");
  });
  it("ignores a saved path the user cannot open", () => {
    expect(resolveLandingPath("/trips", ctx("organisation_admin"))).toBe("/trips");
    expect(resolveLandingPath("/invoices", ctx("dispatcher"))).toBeNull();
    expect(resolveLandingPath("/routes", ctx("organisation_admin"))).toBeNull();
    expect(resolveLandingPath("/not-a-page", ctx("organisation_admin"))).toBeNull();
    expect(resolveLandingPath(null, ctx("organisation_admin"))).toBeNull();
  });
  it("row mapping falls back to defaults", () => {
    expect(prefsFromRow(null)).toEqual({ theme: null, table_density: "comfortable", default_landing_path: null });
    expect(prefsFromRow({ theme: "bogus", table_density: "compact", default_landing_path: "/trips" })).toEqual({ theme: null, table_density: "compact", default_landing_path: "/trips" });
  });
});

describe("applying preferences", () => {
  it("applies saved theme once and the compact class", async () => {
    getMyPreferences.mockResolvedValue({ theme: "dark", table_density: "compact", default_landing_path: null });
    wrap(<PreferencesApplier />);
    await waitFor(() => expect(setTheme).toHaveBeenCalledWith("dark"));
    expect(document.documentElement.classList.contains("density-compact")).toBe(true);
  });
  it("does nothing to theme when none is saved", async () => {
    wrap(<PreferencesApplier />);
    await waitFor(() => expect(getMyPreferences).toHaveBeenCalled());
    expect(setTheme).not.toHaveBeenCalled();
    expect(document.documentElement.classList.contains("density-compact")).toBe(false);
  });
  it("opens the saved landing page once, only if the role can open it", async () => {
    getMyPreferences.mockResolvedValue({ theme: null, table_density: "comfortable", default_landing_path: "/trips" });
    wrap(<LandingRedirect />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/trips"));
  });
  it("ignores a landing page the role cannot open", async () => {
    getMyPreferences.mockResolvedValue({ theme: null, table_density: "comfortable", default_landing_path: "/invoices" });
    wrap(<LandingRedirect />);
    await waitFor(() => expect(getMyPreferences).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 30));
    expect(replace).not.toHaveBeenCalled();
  });
  it("does not redirect away from other pages", async () => {
    pathname = "/vehicles";
    getMyPreferences.mockResolvedValue({ theme: null, table_density: "comfortable", default_landing_path: "/trips" });
    wrap(<LandingRedirect />);
    await new Promise((r) => setTimeout(r, 30));
    expect(replace).not.toHaveBeenCalled();
  });
});

describe("Display section", () => {
  it("saves density and landing; landing list has only openable pages", async () => {
    wrap(<DisplaySection audience="office" />);
    fireEvent.click(await screen.findByRole("button", { name: "compact" }));
    await waitFor(() => expect(saveMyPreferences).toHaveBeenCalledWith({ table_density: "compact" }));
    const select = screen.getByLabelText("Default landing page") as HTMLSelectElement;
    const values = [...select.options].map((o) => o.value);
    expect(values).toContain("/trips");
    expect(values).not.toContain("/invoices");
    expect(values).not.toContain("/rate-cards");
    fireEvent.change(select, { target: { value: "/trips" } });
    await waitFor(() => expect(saveMyPreferences).toHaveBeenCalledWith({ default_landing_path: "/trips" }));
  });
  it("saves the theme choice", async () => {
    wrap(<DisplaySection audience="office" />);
    fireEvent.click(await screen.findByRole("button", { name: /Dark/ }));
    expect(setTheme).toHaveBeenCalledWith("dark");
    await waitFor(() => expect(saveMyPreferences).toHaveBeenCalledWith({ theme: "dark" }));
  });
  it("drivers get theme only", async () => {
    wrap(<DisplaySection audience="driver" />);
    await screen.findByRole("group", { name: "Theme" });
    expect(screen.queryByText("Table density")).toBeNull();
    expect(screen.queryByLabelText("Default landing page")).toBeNull();
  });
});

describe("Two-step login", () => {
  it("is off by default, shows the QR and key, verifies a code, and turns on", async () => {
    startTotpEnrolment.mockResolvedValue({ factorId: "f1", qrCode: "data:image/svg+xml;utf8,<svg/>", secret: "ABCDEF234567" });
    wrap(<TwoStepLogin />);
    expect((await screen.findByTestId("two-step-status")).textContent).toBe("Off");
    fireEvent.click(screen.getByRole("button", { name: "Set up" }));
    expect(await screen.findByAltText("QR code for your authenticator app")).toBeTruthy();
    expect(screen.getByTestId("totp-secret").textContent).toBe("ABCDEF234567");
    const turnOn = screen.getByRole("button", { name: "Turn on" }) as HTMLButtonElement;
    expect(turnOn.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("6-digit code"), { target: { value: "123456" } });
    listTotpFactors.mockResolvedValue([{ id: "f1", status: "verified" }]);
    fireEvent.click(screen.getByRole("button", { name: "Turn on" }));
    await waitFor(() => expect(verifyTotpCode).toHaveBeenCalledWith("f1", "123456"));
    await waitFor(() => expect(screen.getByTestId("two-step-status").textContent).toMatch(/^On/));
  });
  it("cancelling removes the half-finished factor", async () => {
    startTotpEnrolment.mockResolvedValue({ factorId: "f2", qrCode: "x", secret: "S" });
    wrap(<TwoStepLogin />);
    fireEvent.click(await screen.findByRole("button", { name: "Set up" }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(removeTotpFactor).toHaveBeenCalledWith("f2"));
  });
  it("turning off needs a code, then unenrols", async () => {
    listTotpFactors.mockResolvedValue([{ id: "f9", status: "verified" }]);
    wrap(<TwoStepLogin />);
    fireEvent.click(await screen.findByRole("button", { name: "Turn off" }));
    fireEvent.change(screen.getByLabelText("6-digit code"), { target: { value: "654321" } });
    listTotpFactors.mockResolvedValue([]);
    fireEvent.click(screen.getAllByRole("button", { name: "Turn off" })[0]);
    await waitFor(() => expect(removeTotpFactor).toHaveBeenCalledWith("f9"));
    expect(verifyTotpCode).toHaveBeenCalledWith("f9", "654321");
  });
  it("says nobody is required to use it", async () => {
    wrap(<TwoStepLogin />);
    expect(await screen.findByText(/Nobody is required/)).toBeTruthy();
  });
});
