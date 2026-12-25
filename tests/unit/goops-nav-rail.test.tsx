import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppRole } from "@/lib/constants";
import { hasPermission } from "@/lib/permissions";

let pathname = "/trips";
let role: AppRole = "organisation_admin";
let denied: string[] = [];
let owner = false;

vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/layout/org-context", () => ({
  useOrg: () => ({
    can: (p: string) => !denied.includes(p) && hasPermission(role, p as never, owner),
    canModule: () => true,
    isPlatformOwner: owner,
  }),
}));

import { AppSidebar, SIDEBAR_COLLAPSED_STORAGE_KEY } from "@/components/layout/app-sidebar";
import { buildSections, buildPins, isLit } from "@/lib/nav-model";
import { MAIN_NAV, isNavItemVisible } from "@/lib/navigation";

beforeEach(() => {
  window.localStorage.clear();
  pathname = "/trips";
  role = "organisation_admin";
  denied = [];
  owner = false;
});
afterEach(cleanup);

const lit = (c: HTMLElement) => [...c.querySelectorAll('[data-lit="true"]')];
const labelOf = (el: Element) => el.textContent?.replace(/\s+/g, " ").trim();

describe("single highlight", () => {
  it("lights only the Trips pin when Trips is current (pinned)", () => {
    const { container } = render(<AppSidebar rail />);
    const on = lit(container);
    expect(on).toHaveLength(1);
    expect(labelOf(on[0])).toBe("Trips");
    expect(on[0].closest('[aria-label="Pinned"]')).toBeTruthy();
    // Operations section button stays plain, every Trips link keeps aria-current.
    expect(screen.getByRole("button", { name: "Operations" }).getAttribute("data-lit")).toBeNull();
    const current = container.querySelectorAll('a[aria-current="page"]');
    expect(current.length).toBeGreaterThanOrEqual(3);
    current.forEach((a) => expect(a.getAttribute("href")).toBe("/trips"));
  });

  it("treats a child route as the page", () => {
    pathname = "/trips/123";
    const { container } = render(<AppSidebar rail />);
    expect(lit(container)).toHaveLength(1);
    expect(container.querySelectorAll('a[aria-current="page"]').length).toBeGreaterThanOrEqual(3);
  });

  it("lights the row and the section button when the page is not pinned", () => {
    pathname = "/vehicles";
    const { container } = render(<AppSidebar rail />);
    const labels = lit(container).map(labelOf).sort();
    expect(labels).toEqual(["Fleet", "Vehicles"]);
  });

  it("isLit never lights more than the pin for a pinned page", () => {
    const active = { href: "/fuel", sectionId: "fleet" as const, pinned: true };
    expect(isLit("pin", { href: "/fuel" }, active)).toBe(true);
    expect(isLit("section", { sectionId: "fleet" }, active)).toBe(false);
    expect(isLit("row", { href: "/fuel" }, active)).toBe(false);
  });
});

describe("visibility is unchanged", () => {
  it("does not render pins the user cannot see, nor empty sections", () => {
    denied = ["trips:view", "invoices:view", "rate_cards:view", "reports:view"];
    const { container } = render(<AppSidebar rail />);
    const pins = within(container.querySelector('[aria-label="Pinned"]') as HTMLElement);
    expect(pins.queryByRole("link", { name: "Trips" })).toBeNull();
    expect(pins.queryByRole("link", { name: "Invoices" })).toBeNull();
    expect(pins.getByRole("link", { name: "Dashboard" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Finance" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Staff transport" })).toBeNull();
  });

  it("Operations merges Planning, Ops and Places without changing who sees what", () => {
    const roles: Array<[AppRole, boolean]> = [
      ["organisation_admin", false],
      ["manager", false],
      ["platform_owner", true],
    ];
    for (const [r, isOwner] of roles) {
      const ctx = { role: r, isPlatformOwner: isOwner, entitledModules: "all" as const };
      const visible = MAIN_NAV.filter((i) => isNavItemVisible(i, ctx));
      const sections = buildSections(visible);
      const shown = sections.flatMap((s) => s.items.map((i) => i.href)).sort();
      expect(shown).toEqual(visible.map((i) => i.href).sort());
      const ops = sections.find((s) => s.id === "operations");
      if (!isOwner && r === "organisation_admin") {
        expect(ops?.items.map((i) => i.href)).toEqual(["/trips", "/staff-transport", "/companies"]);
      }
      expect(buildPins(visible).every((p) => visible.includes(p))).toBe(true);
    }
  });

  it("a section with one page is a direct link with an 'opens' tooltip", () => {
    render(<AppSidebar rail />);
    const link = screen.getByRole("link", { name: "System" });
    expect(link.getAttribute("href")).toBe("/subscriptions");
    fireEvent.mouseEnter(link.parentElement as HTMLElement);
    expect(screen.getByRole("tooltip").textContent).toBe("Opens Membership");
  });
});

describe("collapsed rail", () => {
  it("is remembered, shows a flyout on focus and Esc closes it and returns focus", () => {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, "1");
    render(<AppSidebar rail />);
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBeTruthy();
    expect(screen.queryByLabelText("Filter pages")).toBeNull();
    const ops = screen.getByRole("button", { name: "Operations" });
    act(() => ops.focus());
    fireEvent.focus(ops);
    const fly = screen.getByRole("group", { name: "Operations pages" });
    expect(within(fly).getByRole("link", { name: "Staff transport" })).toBeTruthy();
    fireEvent.keyDown(fly, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Operations pages" })).toBeNull();
    expect(document.activeElement).toBe(ops);
  });

  it("Ctrl+B toggles and is ignored while typing", () => {
    render(<AppSidebar rail />);
    fireEvent.keyDown(screen.getByLabelText("Filter pages"), { key: "b", ctrlKey: true });
    expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBeNull();
    fireEvent.keyDown(document.body, { key: "b", ctrlKey: true });
    expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe("1");
  });
});

describe("badges and layout", () => {
  it("draws no badge unless a real count is passed, and labels it for screen readers", () => {
    const { container, unmount } = render(<AppSidebar rail />);
    expect(container.querySelector(".bg-\\[\\#ffb020\\]")).toBeNull();
    unmount();
    render(<AppSidebar rail badges={{ "/trips": { count: 2, label: "2 delayed trips" } }} />);
    expect(screen.getAllByText(/2 delayed trips/).length).toBeGreaterThan(0);
  });

  it("is fixed in place, viewport height, scrolls inside itself and hides on print", () => {
    const { container } = render(<AppSidebar rail />);
    const aside = container.querySelector("aside") as HTMLElement;
    for (const c of ["fixed", "inset-y-0", "h-dvh", "print:hidden"]) expect(aside.className).toContain(c);
    // The fixed rail keeps its place in the layout through an in-flow spacer.
    const spacer = container.querySelector("[data-nav-spacer]") as HTMLElement;
    expect(spacer).toBeTruthy();
    expect(spacer.className).toContain("w-[308px]");
    expect(container.querySelector("nav[aria-label='Primary']")?.className).toContain("overflow-y-auto");
    expect(container.querySelector("[data-nav-list]")?.className).toContain("overflow-y-auto");
  });
});

describe("mobile drawer", () => {
  it("has pinned tiles, one highlight, Settings and closes on navigate", () => {
    const onNavigate = vi.fn();
    const { container } = render(<AppSidebar onNavigate={onNavigate} />);
    expect(lit(container).map(labelOf)).toEqual(["Trips"]);
    expect(screen.getByRole("link", { name: "Settings" })).toBeTruthy();
    fireEvent.click(within(container.querySelector('[aria-label="Pinned pages"]') as HTMLElement).getByRole("link", { name: "Fuel" }));
    expect(onNavigate).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close menu" }));
    expect(onNavigate).toHaveBeenCalledTimes(2);
  });
});
