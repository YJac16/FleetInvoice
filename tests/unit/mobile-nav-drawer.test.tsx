import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { hasPermission } from "@/lib/permissions";

let pathname = "/trips";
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
    can: (p: string) => hasPermission("organisation_admin", p as never, false),
    canModule: () => true,
    isPlatformOwner: false,
  }),
}));

import { MobileNav } from "@/components/layout/mobile-nav";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

beforeEach(() => {
  pathname = "/trips";
});
afterEach(cleanup);

describe("mobile nav drawer (below 768px)", () => {
  it("has a 44px menu button, labelled, shown only below md", () => {
    render(<MobileNav />);
    const btn = screen.getByRole("button", { name: "Open menu" });
    expect(btn.className).toContain("size-11");
    expect(btn.className).toContain("md:hidden");
  });

  it("opens a labelled, grouped drawer with the active page marked and a Settings link", () => {
    render(<MobileNav />);
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain("md:hidden");
    expect(within(dialog).getByRole("navigation", { name: "Main" })).toBeTruthy();
    const groups = within(dialog).getAllByRole("group");
    expect(groups.length).toBeGreaterThan(2);
    for (const g of groups) expect(g.getAttribute("aria-labelledby")).toMatch(/^mnav-/);
    const current = [...dialog.querySelectorAll('a[aria-current="page"]')];
    expect(current).toHaveLength(1);
    expect(current[0].textContent).toContain("Trips");
    expect(within(dialog).getByRole("link", { name: "Settings" })).toBeTruthy();
    // tap targets: the nav list and the Settings footer force every row to at least 44px
    expect(within(dialog).getByRole("navigation", { name: "Main" }).className).toContain("[&_a]:min-h-11");
    expect(within(dialog).getByRole("link", { name: "Settings" }).parentElement!.className).toContain("[&_a]:min-h-11");
  });

  it("uses the semantic rail tokens and respects reduced motion", () => {
    render(<MobileNav />);
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain("bg-[var(--rail-bg)]");
    expect(dialog.className).toContain("motion-reduce:transition-none");
  });

  it("closes on Escape", async () => {
    render(<MobileNav />);
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    await act(async () => {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    });
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("closes on route change and when a link is chosen", async () => {
    const { rerender } = render(<MobileNav />);
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    pathname = "/drivers";
    rerender(<MobileNav />);
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("link", { name: "Settings" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("office shell has no persistent phone rail", () => {
  it("AppShell renders no PhoneRail; the header carries the menu; desktop sidebar stays md+", () => {
    const shell = read("components/layout/app-shell.tsx");
    expect(shell).not.toContain("PhoneRail");
    expect(shell).toContain("hidden shrink-0 self-stretch md:flex");
    expect(read("components/layout/app-header.tsx")).toContain("<MobileNav />");
    expect(read("components/layout/app-sidebar.tsx")).not.toContain("data-phone-rail");
    expect(read("app/globals.css")).not.toContain("--phone-rail");
  });
});
