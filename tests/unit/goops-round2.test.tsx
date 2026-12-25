import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => "/maintenance/vehicles",
  useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams("months=6&owner=all"),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
let perms: string[] = ["trips:manage", "maintenance:view", "vehicles:view", "drivers:view"];
vi.mock("@/components/layout/org-context", () => ({
  useOrg: () => ({
    can: (p: string) => perms.includes(p),
    canModule: () => true,
    isPlatformOwner: false,
    activeOrganisationId: "org-1",
  }),
}));

import { NavBadgesProvider, publishMaintenanceOverdue, useNavBadges } from "@/components/layout/nav-badges";
import { PendingProvider, PendingRegion, usePendingNavigation } from "@/components/shared/pending-navigation";
import { MaintenanceDueCard } from "@/features/dashboard/components/maintenance-due-card";
import { buildMaintenanceCard } from "@/features/dashboard/lib/maintenance-card";
import { WorthKeepingFilters } from "@/features/maintenance/components/worth-keeping-filters";
import { queryKeys } from "@/utils/query";

afterEach(() => {
  cleanup();
  replace.mockReset();
});

const due = (o: Record<string, unknown>) => ({
  key: "k",
  vehicle_label: "CA 000-001",
  category_name: "Oil change",
  last_bill_date: "2026-06-01",
  dueKm: null,
  dueDate: null,
  overdue: false,
  hasEstimate: true,
  lastOdometerKm: null,
  currentKm: null,
  ...o,
});

describe("dashboard Maintenance due card", () => {
  const today = "2026-12-01";
  const rows = [
    due({ key: "ok1", dueDate: "2027-06-01" }),
    due({ key: "soon", dueDate: "2026-12-10" }),
    due({ key: "over", overdue: true, dueDate: "2026-11-01", dueKm: 90000, lastOdometerKm: 80000, currentKm: 91000 }),
    due({ key: "none", hasEstimate: false }),
    due({ key: "ok2", dueDate: "2027-07-01" }),
    due({ key: "ok3", dueDate: "2027-08-01" }),
    due({ key: "ok4", dueDate: "2027-09-01" }),
  ];

  it("sorts overdue, then due soon, then the rest; at most 5 rows", () => {
    const card = buildMaintenanceCard(rows, today, { hasIntervals: true, canEditIntervals: true });
    expect(card.rows.map((r) => r.key)).toEqual(["over", "soon", "ok1", "ok2", "ok3"]);
    expect(card.overdue).toBe(1);
    expect(card.dueSoon).toBe(1);
    expect(card.total).toBe(7);
  });

  it("labels every figure as an estimate, has a View all link and shows no rand amounts", () => {
    const data = buildMaintenanceCard(rows, today, { hasIntervals: true, canEditIntervals: false });
    const { container } = render(<MaintenanceDueCard data={data} />);
    expect(screen.getByText(/Due at ~90,000 km|Due at ~90\s?000 km/)).toBeTruthy();
    expect(screen.getAllByText("estimate").length).toBeGreaterThanOrEqual(data.rows.length - 1);
    expect(screen.getByRole("link", { name: /View all/ }).getAttribute("href")).toBe("/maintenance/due");
    expect(container.textContent).not.toMatch(/R\s?\d/);
    expect(container.querySelector('[role="progressbar"]')).toBeTruthy();
  });

  it("says 'Not enough readings' instead of guessing", () => {
    const data = buildMaintenanceCard([due({ hasEstimate: false })], today, { hasIntervals: true, canEditIntervals: true });
    render(<MaintenanceDueCard data={data} />);
    expect(screen.getByText("Not enough readings")).toBeTruthy();
  });

  it("asks admins to set intervals when the org has none (no invented defaults)", () => {
    const data = buildMaintenanceCard([], today, { hasIntervals: false, canEditIntervals: true });
    render(<MaintenanceDueCard data={data} />);
    expect(screen.getByRole("link", { name: "Set service intervals" }).getAttribute("href")).toContain("/maintenance/due#");
  });
});

function Probe() {
  const badges = useNavBadges();
  return <pre data-testid="b">{JSON.stringify(badges)}</pre>;
}
function withProviders(qc: QueryClient) {
  return render(
    <QueryClientProvider client={qc}>
      <NavBadgesProvider>
        <Probe />
      </NavBadgesProvider>
    </QueryClientProvider>
  );
}

describe("nav badges (cache only)", () => {
  it("shows nothing when no count is cached or the count is 0", () => {
    const qc = new QueryClient();
    qc.setQueryData([...queryKeys.pendingDriverSubmissions("org-1"), "count"], 0);
    withProviders(qc);
    expect(screen.getByTestId("b").textContent).toBe("{}");
  });

  it("uses counts other screens already loaded, labelled, and respects permissions", async () => {
    const qc = new QueryClient();
    qc.setQueryData([...queryKeys.pendingDriverSubmissions("org-1"), "count"], 3);
    publishMaintenanceOverdue(qc, "org-1", 2);
    qc.setQueryData(["dashboard-summary", "org-1", {}], { vehiclesDue: { overdue: 1, dueSoon: 0 } });
    const { unmount } = withProviders(qc);
    await waitFor(() => expect(screen.getByTestId("b").textContent).toContain("/trips"));
    const parsed = JSON.parse(screen.getByTestId("b").textContent!);
    expect(parsed["/trips"]).toEqual({ count: 3, label: "3 pending driver submissions" });
    expect(parsed["/maintenance"].label).toBe("2 maintenance items overdue");
    expect(parsed["/compliance"].label).toBe("1 vehicle paper overdue");
    unmount();
    perms = ["maintenance:view"];
    withProviders(qc);
    await waitFor(() => expect(Object.keys(JSON.parse(screen.getByTestId("b").textContent!))).toEqual(["/maintenance"]));
    perms = ["trips:manage", "maintenance:view", "vehicles:view", "drivers:view"];
  });
});

describe("loading state when results change", () => {
  it("PendingRegion shows the loader and aria-busy straight away, then clears", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    function Trigger() {
      const { run } = usePendingNavigation();
      return <button onClick={() => run(async () => void (await gate))}>go</button>;
    }
    const { container } = render(
      <PendingProvider>
        <Trigger />
        <PendingRegion>
          <p>old results</p>
        </PendingRegion>
      </PendingProvider>
    );
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    fireEvent.click(screen.getByText("go"));
    await waitFor(() => expect(container.querySelector('[aria-busy="true"]')).toBeTruthy());
    expect(screen.getByRole("status", { name: "Updating results" })).toBeTruthy();
    await act(async () => release());
    await waitFor(() => expect(container.querySelector('[aria-busy="true"]')).toBeNull());
  });

  it("Worth keeping filters navigate inside a transition", async () => {
    render(
      <PendingProvider>
        <WorthKeepingFilters months={6} owner="all" />
      </PendingProvider>
    );
    const owner = screen.getByLabelText("Owner") as HTMLSelectElement;
    fireEvent.change(owner, { target: { value: "fadia" } });
    // (In the app the transition stays pending until the server answers, so the
    // optimistic value holds; the mocked router returns at once.)
    expect(replace).toHaveBeenCalledWith("/maintenance/vehicles?months=6&owner=fadia");
  });
});
