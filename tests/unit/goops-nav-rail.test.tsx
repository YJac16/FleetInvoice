import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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
import { buildSections } from "@/lib/nav-model";
import { MAIN_NAV, isNavItemVisible } from "@/lib/navigation";

beforeEach(() => {
  window.localStorage.clear();
  pathname = "/trips";
  role = "organisation_admin";
  denied = [];
  owner = false;
});
afterEach(cleanup);

const current = (c: HTMLElement) => [...c.querySelectorAll('a[aria-current="page"]')];

describe("one navy sidebar", () => {
  it("is a single navy list: icon + name rows under section labels, no filter, pins, tiles or white panel", () => {
    const { container } = render(<AppSidebar rail />);
    const aside = container.querySelector("aside") as HTMLElement;
    expect(aside.style.background).toMatch(/#0b1f3b|rgb\(11, 31, 59\)/);
    expect(screen.queryByLabelText("Filter pages")).toBeNull();
    expect(screen.queryByText("All pages")).toBeNull();
    expect(screen.queryByText("Pinned")).toBeNull();
    expect(container.querySelector(".bg-white")).toBeNull();
    for (const label of ["Overview", "People", "Fleet", "Operations", "Finance", "System"]) {
      expect(screen.getByRole("heading", { name: label })).toBeTruthy();
    }
    expect(screen.getByRole("link", { name: "Staff transport" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Settings" })).toBeTruthy();
  });

  it("is fixed, viewport height, scrolls inside itself and hides on print", () => {
    const { container } = render(<AppSidebar rail />);
    const aside = container.querySelector("aside") as HTMLElement;
    for (const c of ["fixed", "h-dvh", "print:hidden"]) expect(aside.className).toContain(c);
    expect(container.querySelector("nav[aria-label='Main']")?.className).toContain("overflow-y-auto");
    expect(container.querySelector("[data-nav-spacer]")?.className).toContain("w-60");
  });
});

describe("one highlight", () => {
  it("lights only the current row, with a soft tint, and child routes count", () => {
    for (const path of ["/trips", "/trips/123"]) {
      pathname = path;
      const { container, unmount } = render(<AppSidebar rail />);
      const cur = current(container);
      expect(cur).toHaveLength(1);
      expect(cur[0].textContent).toBe("Trips");
      expect(cur[0].className).toContain("rgba(0,109,255,.22)");
      expect(cur[0].className).not.toMatch(/(^|\s)(bg-\[#006dff\]|bg-primary)/);
      unmount();
    }
  });
});

describe("visibility is unchanged", () => {
  it("does not render pages or sections the user cannot see", () => {
    denied = ["trips:view", "invoices:view", "rate_cards:view", "reports:view"];
    render(<AppSidebar rail />);
    expect(screen.queryByRole("link", { name: "Trips" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Invoices" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Finance" })).toBeNull();
    expect(screen.getByRole("link", { name: "Dashboard" })).toBeTruthy();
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
    }
  });
});

describe("collapsed rail", () => {
  it("is remembered, icon-only, and a section icon expands the sidebar again", () => {
    window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, "1");
    const { container } = render(<AppSidebar rail />);
    expect(container.querySelector("aside")?.getAttribute("data-collapsed")).toBe("true");
    expect(screen.queryByRole("heading", { name: "Fleet" })).toBeNull();
    // A one-page section is a direct link.
    expect(screen.getByRole("link", { name: "Dashboard" }).getAttribute("href")).toBe("/dashboard");
    fireEvent.click(screen.getByRole("button", { name: "Fleet: expand sidebar" }));
    expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe("0");
    expect(screen.getByRole("heading", { name: "Fleet" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBeTruthy();
  });

  it("Ctrl+B toggles and is ignored while typing", () => {
    render(
      <>
        <input aria-label="field" />
        <AppSidebar rail />
      </>
    );
    fireEvent.keyDown(screen.getByLabelText("field"), { key: "b", ctrlKey: true });
    expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBeNull();
    fireEvent.keyDown(document.body, { key: "b", ctrlKey: true });
    expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe("1");
  });
});

describe("badges", () => {
  it("draws no badge unless a real count is passed, and labels it for screen readers", () => {
    const { container, unmount } = render(<AppSidebar rail />);
    expect(container.querySelector(".bg-\\[\\#ffb020\\]")).toBeNull();
    unmount();
    render(<AppSidebar rail badges={{ "/trips": { count: 2, label: "2 pending submissions" } }} />);
    expect(screen.getByRole("link", { name: /Trips, 2 pending submissions/ })).toBeTruthy();
  });
});

describe("phone drawer", () => {
  it("is one navy list with logo + close, no rail, tiles, heading or filter; Settings at the bottom", () => {
    const onNavigate = vi.fn();
    const { container } = render(<AppSidebar onNavigate={onNavigate} />);
    expect(screen.queryByLabelText("Filter pages")).toBeNull();
    expect(screen.queryByText("All pages")).toBeNull();
    expect(container.querySelector('[aria-label="Sections"]')).toBeNull();
    expect(container.querySelector(".bg-white")).toBeNull();
    expect(screen.getByRole("heading", { name: "Operations" })).toBeTruthy();
    expect(current(container).map((a) => a.textContent)).toEqual(["Trips"]);
    expect(within(container.querySelector("div.border-t") as HTMLElement).getByRole("link", { name: "Settings" })).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "Fuel" }));
    fireEvent.click(screen.getByRole("button", { name: "Close menu" }));
    expect(onNavigate).toHaveBeenCalledTimes(2);
  });
});
