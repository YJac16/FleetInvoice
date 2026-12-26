// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CountUp } from "@/components/shared/count-up";
import { PageFadeIn } from "@/components/shared/page-fade-in";
import { MOTION } from "@/lib/motion";

function mockMotion(reduce: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: reduce && query.includes("reduce"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
}

describe("key-number count-up", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    let now = 0;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb((now += 50)), 50) as unknown as number);
    vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("counts up over ~600ms and lands on the exact SA-formatted value", () => {
    mockMotion(false);
    const { container } = render(<CountUp value="R1,035.00" />);
    expect(MOTION.countUpMs).toBe(600);
    act(() => void vi.advanceTimersByTime(300));
    expect(container.querySelector('[aria-hidden="true"]')?.textContent).toMatch(/^R\d{1,3}(,\d{3})*\.\d{2}$/);
    act(() => void vi.advanceTimersByTime(800));
    expect(container.textContent).toBe("R1,035.00");
  });

  it("gives screen readers the final value at once, with no aria-live", () => {
    mockMotion(false);
    const { container } = render(<CountUp value="R1,035.00" />);
    act(() => void vi.advanceTimersByTime(100));
    expect(container.querySelector(".sr-only")?.textContent).toBe("R1,035.00");
    expect(container.querySelector('[aria-hidden="true"]')).toBeTruthy();
    expect(container.querySelector("[aria-live]")).toBeNull();
  });

  it("does nothing under reduced motion: final value immediately, no timers, no hidden spans", () => {
    mockMotion(true);
    const raf = vi.fn();
    vi.stubGlobal("requestAnimationFrame", raf);
    const { container } = render(<CountUp value="R1,035.00" />);
    expect(container.textContent).toBe("R1,035.00");
    expect(container.querySelector('[aria-hidden="true"]')).toBeNull();
    expect(raf).not.toHaveBeenCalled();
  });
});

describe("motion CSS and classes", () => {
  const css = readFileSync("app/globals.css", "utf8");

  it("has one set of tokens, a global reduced-motion guard and no animation over 400ms except count-up", () => {
    expect(css).toMatch(/--motion-fast:\s*150ms/);
    expect(css).toMatch(/--motion-chart:\s*400ms/);
    expect(css).toMatch(/--ease-out:/);
    expect(css).toMatch(/--ease-in:/);
    const guard = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
    const all = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(all).toMatch(/\*,\s*\n\s*\*::before,\s*\n\s*\*::after\s*\{[^}]*animation-duration:\s*0\.01ms !important/);
    expect(guard).toContain("skeleton");
    expect(MOTION.slowMs).toBeLessThanOrEqual(300);
  });

  it("route content fades and slides up; reduced motion removes it", () => {
    const { container } = render(<PageFadeIn>x</PageFadeIn>);
    const cls = (container.firstElementChild as HTMLElement).className;
    expect(cls).toContain("motion-safe:fade-in");
    expect(cls).toContain("motion-safe:slide-in-from-bottom-1");
    expect(cls).toContain("motion-reduce:animate-none");
  });

  it("stagger is capped at 8 and 40ms apart; theme switch is 200ms and only after a change", () => {
    expect(css).toMatch(/min\(var\(--go-i, 0\), 8\) \* var\(--motion-stagger\)/);
    expect(css).toMatch(/--motion-stagger:\s*40ms/);
    expect(css).toMatch(/html\.theme-anim[\s\S]*background-color 200ms/);
  });

  it("skeletons shimmer with a transform-only sweep", () => {
    expect(css).toMatch(/@keyframes go-shimmer\s*\{\s*from \{ transform: translateX\(-100%\)/);
  });
});
