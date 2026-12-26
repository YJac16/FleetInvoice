import { readFileSync } from "node:fs";
import path from "node:path";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let mockPath = "/dashboard";
vi.mock("next/navigation", () => ({
  usePathname: () => mockPath,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

import {
  NavigationPendingRegion,
  getNavigationPending,
  setNavigationPending,
} from "@/components/navigation/navigation-pending";
import { NAV_FALLBACK_MS, RouteProgressBar } from "@/components/navigation/route-progress-bar";

function Harness() {
  const qc = React.useMemo(() => new QueryClient(), []);
  return (
    <QueryClientProvider client={qc}>
      <RouteProgressBar />
      {/* like next/link: it calls preventDefault itself, the bar must still start */}
      <div onClick={(e) => e.preventDefault()}>
      {/* desktop sidebar */}
      <nav aria-label="Sidebar">
        <a href="/trips">Trips</a>
        <a href="/dashboard">Same</a>
        <a href="/dashboard?x=1">Same path, new query</a>
        <a href="/dashboard#top">Hash only</a>
        <a href="#frag">Fragment</a>
        <a href="https://example.com/x">External</a>
        <a href="/trips" target="_blank">Blank</a>
        <a href="/file.pdf" download>Download</a>
        <a href="mailto:a@b.co">Mail</a>
        <a href="tel:0115550123">Tel</a>
      </nav>
      {/* mobile drawer (portal-like, outside the nav) */}
      <div role="dialog" aria-label="Main menu">
        <a href="/vehicles">Vehicles</a>
      </div>
      {/* driver dock */}
      <nav data-dock="" aria-label="Driver">
        <a href="/driver/fuel"><span>Fuel</span></a>
      </nav>
      </div>
      <NavigationPendingRegion>
        <p>content</p>
      </NavigationPendingRegion>
    </QueryClientProvider>
  );
}

const bar = () => screen.getByTestId("route-progress");
const active = () => bar().getAttribute("data-active") === "true";

beforeEach(() => {
  vi.useFakeTimers();
  mockPath = "/dashboard";
  window.history.replaceState({}, "", "/dashboard");
  setNavigationPending(false);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setNavigationPending(false);
});

describe("RouteProgressBar: starts instantly on internal navigation clicks", () => {
  it.each([
    ["desktop sidebar", "Trips"],
    ["mobile drawer", "Vehicles"],
    ["driver dock (click lands on inner span)", "Fuel"],
  ])("%s", (_n, label) => {
    render(<Harness />);
    expect(active()).toBe(false);
    fireEvent.click(screen.getByText(label));
    expect(active()).toBe(true);
    expect(getNavigationPending()).toBe(true);
    expect(screen.getByTestId("nav-pending-pill")).toBeInTheDocument();
  });

  it("is a 3px, high z-index, glowing GoOps-blue bar", () => {
    render(<Harness />);
    expect(bar().className).toMatch(/h-\[3px\]/);
    expect(bar().className).toMatch(/z-\[200\]/);
    const fill = screen.getByTestId("route-progress-fill");
    expect(fill.className).toMatch(/#006dff/);
    expect(fill.className).toMatch(/shadow-/);
  });
});

describe("RouteProgressBar: ignores clicks that will not navigate", () => {
  it.each([
    "Same",
    "Hash only",
    "Fragment",
    "External",
    "Blank",
    "Download",
    "Mail",
    "Tel",
  ])("ignores %s", (label) => {
    render(<Harness />);
    fireEvent.click(screen.getByText(label));
    expect(active()).toBe(false);
    expect(getNavigationPending()).toBe(false);
  });

  it("ignores modified and non-left clicks", () => {
    render(<Harness />);
    const a = screen.getByText("Trips");
    for (const init of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
      fireEvent.click(a, init);
      expect(active()).toBe(false);
    }
  });

  it("same path with a different query does navigate", () => {
    render(<Harness />);
    fireEvent.click(screen.getByText("Same path, new query"));
    expect(active()).toBe(true);
  });

  it("same path + query as the current URL is ignored", () => {
    window.history.replaceState({}, "", "/dashboard?x=1");
    render(<Harness />);
    fireEvent.click(screen.getByText("Same path, new query"));
    expect(active()).toBe(false);
  });
});

describe("RouteProgressBar: completion and cleanup", () => {
  it("completes and fades out after the pathname changes", () => {
    const { rerender } = render(<Harness />);
    fireEvent.click(screen.getByText("Trips"));
    act(() => vi.advanceTimersByTime(2000));
    // still waiting for the route: bar stays on, never completes early
    expect(active()).toBe(true);
    expect(screen.getByTestId("route-progress-fill").style.width).not.toBe("100%");

    mockPath = "/trips";
    rerender(<Harness />);
    expect(getNavigationPending()).toBe(false);
    expect(screen.queryByTestId("nav-pending-pill")).toBeNull();

    // step the clock so React flushes between timers, as in a real browser
    for (let i = 0; i < 15; i++) act(() => vi.advanceTimersByTime(100));
    expect(active()).toBe(false);
    expect(screen.getByTestId("route-progress-fill").style.width).toBe("0%");
  });

  it("fallback timeout clears a navigation that never arrives", () => {
    render(<Harness />);
    fireEvent.click(screen.getByText("Trips"));
    act(() => vi.advanceTimersByTime(NAV_FALLBACK_MS - 100));
    expect(getNavigationPending()).toBe(true);
    act(() => vi.advanceTimersByTime(200));
    expect(getNavigationPending()).toBe(false);
    expect(screen.queryByTestId("nav-pending-pill")).toBeNull();
    act(() => vi.advanceTimersByTime(1000));
    expect(active()).toBe(false);
  });

  it("popstate clears a pending click", () => {
    render(<Harness />);
    fireEvent.click(screen.getByText("Trips"));
    expect(getNavigationPending()).toBe(true);
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(getNavigationPending()).toBe(false);
  });

  it("unmount clears pending and nothing fires afterwards", () => {
    const { unmount } = render(<Harness />);
    fireEvent.click(screen.getByText("Trips"));
    unmount();
    expect(getNavigationPending()).toBe(false);
    // our fallback / end timers are gone: nothing may fire (or set state) after unmount
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    act(() => vi.advanceTimersByTime(NAV_FALLBACK_MS * 3));
    expect(err).not.toHaveBeenCalled();
    expect(getNavigationPending()).toBe(false);
    err.mockRestore();
  });
});

describe("NavigationPendingRegion", () => {
  it("is accessible, dims content, and respects reduced motion", () => {
    const { container } = render(<Harness />);
    const status = screen.getByRole("status", { hidden: true });
    expect(status).toHaveAttribute("aria-live", "polite");
    fireEvent.click(screen.getByText("Trips"));
    const region = container.querySelector("[data-nav-pending]")!;
    expect(region).toHaveAttribute("aria-busy", "true");
    expect(region.firstElementChild!.className).toMatch(/opacity-60/);
    expect(region.firstElementChild!.className).toMatch(/motion-reduce:transition-none/);
    expect(screen.getByTestId("nav-pending-pill").className).toMatch(/motion-safe:animate-in/);
    expect(screen.getByTestId("nav-pending-pill").textContent).toMatch(/Loading/);
  });
});

describe("wiring", () => {
  const src = (p: string) => readFileSync(path.resolve(__dirname, "../..", p), "utf8");
  it("shells wrap main content; one bar only; drawer closes on navigate", () => {
    expect(src("components/layout/app-shell.tsx")).toMatch(/<NavigationPendingRegion>/);
    expect(src("components/layout/driver-shell.tsx")).toMatch(/<NavigationPendingRegion>/);
    expect(src("components/layout/mobile-nav.tsx")).toMatch(/onNavigate=\{close\}/);
    expect(src("components/shared/providers.tsx").match(/<RouteProgressBar/g)).toHaveLength(1);
  });
  it("startup splash files are untouched by this feature", () => {
    for (const f of ["components/brand/startup-splash.tsx", "components/brand/goops-splash.tsx"]) {
      expect(src(f)).not.toMatch(/navigation-pending|route-progress/);
    }
  });
});
