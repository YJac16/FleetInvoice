import { readFileSync } from "node:fs";
import path from "node:path";

import { cleanup, render } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { GoOpsSplash, SPLASH_CSS, StartupSplashMarkup, THEME_BOOTSTRAP_SCRIPT } from "@/components/brand/goops-splash";
import { StartupSplash } from "@/components/brand/startup-splash";

vi.mock("../../app/globals.css", () => ({}));
vi.mock("next/font/google", () => ({
  Geist: () => ({ variable: "f1" }),
  Geist_Mono: () => ({ variable: "f2" }),
  Source_Serif_4: () => ({ variable: "f3" }),
}));
vi.mock("@/components/shared/providers", () => ({ Providers: ({ children }: { children: React.ReactNode }) => <div data-providers>{children}</div> }));
vi.mock("@/components/demo/role-switcher", () => ({ DemoRoleSwitcher: () => null }));

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.goopsReady;
});

const root = path.resolve(__dirname, "../..");
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");

describe("root layout start-up splash", () => {
  it("puts the theme script and critical style in <head>, then #goops-splash before the page content in <body>", async () => {
    const { default: RootLayout } = await import("@/app/layout");
    const html = renderToStaticMarkup(<RootLayout><main id="page">page</main></RootLayout>);
    const headStart = html.indexOf("<head");
    const headEnd = html.indexOf("</head>");
    const head = html.slice(headStart, headEnd);
    const body = html.slice(html.indexOf("<body"));
    expect(headStart).toBeGreaterThan(-1);
    // Script then style, both before first paint (head), and nothing of either left in the body.
    expect(head.indexOf("<script")).toBeGreaterThan(-1);
    expect(head.indexOf("<script")).toBeLessThan(head.indexOf("<style"));
    expect(head).toContain("#goops-splash");
    expect(body).not.toContain("<style");
    expect(body.slice(body.indexOf(">") + 1).startsWith("<script")).toBe(false);
    const splash = body.indexOf('id="goops-splash"');
    const page = body.indexOf('id="page"');
    expect(splash).toBeGreaterThan(-1);
    expect(splash).toBeLessThan(page);
    expect(body).toContain('aria-hidden="true"');
    expect(SPLASH_CSS).toMatch(/#goops-splash,\.goops-splash\{[^}]*pointer-events:none/);
    expect(SPLASH_CSS).toMatch(/position:fixed;inset:0;z-index:9999/);
  });

  it("declares color-scheme and light/dark theme colours", async () => {
    const { viewport } = await import("@/app/layout");
    expect(viewport.colorScheme).toBe("light dark");
    expect(viewport.themeColor).toEqual([
      { media: "(prefers-color-scheme: light)", color: "#E8EDF2" },
      { media: "(prefers-color-scheme: dark)", color: "#0B1F3B" },
    ]);
  });

  it("theme bootstrap matches next-themes: localStorage 'theme', system fallback, class and colorScheme", () => {
    expect(THEME_BOOTSTRAP_SCRIPT).toContain("localStorage.getItem('theme')");
    expect(THEME_BOOTSTRAP_SCRIPT).toContain("prefers-color-scheme: dark");
    expect(THEME_BOOTSTRAP_SCRIPT).toContain("colorScheme");
    expect(THEME_BOOTSTRAP_SCRIPT).toContain("catch");
    const run = () => new Function(THEME_BOOTSTRAP_SCRIPT)();
    localStorage.setItem("theme", "dark");
    run();
    run(); // idempotent
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.classList.contains("light")).toBe(false);
    expect(document.documentElement.style.colorScheme).toBe("dark");
    localStorage.setItem("theme", "light");
    run();
    expect(document.documentElement.classList.contains("light")).toBe(true);
    localStorage.removeItem("theme");
    document.documentElement.classList.remove("light", "dark");
  });
});

describe("splash CSS", () => {
  it("has both backgrounds, both Ops colours, a safety timeout and reduced-motion + print blocks", () => {
    for (const c of ["#e8edf2", "#071428", "#0b1f3b", "#ffffff", "#006dff"]) expect(SPLASH_CSS).toContain(c);
    expect(SPLASH_CSS).toMatch(/prefers-color-scheme:dark\)\{html:not\(\.light\):not\(\.dark\)/);
    expect(SPLASH_CSS).toMatch(/300ms cubic-bezier\(0,0,\.2,1\)/);
    expect(SPLASH_CSS).toMatch(/250ms cubic-bezier\(\.4,0,1,1\) 8s forwards/);
    const rm = SPLASH_CSS.slice(SPLASH_CSS.indexOf("@media (prefers-reduced-motion:reduce)"));
    expect(rm).toContain(".goops-lockup{animation:none");
    expect(rm).toContain(".goops-bar::after{animation:none");
    expect(SPLASH_CSS).toContain("@media print{#goops-splash,.goops-splash{display:none}}");
    expect(SPLASH_CSS).toContain("html[data-goops-ready] #goops-splash");
  });
  it("only transform and opacity animate", () => {
    const kf = SPLASH_CSS.match(/@keyframes[^{]+\{[^}]*\}/g)!.join(" ");
    expect(kf).not.toMatch(/width|height|top|left|margin/);
  });
});

describe("StartupSplash", () => {
  it("sets data-goops-ready on <html> after mount", async () => {
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => { cb(0); return 1; });
    render(<StartupSplash />);
    expect(document.documentElement.dataset.goopsReady).toBe("1");
    vi.unstubAllGlobals();
  });
  it("inline splash markup is aria-hidden; route splash is a labelled status", () => {
    const { container } = render(<StartupSplashMarkup />);
    expect(container.querySelector("#goops-splash")).toHaveAttribute("aria-hidden", "true");
    cleanup();
    const r = render(<GoOpsSplash />);
    expect(r.getByRole("status")).toHaveAttribute("aria-busy", "true");
    expect(r.container.querySelector("#goops-splash")).toBeNull();
  });
});

describe("route loading files", () => {
  it("app/loading and app/hub/loading render the branded splash", async () => {
    for (const f of ["@/app/loading", "@/app/hub/loading"]) {
      const mod = await import(f);
      const { container } = render(React.createElement(mod.default));
      expect(container.querySelector(".goops-splash")).not.toBeNull();
      cleanup();
    }
  });

  const SKELETON_FILES = [
    "(dashboard)/loading", "(dashboard)/dashboard/loading", "(dashboard)/trips/loading", "(dashboard)/staff-transport/loading",
    "(dashboard)/dispatch/loading", "(dashboard)/invoices/loading", "(dashboard)/maintenance/loading", "(dashboard)/vehicles/loading",
    "(dashboard)/drivers/loading", "(dashboard)/settings/loading", "(dashboard)/profile/loading", "(dashboard)/incidents/loading",
    "(driver)/driver/loading", "(company)/loading", "(employee)/loading",
  ];
  it.each(SKELETON_FILES)("%s renders skeletons, no spinner, no figures", async (f) => {
    const mod = await import(/* @vite-ignore */ `@/app/${f}`);
    const { container } = render(React.createElement(mod.default));
    expect(container.querySelectorAll('[data-slot="skeleton"]').length).toBeGreaterThan(2);
    expect(container.querySelector('[role="status"][aria-busy="true"]')).not.toBeNull();
    expect(container.textContent).not.toMatch(/\d/);
    expect(read(`app/${f}.tsx`)).not.toContain("GoOpsLoader");
  });
});

describe("loading screen guards", () => {
  it("AdminLoading shows skeletons only, no centred logo loader", () => {
    expect(read("components/admin/admin-loading.tsx")).not.toContain("GoOpsLoader");
  });
  it("no ready script and no inlined CSS", () => {
    expect(read("components/brand/goops-splash.tsx")).not.toContain("SPLASH_READY_SCRIPT");
    expect(read("next.config.ts")).not.toContain("inlineCss");
  });
});

describe("manifest and root page", () => {
  it("manifest colours", () => {
    const m = JSON.parse(read("public/manifest.webmanifest"));
    expect(m.background_color).toBe("#E8EDF2");
    expect(m.theme_color).toBe("#0B1F3B");
  });
  it("root page is a server redirect to /hub or /login", () => {
    const src = read("app/page.tsx");
    expect(src).not.toContain("use client");
    expect(src).toContain('redirect(user ? "/hub" : "/login")');
  });
  it("does not touch rail tokens or add dependencies in the splash", () => {
    expect(SPLASH_CSS).not.toContain("--rail-");
    expect(SPLASH_CSS).not.toContain("--phone-rail");
  });
});
