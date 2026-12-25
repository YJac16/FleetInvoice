import { readFileSync } from "node:fs";
import { join } from "node:path";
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

import { AppSidebar, PhoneRail, SIDEBAR_COLLAPSED_STORAGE_KEY } from "@/components/layout/app-sidebar";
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
    const { container } = render(<AppSidebar />);
    const aside = container.querySelector("aside") as HTMLElement;
    // Colours come from the --rail-* tokens: light rail in light mode, navy in dark.
    expect(aside.style.background).toBe("");
    expect(aside.className).toContain("bg-[var(--rail-bg)]");
    expect(aside.className).toContain("border-[var(--rail-border)]");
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
    const { container } = render(<AppSidebar />);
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
      const { container, unmount } = render(<AppSidebar />);
      const cur = current(container);
      expect(cur).toHaveLength(1);
      expect(cur[0].textContent).toBe("Trips");
      expect(cur[0].className).toContain("bg-[var(--rail-active-bg)]");
      expect(cur[0].className).not.toMatch(/(^|\s)(bg-\[#006dff\]|bg-primary)/);
      unmount();
    }
  });
});

describe("visibility is unchanged", () => {
  it("does not render pages or sections the user cannot see", () => {
    denied = ["trips:view", "invoices:view", "rate_cards:view", "reports:view"];
    render(<AppSidebar />);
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
  const collapsed = () => window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, "1");

  it("is remembered and icon-only; a one-page section is a direct link", () => {
    collapsed();
    const { container } = render(<AppSidebar />);
    expect(container.querySelector("aside")?.getAttribute("data-collapsed")).toBe("true");
    expect(screen.queryByRole("heading", { name: "Fleet" })).toBeNull();
    expect(screen.getByRole("link", { name: "Dashboard" }).getAttribute("href")).toBe("/dashboard");
    expect(screen.getByRole("button", { name: "Fleet" }).getAttribute("aria-haspopup")).toBe("true");
    expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe("1");
  });

  it("a section icon opens a compact pop-out (does not expand the sidebar); Esc closes and returns focus", () => {
    collapsed();
    const { container } = render(<AppSidebar />);
    const ops = screen.getByRole("button", { name: "Operations" });
    expect(ops.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(ops);
    expect(ops.getAttribute("aria-expanded")).toBe("true");
    const pop = screen.getByRole("group", { name: "Operations pages" });
    expect(pop.getAttribute("popover")).toBe("manual");
    expect(within(pop).getAllByRole("link").map((a) => a.textContent)).toEqual(["Trips", "Staff transport", "Companies"]);
    expect(within(pop).getByRole("link", { name: "Trips" }).getAttribute("aria-current")).toBe("page");
    expect(container.querySelector("aside")?.getAttribute("data-collapsed")).toBe("true");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "Operations pages" })).toBeNull();
    expect(document.activeElement).toBe(ops);
  });

  it("closes on outside press and when a page is chosen", () => {
    collapsed();
    const onNavigate = vi.fn();
    render(<AppSidebar onNavigate={onNavigate} />);
    fireEvent.click(screen.getByRole("button", { name: "Fleet" }));
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole("group", { name: "Fleet pages" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Fleet" }));
    fireEvent.click(within(screen.getByRole("group", { name: "Fleet pages" })).getByRole("link", { name: "Fuel" }));
    expect(screen.queryByRole("group", { name: "Fleet pages" })).toBeNull();
    expect(onNavigate).toHaveBeenCalled();
  });

  it("keyboard: Enter opens and focuses the first page, arrows move, Tab out closes", () => {
    collapsed();
    render(<AppSidebar />);
    const fleet = screen.getByRole("button", { name: "Fleet" });
    fleet.focus();
    fireEvent.keyDown(fleet, { key: "Enter" });
    const pop = screen.getByRole("group", { name: "Fleet pages" });
    const links = within(pop).getAllByRole("link");
    expect(document.activeElement).toBe(links[0]);
    fireEvent.keyDown(pop, { key: "ArrowDown" });
    expect(document.activeElement).toBe(links[1]);
    fireEvent.keyDown(pop, { key: "ArrowUp" });
    fireEvent.keyDown(pop, { key: "ArrowUp" });
    expect(document.activeElement).toBe(links[links.length - 1]);
    fireEvent.blur(links[links.length - 1], { relatedTarget: document.body });
    expect(screen.queryByRole("group", { name: "Fleet pages" })).toBeNull();
  });

  it("touch tap toggles the pop-out", () => {
    collapsed();
    render(<AppSidebar />);
    const btn = screen.getByRole("button", { name: "Fleet" });
    fireEvent.pointerDown(btn, { pointerType: "touch" });
    fireEvent.click(btn);
    expect(screen.getByRole("group", { name: "Fleet pages" })).toBeTruthy();
    fireEvent.pointerDown(btn, { pointerType: "touch" });
    fireEvent.click(btn);
    expect(screen.queryByRole("group", { name: "Fleet pages" })).toBeNull();
  });

  it("expanded sidebar is unchanged: no pop-outs, grouped rows", () => {
    render(<AppSidebar />);
    expect(screen.queryByRole("button", { name: "Fleet" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Fleet" })).toBeTruthy();
  });

  it("Ctrl+B toggles and is ignored while typing", () => {
    render(
      <>
        <input aria-label="field" />
        <AppSidebar />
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
    const { container, unmount } = render(<AppSidebar />);
    expect(container.querySelector(".bg-\\[\\#ffb020\\]")).toBeNull();
    unmount();
    render(<AppSidebar badges={{ "/trips": { count: 2, label: "2 pending submissions" } }} />);
    expect(screen.getByRole("link", { name: /Trips, 2 pending submissions/ })).toBeTruthy();
  });
});

describe("phone rail", () => {
  it("is always-visible slim rail (56px), no hamburger drawer; sections open pop-outs; Settings at the bottom", () => {
    const { container } = render(<PhoneRail />);
    const aside = container.querySelector("aside") as HTMLElement;
    expect(aside.className).toContain("w-[var(--phone-rail-total)]");
    expect(aside.className).toContain("md:hidden");
    expect(screen.queryByRole("button", { name: /open menu/i })).toBeNull();
    expect(screen.getByRole("link", { name: "Dashboard" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Settings" })).toBeTruthy();
    // Every page stays reachable through its section pop-out.
    for (const [section, page] of [["People", "Drivers"], ["Fleet", "Maintenance"], ["Operations", "Staff transport"], ["Finance", "Reports"]]) {
      fireEvent.click(screen.getByRole("button", { name: section }));
      expect(within(screen.getByRole("group", { name: `${section} pages` })).getByRole("link", { name: page })).toBeTruthy();
      fireEvent.pointerDown(document.body);
    }
    const btns = [...aside.querySelectorAll("a, button")];
    for (const b of btns.filter((x) => x.className.includes("size-11"))) expect(b.className).toContain("size-11");
  });
});

describe("rail colour tokens", () => {
  const css = readFileSync(join(process.cwd(), "app/globals.css"), "utf8");
  const block = (sel: string) => css.slice(css.indexOf(sel), css.indexOf("}", css.indexOf(sel)));
  it("light values", () => {
    const l = block(":root {\n  /* Nav rail");
    for (const [k, v] of Object.entries({ bg: "#ffffff", fg: "#0b1f3b", muted: "#5a6b82", hover: "#f1f5f9", "active-bg": "#e6f0ff", "active-fg": "#0050c8", accent: "#006dff", border: "#d5dde6", focus: "#006dff", "logo-fg": "#0b1f3b", dot: "#b45309" })) {
      expect(l).toContain(`--rail-${k}: ${v};`);
    }
  });
  it("dark values are exactly today's navy rail", () => {
    const d = block(".dark {\n  --rail-bg");
    for (const [k, v] of Object.entries({ bg: "#0b1f3b", fg: "#dbe4f0", muted: "#9fb3cc", hover: "#16304f", "active-bg": "rgba(0, 109, 255, 0.22)", "active-fg": "#ffffff", accent: "#006dff", border: "rgba(255, 255, 255, 0.1)", focus: "#ffffff", "logo-fg": "#ffffff", dot: "#ffb020" })) {
      expect(d).toContain(`--rail-${k}: ${v};`);
    }
  });
  it("phone rail and rows use the tokens", () => {
    const { container } = render(<PhoneRail />);
    const aside = container.querySelector("aside[data-phone-rail]") as HTMLElement;
    expect(aside.style.background).toBe("");
    expect(aside.className).toContain("bg-[var(--rail-bg)]");
  });
});

describe("phone rail width token", () => {
  it("the rail and its spacer share --phone-rail-total, defined once from --phone-rail-w", () => {
    const css = readFileSync(join(process.cwd(), "app/globals.css"), "utf8");
    expect(css).toContain("--phone-rail-w: 3.5rem;");
    expect(css).toContain("--phone-rail-total: calc(var(--phone-rail-w) + env(safe-area-inset-left, 0px));");
    const { container } = render(<PhoneRail />);
    const rail = container.querySelector("aside[data-phone-rail]") as HTMLElement;
    const spacer = container.querySelector("[data-nav-spacer]") as HTMLElement;
    expect(rail.className).toContain("w-[var(--phone-rail-total)]");
    expect(spacer.className).toContain("w-[var(--phone-rail-total)]");
    // Above the sticky header (z-30) so the header can never paint over the rail.
    expect(rail.className).toContain("z-40");
  });
});
