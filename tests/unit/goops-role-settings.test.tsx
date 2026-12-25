// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { hasPermission } from "@/lib/permissions";

let role = "organisation_admin";
let owner = false;

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }), usePathname: () => "/settings" }));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "system", setTheme: vi.fn(), resolvedTheme: "light" }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/use-active-org-id", () => ({ useActiveOrgId: () => "o1" }));
vi.mock("@/components/layout/org-context", () => ({
  useOrg: () => ({
    can: (p: string) => hasPermission(role as never, p as never, owner),
    canModule: () => true,
    entitledModules: "all",
    activeRole: role,
    isPlatformOwner: owner,
    activeOrganisationId: "o1",
    profile: { id: "u1" },
  }),
}));
vi.mock("@/services/profile.service", () => ({
  getProfile: vi.fn(async () => ({ id: "u1", full_name: "Demo Person", phone: "", email: "demo@example.com", avatar_url: null })),
  getMyEmployeeRecord: vi.fn(),
  syncDriverSelfContact: vi.fn(),
  updateMyEmployeeHome: vi.fn(),
  updateProfile: vi.fn(),
  uploadAvatar: vi.fn(),
}));
vi.mock("@/services/user-preferences.service", () => ({ getMyPreferences: vi.fn(async () => ({ theme: null, table_density: "comfortable", default_landing_path: null })), saveMyPreferences: vi.fn() }));
vi.mock("@/services/mfa.service", () => ({ listTotpFactors: vi.fn(async () => []), startTotpEnrolment: vi.fn(), verifyTotpCode: vi.fn(), removeTotpFactor: vi.fn() }));
vi.mock("@/services/auth.service", () => ({ signOut: vi.fn() }));
vi.mock("@/services/notification-preferences.service", () => ({
  listMyPrefs: vi.fn(async () => []),
  getMySettings: vi.fn(async () => null),
  listOrgDefaults: vi.fn(async () => []),
  saveMyPref: vi.fn(),
  saveMySettings: vi.fn(),
  resetMyPrefs: vi.fn(),
  saveOrgDefault: vi.fn(),
  setOrgDefaultFrequency: vi.fn(),
}));
vi.mock("@/services/dashboard-layout.service", async () => {
  const cat = await import("@/features/dashboard/lib/card-catalogue");
  return {
    getMyDashboardLayout: vi.fn(async () => cat.APP_DEFAULT_LAYOUT),
    saveMyDashboardLayout: vi.fn(),
    resetMyDashboardLayout: vi.fn(),
    getRoleDefault: vi.fn(async () => null),
    saveRoleDefault: vi.fn(),
    resetRoleDefault: vi.fn(),
  };
});
vi.mock("@/features/settings/components/invoice-print-preview", () => ({ InvoicePrintPreview: () => null }));
vi.mock("@/features/settings/components/service-locations-settings", () => ({ ServiceLocationsSettings: () => null }));
vi.mock("@/services/organisations.service", () => ({
  getOrganisationWithBanking: vi.fn(async () => ({ id: "o1", name: "Org", slug: "org", logo_url: null, settings: {} })),
  updateOrgProfile: vi.fn(),
  updateInvoicePrint: vi.fn(),
  updateInvoiceBanking: vi.fn(),
}));

import { SettingsPage } from "@/features/settings/components/settings-page";
import { ProfilePage } from "@/features/profile/components/profile-page";

const wrap = (ui: React.ReactElement) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

beforeEach(() => {
  role = "organisation_admin";
  owner = false;
});
afterEach(cleanup);

describe("Settings tabs per role", () => {
  it.each([
    ["organisation_admin", false, ["Organisation", "My account"]],
    ["manager", false, ["My account"]],
    ["dispatcher", false, ["My account"]],
    ["supervisor", false, ["My account"]],
    ["organisation_admin", true, ["Organisation", "My account"]],
  ] as const)("%s (platform owner: %s) sees %j", (r, o, expected) => {
    role = r;
    owner = o;
    wrap(<SettingsPage />);
    const tabs = screen.queryAllByRole("tab").map((t) => t.textContent);
    if (expected.length === 1) {
      // No tab bar at all: only My account, and no admin-only text.
      expect(tabs).toEqual([]);
      expect(screen.queryByText("Notification defaults")).toBeNull();
      expect(screen.queryByText(/banking/i)).toBeNull();
      expect(screen.queryByText(/access denied/i)).toBeNull();
    } else {
      expect(tabs).toEqual([...expected]);
    }
  });

  it("platform owner without an org role gets both tabs", () => {
    role = "platform_owner";
    owner = true;
    wrap(<SettingsPage />);
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Organisation", "My account"]);
  });
});

describe("My account sections", () => {
  it.each(["organisation_admin", "manager", "dispatcher", "supervisor"])(
    "%s: Profile, Password, Notifications, Theme, Sign out, in that order; dashboard slot after Theme",
    async (r) => {
      role = r;
      const { container } = wrap(<ProfilePage variant="ops" embedded />);
      await screen.findByText("Notifications");
      const headings = [...container.querySelectorAll("h2")].map((h) => h.textContent);
      expect(headings).toEqual(["Profile", "Password", "Two-step login", "Notifications", "Display", "Dashboard"]);
      expect(screen.getByRole("link", { name: "Change password" }).getAttribute("href")).toBe("/forgot-password");
      expect(screen.getByRole("group", { name: "Theme" })).toBeTruthy();
      expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
      const theme = container.querySelector("#settings-display-h")!;
      const slot = container.querySelector("[data-slot='dashboard-settings']")!;
      const signOut = screen.getByRole("button", { name: "Sign out" });
      expect(slot).toBeTruthy();
      expect(theme.compareDocumentPosition(slot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(slot.compareDocumentPosition(signOut) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  );

  it.each(["dispatcher", "supervisor"])("%s notification list has no finance, maintenance or admin alert types", async (r) => {
    role = r;
    wrap(<ProfilePage variant="ops" embedded />);
    await screen.findByText("Notifications");
    const all = document.body.textContent ?? "";
    const text = all.slice(all.indexOf("Notifications"), all.lastIndexOf("Theme"));
    expect(text).not.toMatch(/invoice|fuel|maintenance|workshop|rate card|subscription|invitation|member deactivated|email delivery/i);
    expect(text).toMatch(/Trip with no driver/);
  });

  it.each(["dispatcher", "supervisor"])("%s: full visible and hidden section set across the whole page", async (r) => {
    role = r;
    wrap(<SettingsPage />);
    await screen.findByText("Notifications");
    // Visible: exactly these sections, in order. No tab bar.
    expect([...document.querySelectorAll("h2")].map((h) => h.textContent)).toEqual(["Profile", "Password", "Two-step login", "Notifications", "Display", "Dashboard"]);
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
    // Hidden: every Organisation, money, banking, plan and admin-only section, anywhere on the page.
    const page = document.body.textContent ?? "";
    for (const hidden of [
      "Company profile", "Invoice banking", "Bank", "Notification defaults", "Dashboard defaults", "Current plan", "Slug",
      "Drivers and vehicles", "Subscription", "VAT", "Rate card", "My documents",
    ]) {
      expect(page, hidden).not.toContain(hidden);
    }
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
  });

  it("manager sees maintenance and finance types; never admin-only ones", async () => {
    role = "manager";
    wrap(<ProfilePage variant="ops" embedded />);
    await screen.findByText("Notifications");
    expect(document.body.textContent).toMatch(/Maintenance overdue/);
    expect(document.body.textContent).not.toMatch(/Invitations|Subscription ending/);
  });
});

describe("Driver settings", () => {
  it("shows Settings title, Profile, Password, own notification types, Theme and My documents; nothing admin-only or monetary", async () => {
    role = "driver";
    const { container } = wrap(<ProfilePage variant="driver" />);
    await screen.findByText("Notifications");
    expect(screen.getByRole("heading", { level: 1, name: "Settings" })).toBeTruthy();
    expect([...container.querySelectorAll("h2")].map((h) => h.textContent)).toEqual(["Profile", "Password", "Two-step login", "Notifications", "Display", "Dashboard", "My documents"]);
    expect(screen.getByRole("link", { name: "Open my documents" }).getAttribute("href")).toBe("/driver/documents");
    expect(screen.getByRole("group", { name: "Theme" })).toBeTruthy();

    const text = container.textContent ?? "";
    expect(text).toMatch(/Trip assigned to you/);
    expect(text).toMatch(/PrDP expiring/);
    expect(text).not.toMatch(/invoice|fuel price|maintenance|workshop|bank|rate card|subscription|invitation|Notification defaults|Organisation settings/i);
    expect(text).not.toMatch(/\bR\s?\d/);
    expect(within(container).queryByText(/\bR\s?\d/)).toBeNull();
  });
});

describe("Company manager and employee portals keep Profile, Password and Theme only", () => {
  it.each([
    ["company_manager", "ops"],
    ["employee", "employee"],
  ] as const)("%s", async (r, variant) => {
    role = r;
    const { container } = wrap(<ProfilePage variant={variant} />);
    await screen.findByText("Password");
    const headings = [...container.querySelectorAll("h2")].map((h) => h.textContent);
    expect(headings).toEqual(["Profile", "Password", "Theme"]);
    expect(container.querySelector("[data-slot='dashboard-settings']")).toBeNull();
    expect(screen.queryByText("Notifications")).toBeNull();
  });
});
