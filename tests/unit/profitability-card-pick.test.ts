import { describe, expect, it } from "vitest";

import { readFileSync } from "node:fs";

import { profitabilityCardHref } from "@/features/dashboard/components/profitability-card";
import { pickCardVehicles } from "@/lib/profitability/card";
import { monthToDateRange } from "@/lib/profitability/engine";

const v = (id: string, profit: number, over: { revenue?: number; totalCosts?: number } = {}) => ({
  id,
  name: `Van ${id}`,
  registration: null,
  profit,
  revenue: over.revenue ?? 1000,
  totalCosts: over.totalCosts ?? 500,
});
const ids = (l: { id: string }[]) => l.map((x) => x.id);

describe("dashboard card vehicle mix", () => {
  it("shows the top 3 earners and the bottom 3, worst first, with no duplicates", () => {
    const pick = pickCardVehicles([v("a", 900), v("b", 700), v("c", 500), v("d", 300), v("e", 100), v("f", -200), v("g", -800), v("h", 600)]);
    expect(ids(pick.top)).toEqual(["a", "b", "h"]);
    expect(ids(pick.attention)).toEqual(["g", "f", "e"]);
    expect(pick.hidden).toBe(2); // c and d are in neither group
    expect(pick.active).toBe(8);
    expect(pick.fleet).toBe(8);
    const all = [...ids(pick.top), ...ids(pick.attention)];
    expect(new Set(all).size).toBe(all.length);
  });
  it("splits a short list between the groups without repeating a vehicle", () => {
    expect(ids(pickCardVehicles([v("a", 900)]).top)).toEqual(["a"]);
    const two = pickCardVehicles([v("a", 900), v("b", 100)]);
    expect([ids(two.top), ids(two.attention)]).toEqual([["a"], ["b"]]);
    const four = pickCardVehicles([v("a", 4), v("b", 3), v("c", 2), v("d", 1)]);
    expect([ids(four.top), ids(four.attention)]).toEqual([["a", "b"], ["d", "c"]]);
    const five = pickCardVehicles([v("a", 5), v("b", 4), v("c", 3), v("d", 2), v("e", 1)]);
    expect([ids(five.top), ids(five.attention)]).toEqual([["a", "b", "c"], ["e", "d"]]);
    expect(five.hidden).toBe(0);
  });
  it("never calls a vehicle making a loss a top earner", () => {
    const pick = pickCardVehicles([v("a", -50), v("b", -900)]);
    expect(pick.top).toEqual([]);
    expect(ids(pick.attention)).toEqual(["b", "a"]);
  });
  it("skips vehicles with no revenue and no costs", () => {
    const pick = pickCardVehicles([v("idle", 0, { revenue: 0, totalCosts: 0 }), v("a", 200), v("loss", -100, { revenue: 0, totalCosts: 100 })]);
    expect(pick.active).toBe(2);
    expect(pick.fleet).toBe(3); // the link counts the whole fleet, like /profitability
    expect([...ids(pick.top), ...ids(pick.attention)].sort()).toEqual(["a", "loss"]);
  });
  it("is empty when nothing has happened yet", () => {
    expect(pickCardVehicles([v("idle", 0, { revenue: 0, totalCosts: 0 })])).toEqual({ top: [], attention: [], hidden: 0, active: 0, fleet: 1 });
  });
});

describe("card link and layout", () => {
  it("opens /profitability on exactly the card's month-to-date range", () => {
    const range = monthToDateRange("2026-12-29");
    expect(profitabilityCardHref(range)).toBe("/profitability?preset=custom&from=2026-12-01&to=2026-12-29");
    const u = new URL(profitabilityCardHref(range), "https://x.test");
    expect(u.searchParams.get("from")).toBe(range.from);
    expect(u.searchParams.get("to")).toBe(range.to);
  });
  it("the card is labelled 'to date' and keeps amounts from being cut off", () => {
    const src = readFileSync("features/dashboard/components/profitability-card.tsx", "utf8");
    expect(src).toContain(", to date");
    expect(src).toContain("Top earners");
    expect(src).toContain("Needs attention");
    expect(src).toMatch(/shrink-0[^"]*whitespace-nowrap/);
    expect(src).toContain("truncate");
    expect(src).toContain("View all {vehicles.fleet} vehicles");
    expect(src).not.toContain("Open Profitability");
  });
  it("colours profit and top earners emerald, losses red, and anchors the footer", () => {
    const src = readFileSync("features/dashboard/components/profitability-card.tsx", "utf8");
    expect(src).toMatch(/GOOD = "text-emerald/);
    expect(src).toMatch(/v\.profit > 0 && GOOD/);
    expect(src).toMatch(/summary\.profit > 0 \? GOOD/);
    expect(src).toContain("sm:divide-x");
    expect(src).toMatch(/<footer[^>]*border-t/);
  });
  it("the Vehicle costs drawer tab label fits on one line", () => {
    const sheet = readFileSync("features/profitability/components/vehicle-costs-sheet.tsx", "utf8");
    expect(sheet).toContain('"Fixed & custom"');
    expect(sheet).not.toContain("Finance, insurance, custom\" :");
  });
  it("sits right under the page header, before the KPI strip, in both dashboard layouts", () => {
    const src = readFileSync("features/dashboard/components/dashboard-page.tsx", "utf8");
    expect(src.match(/\{profitabilitySlot\}/g)).toHaveLength(2);
    expect(src).not.toMatch(/MaintenanceDueCard data=\{maintenanceDue\} \/>\s*\) : null\}\s*\{profitabilitySlot\}/);
    const custom = src.indexOf('data-testid="dashboard-custom"');
    expect(src.indexOf("{profitabilitySlot}", custom)).toBeLessThan(src.indexOf("<div className=\"grid gap-3 sm:grid-cols-2\">", custom));
    const key = src.indexOf('aria-label="Key figures"');
    expect(src.lastIndexOf("{profitabilitySlot}", key)).toBeGreaterThan(src.lastIndexOf("<PageHeader", key));
  });
  it("the Vehicle costs drawer shows the date format once", () => {
    const sheet = readFileSync("features/profitability/components/vehicle-costs-sheet.tsx", "utf8");
    expect(sheet.match(/hideEmptyHint/g)).toHaveLength(2);
    const input = readFileSync("components/shared/sast-date-input.tsx", "utf8");
    expect(input).toMatch(/hideEmptyHint \? ""/);
  });
});
