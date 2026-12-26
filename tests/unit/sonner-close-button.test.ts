import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const css = readFileSync(path.resolve(__dirname, "../../app/globals.css"), "utf8");

describe("sonner close button", () => {
  const rule = css.match(/\[data-sonner-toast\]\[data-styled="true"\] \[data-close-button\] \{[^}]*\}/)![0];
  it("is borderless and transparent with no shadow", () => {
    expect(rule).toMatch(/border: none/);
    expect(rule).toMatch(/box-shadow: none/);
    expect(rule).toMatch(/background: transparent/);
  });
  it("keeps a 44px tap target at every width", () => {
    expect(rule).toMatch(/width: 44px/);
    expect(rule).toMatch(/height: 44px/);
    expect(css).not.toMatch(/@media \(max-width: 767px\) \{\s*\[data-sonner-toast\]/);
  });
  it("has hover and focus-visible states", () => {
    expect(css).toMatch(/\[data-close-button\]:hover/);
    expect(css).toMatch(/\[data-close-button\]:focus-visible/);
  });
});
