import { readFileSync } from "node:fs";
import path from "node:path";

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  DriverTripsChart,
  InvoiceTotalsChart,
  MaintenanceCostsChart,
  TripsByStatusChart,
  pctOf,
} from "@/features/dashboard/components/dashboard-visuals";
import { totalsByInvoiceStatus } from "@/features/dashboard/lib/summary";
import {
  ServiceProgressBar,
  ServiceStatusBadge,
} from "@/features/maintenance/components/service-status";
import { serviceProgress, serviceStatus } from "@/features/maintenance/lib/service-status";

afterEach(cleanup);
const css = readFileSync(path.resolve(__dirname, "../../app/globals.css"), "utf8");

describe("charts", () => {
  it("every chart has an empty state when there is no data", () => {
    render(
      <>
        <InvoiceTotalsChart totals={totalsByInvoiceStatus([])} />
        <MaintenanceCostsChart months={[{ month: "2026-11", total: 0 }]} />
        <TripsByStatusChart
          ops={{ today_planned: 0, today_assigned: 0, today_in_progress: 0, today_completed: 0, unassigned: 0 }}
          rangeLabel="This week"
        />
        <DriverTripsChart drivers={[]} />
      </>
    );
    expect(document.querySelectorAll("[data-empty-chart]")).toHaveLength(4);
  });

  it("computes percentages from the same numbers printed beside them", () => {
    expect(pctOf(1, 4)).toBe(25);
    expect(pctOf(0, 0)).toBeNull();
    render(
      <TripsByStatusChart
        ops={{ today_planned: 5, today_assigned: 5, today_in_progress: 10, today_completed: 20, unassigned: 3 }}
        rangeLabel="This week"
      />
    );
    const list = screen.getByRole("list", { name: /Trips by status, 40 trips/ });
    expect(list.textContent).toContain("Completed20 · 50%");
    expect(list.textContent).toContain("In progress10 · 25%");
  });

  it("donut has an accessible name and the values as text", () => {
    render(
      <InvoiceTotalsChart
        totals={totalsByInvoiceStatus([
          { status: "issued", total: 300 },
          { status: "draft", total: 100 },
        ])}
      />
    );
    const svg = screen.getByRole("img", { name: /Invoice totals by status: Draft .*25%.*Issued .*75%/ });
    expect(svg).toBeTruthy();
    expect(screen.getByRole("list", { name: "Invoice totals by status" }).textContent).toContain("75%");
  });

  it("uses no chart library", () => {
    const pkg = readFileSync(path.resolve(__dirname, "../../package.json"), "utf8");
    expect(pkg).not.toMatch(/recharts|chart\.js|d3|victory|nivo|apexcharts/);
  });
});

describe("maintenance status", () => {
  const base = {
    hasEstimate: true,
    overdue: false,
    dueKm: 20000,
    lastOdometerKm: 10000,
    currentKm: 15000,
    dueDate: "2026-12-31",
    last_bill_date: "2026-06-30",
  };
  it("maps the existing forecast to Overdue / Due soon / OK", () => {
    expect(serviceStatus({ ...base, overdue: true }, "2026-12-01")).toBe("overdue");
    expect(serviceStatus(base, "2026-12-10")).toBe("due_soon");
    expect(serviceStatus(base, "2026-09-01")).toBe("ok");
    expect(serviceStatus({ ...base, hasEstimate: false }, "2026-09-01")).toBe("unknown");
  });
  it("progress comes from km/date estimates and has progressbar semantics", () => {
    const p = serviceProgress(base, "2026-09-01");
    expect(p).toEqual({ basis: "km", percent: 50 });
    render(<ServiceProgressBar progress={p!} status="ok" label="Oil, CA 000-001: progress" />);
    const bar = screen.getByRole("progressbar", { name: "Oil, CA 000-001: progress" });
    expect(bar.getAttribute("aria-valuenow")).toBe("50");
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
    expect(serviceProgress({ ...base, dueKm: null, dueDate: null }, "2026-09-01")).toBeNull();
  });
  it("Overdue pill is static (no pulse) and unknown renders nothing", () => {
    const { container } = render(<ServiceStatusBadge status="overdue" />);
    expect(container.textContent).toBe("Overdue");
    expect(container.innerHTML).not.toMatch(/pulse|animate/);
    cleanup();
    expect(render(<ServiceStatusBadge status="unknown" />).container.firstChild).toBeNull();
  });
});

describe("motion", () => {
  it("cards and charts carry the motion classes and CSS turns them off for reduced motion", () => {
    const { container } = render(<DriverTripsChart drivers={[{ driverId: "1", name: "Driver A", trips: 3 }]} />);
    expect(container.querySelector(".go-rise.go-lift")).toBeTruthy();
    expect(container.querySelector(".go-grow-x")).toBeTruthy();
    // One global guard collapses every animation and transition under reduce.
    const reduce = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reduce).toMatch(/animation-duration:\s*0\.01ms\s*!important/);
    expect(reduce).toMatch(/transition-duration:\s*0\.01ms\s*!important/);
    // Everything animated sits inside no-preference; the card/chart block never loops.
    const goBlock = css.slice(css.indexOf("GoOps motion for admin"), css.indexOf("Motion (<=300ms"));
    expect(goBlock).not.toMatch(/infinite/);
    expect(goBlock).toMatch(/@media \(prefers-reduced-motion: no-preference\)/);
    expect(goBlock).toMatch(/var\(--motion-base\)/);
  });
});
