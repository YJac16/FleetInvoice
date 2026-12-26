import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/shared/page-header";

afterEach(cleanup);

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const css = read("app/globals.css");

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(join(root, dir))) {
    const rel = `${dir}/${n}`;
    if (n === "node_modules" || n === ".next") continue;
    if (statSync(join(root, rel)).isDirectory()) walk(rel, out);
    else if (/\.(tsx?|css)$/.test(n)) out.push(rel);
  }
  return out;
}

const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const lum = (h: string) => {
  const [r, g, b] = hex(h).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const dark = css.slice(css.indexOf(".dark {"), css.indexOf("@layer base"));
const tok = (n: string) => new RegExp(`--${n}:\\s*([^;]+);`).exec(dark)![1].trim();

describe("Geist sans headings, no serif", () => {
  it("root layout loads no serif font and headings resolve to --font-sans", () => {
    expect(read("app/layout.tsx")).not.toMatch(/Source_Serif|Playfair|Georgia/);
    expect(css).toContain("--font-heading: var(--font-sans);");
    expect(css).toMatch(/h1,\s*h2,\s*h3,\s*h4 \{\s*font-family: var\(--font-sans\);\s*font-weight: 600;/);
  });
  it("no source file uses serif heading styles", () => {
    const bad = [...walk("app"), ...walk("components"), ...walk("features")]
      .filter((f) => /\.tsx?$/.test(f) && !f.endsWith("goops-splash.tsx"))
      .filter((f) => /font-serif|font-heading|Source_Serif|Playfair|Georgia/.test(read(f)));
    expect(bad).toEqual([]);
  });
  it("PageHeader and CardTitle are sans semibold", () => {
    render(
      <>
        <PageHeader title="Trips" />
        <Card>
          <CardTitle>Title</CardTitle>
        </Card>
      </>
    );
    const h1 = screen.getByRole("heading", { level: 1 });
    expect(h1.className).toMatch(/font-sans/);
    expect(h1.className).toMatch(/font-semibold/);
    expect(screen.getByText("Title").className).toMatch(/font-sans.*font-semibold|font-semibold.*font-sans/);
  });
});

describe("dark-mode surfaces, borders and CTA", () => {
  it("steps luminance page < card < field", () => {
    const [bg, card, field] = [tok("background"), tok("card"), tok("field")];
    expect(lum(bg)).toBeLessThan(lum(card));
    expect(lum(card)).toBeLessThan(lum(field));
    expect(contrast(card, bg)).toBeGreaterThan(1.1);
    expect(contrast(field, card)).toBeGreaterThan(1.1);
  });
  it("muted text is at least 4.5:1 on page, card and field", () => {
    const m = tok("muted-foreground");
    for (const s of [tok("background"), tok("card"), tok("field")]) expect(contrast(m, s)).toBeGreaterThanOrEqual(4.5);
  });
  it("borders are a crisp ~12% white line and inputs a little stronger", () => {
    expect(tok("border")).toBe("rgba(255, 255, 255, 0.12)");
    expect(tok("input")).toBe("rgba(255, 255, 255, 0.2)");
  });
  it("native bordered selects and inputs share the field fill in dark mode", () => {
    expect(css).toMatch(/\.dark :is\(input, select, textarea\)\[class\*="border-input"\][^{]*\{\s*background-color: var\(--field\);/);
    for (const f of ["components/ui/input.tsx", "components/ui/textarea.tsx", "components/ui/select.tsx"]) expect(read(f)).toContain("dark:bg-field");
  });
  it("primary button is Go Blue with white text in dark mode, with hover and focus states", () => {
    expect(tok("cta")).toBe("#2563eb");
    expect(tok("cta-foreground")).toBe("#ffffff");
    expect(contrast(tok("cta"), "#ffffff")).toBeGreaterThanOrEqual(4.5);
    render(<Button>Save</Button>);
    const cls = screen.getByRole("button").className;
    expect(cls).toContain("dark:bg-[var(--cta)]");
    expect(cls).toContain("dark:text-[var(--cta-foreground)]");
    expect(cls).toContain("dark:hover:bg-[var(--cta-hover)]");
    expect(cls).toContain("dark:focus-visible:ring-[var(--cta-ring)]");
  });
  it("light mode primary button is unchanged", () => {
    render(<Button>Save</Button>);
    expect(screen.getByRole("button").className).toContain("bg-primary text-primary-foreground hover:bg-primary/80");
  });
});

describe("login and settings layout", () => {
  it("centres the login card and its header in the viewport", () => {
    const layout = read("app/(auth)/layout.tsx");
    expect(layout).toContain("items-center justify-center");
    expect(layout).toContain("items-center text-center");
    expect(layout).toContain("flex w-full max-w-md justify-center");
  });
  it("caps every settings form card at max-w-2xl, in both tabs", () => {
    const page = read("features/settings/components/settings-page.tsx");
    expect(page).toContain('className="[&_[data-slot=card]]:max-w-2xl"');
    expect(page).toContain("<OrganisationSettings />");
    expect(read("features/profile/components/profile-page.tsx")).toContain('className="max-w-2xl space-y-6"');
  });
});
