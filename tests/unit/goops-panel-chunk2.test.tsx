// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { hasPermission } from "@/lib/permissions";

let mobile = false;
let role = "organisation_admin";
const push = vi.fn();
const signOutSvc = vi.fn();
const markSigningOut = vi.fn();
const removeThisDevice = vi.fn(async () => undefined);

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn(), push }),
  usePathname: () => "/trips",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/features/notifications/actions", () => ({ getServerAlertData: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({ auth: { signOut: vi.fn() } }) }));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "system", setTheme: vi.fn(), resolvedTheme: "light" }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/use-active-org-id", () => ({ useActiveOrgId: () => "o1" }));
vi.mock("@/components/layout/org-context", () => ({
  useOrg: () => ({
    can: (p: string) => hasPermission(role as never, p as never, false),
    canModule: () => true,
    entitledModules: "all",
    activeRole: role,
    isPlatformOwner: false,
    activeOrganisationId: "o1",
    profile: { id: "u1" },
  }),
}));
const NO_ACTORS = {};
vi.mock("@/hooks/use-org-actor-names", () => ({ useOrgActorNames: () => NO_ACTORS }));
vi.mock("@/hooks/use-preserved-range-href", () => ({ usePreservedRangeHref: () => (h: string) => h }));
vi.mock("@/hooks/use-date-range-filter", () => ({
  useDateRangeFilter: () => ({
    range: { preset: "this_week", from: "2026-12-21", to: "2026-12-27", toExclusive: "2026-12-28" },
    setPreset: vi.fn(),
    setCustomRange: vi.fn(),
  }),
}));
const trip = {
  id: "t1",
  status: "planned",
  planned_start: "2026-12-25T08:00:00Z",
  planned_end: "2026-12-25T10:00:00Z",
  notes: null,
  area_text: "Sandton",
  service_locations: null,
  routes: { name: "Route Alpha" },
  companies: { name: "Acme" },
  trip_assignments: [],
};
vi.mock("@/hooks/use-trips-list-query", () => ({
  useTripsListQuery: () => ({
    trips: [trip],
    data: [trip],
    isPending: false,
    isFetching: false,
    isPlaceholderData: false,
    isLoading: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
  }),
}));
const cancelTrip = vi.fn<(id: string) => Promise<void>>(async () => undefined);
vi.mock("@/services/trips.service", () => ({ cancelTrip: (id: string) => cancelTrip(id), orgHasAnyTrips: vi.fn(async () => true) }));
vi.mock("@/services/driver-submitted-trips.service", () => ({ countPendingDriverSubmissions: vi.fn(async () => 0) }));
vi.mock("@/features/settings/components/csv-export-button", () => ({ CsvExportButton: () => null }));
vi.mock("@/features/trips/components/assign-staff-trip-dialog", () => ({ AssignStaffTripDialog: () => null }));
vi.mock("@/features/trips/components/pending-driver-trips-panel", () => ({ PendingDriverTripsPanel: () => null }));
vi.mock("@/features/trips/components/assign-trip-dialog", () => ({ AssignTripDialog: () => null }));
vi.mock("@/features/trips/components/generate-trips-dialog", () => ({ GenerateTripsDialog: () => null }));
vi.mock("@/features/trips/components/trip-locations-dialog", () => ({ TripLocationsDialog: () => null }));
vi.mock("@/features/trips/components/trip-passengers-dialog", () => ({ TripPassengersDialog: () => null }));

// Profile page
vi.mock("@/services/profile.service", () => ({
  getProfile: vi.fn(async () => ({ id: "u1", full_name: "Demo Driver", phone: "", email: "d@example.com", avatar_url: null })),
  getMyEmployeeRecord: vi.fn(),
  syncDriverSelfContact: vi.fn(),
  updateMyEmployeeHome: vi.fn(),
  updateProfile: vi.fn(),
  uploadAvatar: vi.fn(),
}));
vi.mock("@/services/user-preferences.service", () => ({ getMyPreferences: vi.fn(async () => ({ theme: null, table_density: "comfortable", default_landing_path: null })), saveMyPreferences: vi.fn() }));
vi.mock("@/services/mfa.service", () => ({ listTotpFactors: vi.fn(async () => []), startTotpEnrolment: vi.fn(), verifyTotpCode: vi.fn(), removeTotpFactor: vi.fn() }));
vi.mock("@/services/auth.service", () => ({ signOut: () => signOutSvc() }));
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
vi.mock("@/features/driver-portal/hooks/use-driver-heartbeat", () => ({
  useDriverPresence: () => ({ state: "online", lastBeatAt: null, markSigningOut }),
  DriverPresenceProvider: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/lib/push/client", async (importOriginal) => ({ ...(await importOriginal() as Record<string, unknown>), removeThisDevice: () => removeThisDevice() }));

import { MobileFilters, filtersLabel } from "@/components/shared/mobile-filters";
import { RowActionsMenu } from "@/components/shared/row-actions-menu";
import { IncidentDeadlineBanner } from "@/features/incidents/components/incident-deadline-banner";
import { activeFilterCount } from "@/features/incidents/components/incidents-list-page";
import { deadlineView } from "@/features/incidents/lib/form";
import { DEFAULT_FILTERS } from "@/features/incidents/lib/office";
import { ProfilePage } from "@/features/profile/components/profile-page";
import { TripsPage } from "@/features/trips/components/trips-page";
import { driverDockHidden } from "@/components/layout/driver-shell";
import { formatDateTimeParts, formatSastDateTime } from "@/lib/incidents/deadline";

const wrap = (ui: React.ReactElement) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

beforeEach(() => {
  mobile = false;
  role = "organisation_admin";
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: query.includes("max-width: 767px") ? mobile : false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
      onchange: null,
    }),
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("incident date and time format", () => {
  it("shows one format: 25 Dec 2026 · 22:49 (SAST, 24 hour)", () => {
    expect(formatSastDateTime("2026-12-25T20:49:00Z")).toBe("25 Dec 2026 · 22:49");
    expect(formatSastDateTime("2026-01-03T08:05:00Z")).toBe("3 Jan 2026 · 10:05");
    expect(formatDateTimeParts("2026-12-25", "22:49")).toBe("25 Dec 2026 · 22:49");
    expect(formatDateTimeParts("", "22:49")).toBe("");
    expect(formatDateTimeParts("2026-12-25", "")).toBe("");
  });
});

describe("merged incident deadline banner", () => {
  it("renders one primary banner with the 24h and legal detail underneath", () => {
    const view = deadlineView(
      { occurredAt: "2026-12-25T20:49:00Z", anyInjuryOrFatality: false, reportedAtScene: false, policeReported: false },
      new Date("2026-12-26T08:00:00Z")
    );
    render(<IncidentDeadlineBanner view={view} policeReported={false} />);
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(screen.getAllByTestId("legal-deadline-banner")).toHaveLength(1);
    expect(screen.queryByTestId("nudge-banner")).toBeNull();
    expect(screen.getByTestId("legal-deadline-banner")).toHaveTextContent(/Police report due in/);
    const detail = screen.getByTestId("deadline-detail");
    expect(detail).toHaveTextContent("within 24 hours");
    expect(detail).toHaveTextContent(/\d{1,2} [A-Z][a-z]{2} \d{4} · \d{2}:\d{2} SAST/);
    expect(detail).not.toHaveTextContent(/\d{2}\/\d{2}\/\d{4}/);
  });
});

describe("driver dock on form routes", () => {
  it("hides the dock only on the new-incident form", () => {
    expect(driverDockHidden("/driver/incidents/new")).toBe(true);
    expect(driverDockHidden("/driver/incidents")).toBe(false);
    expect(driverDockHidden("/driver")).toBe(false);
  });
});

describe("Filters (n) sheet", () => {
  it("labels with the active count", () => {
    expect(filtersLabel(0)).toBe("Filters");
    expect(filtersLabel(3)).toBe("Filters (3)");
    expect(activeFilterCount(DEFAULT_FILTERS)).toBe(0);
    expect(activeFilterCount({ ...DEFAULT_FILTERS, vehicleId: "v1", police: "overdue" })).toBe(2);
  });

  it("mobile: only a Filters (n) button; the sheet holds the filters with Reset and Done", async () => {
    mobile = true;
    const onReset = vi.fn();
    render(
      <MobileFilters activeCount={2} onReset={onReset}>
        <label>
          Vehicle
          <select />
        </label>
      </MobileFilters>
    );
    const trigger = await screen.findByRole("button", { name: "Filters (2)" });
    expect(trigger.className).toContain("min-h-11");
    expect(screen.queryByLabelText("Vehicle")).toBeNull();
    fireEvent.click(trigger);
    const sheet = await screen.findByTestId("mobile-filters-sheet");
    expect(within(sheet).getByLabelText("Vehicle")).toBeInTheDocument();
    const reset = within(sheet).getByRole("button", { name: "Reset" });
    expect(reset.className).toContain("min-h-11");
    fireEvent.click(reset);
    expect(onReset).toHaveBeenCalled();
    expect(within(sheet).getByRole("button", { name: "Done" }).className).toContain("min-h-11");
  });

  it("desktop: filters render inline with no Filters button", () => {
    mobile = false;
    render(
      <MobileFilters activeCount={0} onReset={() => undefined}>
        <label>
          Vehicle
          <select />
        </label>
      </MobileFilters>
    );
    expect(screen.getByLabelText("Vehicle")).toBeInTheDocument();
    expect(screen.queryByTestId("mobile-filters-trigger")).toBeNull();
  });
});

describe("row actions menu", () => {
  it("one primary button plus a 44px overflow menu with a red Cancel last", async () => {
    const onCancel = vi.fn();
    const onPassengers = vi.fn();
    render(
      <RowActionsMenu
        label="More actions for Route"
        primary={{ label: "Assign", onClick: vi.fn() }}
        actions={[
          { key: "p", label: "Passengers", onSelect: onPassengers },
          { key: "c", label: "Cancel trip", destructive: true, onSelect: onCancel },
        ]}
      />
    );
    expect(screen.getByRole("button", { name: "Assign" }).className).toContain("min-h-11");
    const more = screen.getByRole("button", { name: "More actions for Route" });
    expect(more.className).toContain("size-11");
    fireEvent.click(more);
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((i) => i.textContent)).toEqual(["Passengers", "Cancel trip"]);
    expect(items[1]).toHaveAttribute("data-variant", "destructive");
    fireEvent.click(items[1]);
    expect(onCancel).toHaveBeenCalled();
  });
});

describe("Trips row actions", () => {
  it("no row of text links: Assign + ⋯ menu; Cancel asks for confirmation before cancelling", async () => {
    wrap(<TripsPage />);
    expect(await screen.findByText("Route Alpha")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Locations" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(screen.getByRole("button", { name: "Assign" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /More actions for/ }));
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((m) => m.textContent)).toEqual(["Passengers", "Locations", "Cancel trip"]);
    fireEvent.click(items[2]);
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("Cancel trip?")).toBeInTheDocument();
    expect(cancelTrip).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel trip" }));
    await waitFor(() => expect(cancelTrip).toHaveBeenCalledWith("t1"));
  });

  it("mobile: search and a Filters button sit above the rows; date range moves into the sheet", async () => {
    mobile = true;
    wrap(<TripsPage />);
    expect(await screen.findByRole("button", { name: "Filters" })).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Search…")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Filter by date range" })).toBeNull();
  });
});

describe("Driver profile", () => {
  it("is headed Profile (not Settings) and holds Sign out", async () => {
    role = "driver";
    wrap(<ProfilePage variant="driver" />);
    expect(await screen.findByRole("heading", { level: 1, name: "Profile" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1, name: "Settings" })).toBeNull();
    const out = await screen.findByRole("button", { name: "Sign out" });
    expect(out.className).toContain("min-h-11");
    fireEvent.click(out);
    await waitFor(() => expect(signOutSvc).toHaveBeenCalled());
    expect(markSigningOut).toHaveBeenCalled();
    expect(removeThisDevice).toHaveBeenCalled();
  });
});
