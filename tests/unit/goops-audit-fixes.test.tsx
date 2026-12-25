// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

import { IsoDateInput } from "@/components/shared/sast-date-input";
import { formatIsoDateDisplay } from "@/lib/date-range/calendar-text";
import { formatMoney, formatZarAmount } from "@/lib/money";

afterEach(cleanup);

describe("shared formatters", () => {
  it("dates show DD/MM/YYYY", () => {
    expect(formatIsoDateDisplay("2026-03-02")).toBe("02/03/2026");
    expect(formatIsoDateDisplay("2026-03-02T10:00:00Z")).toBe("02/03/2026");
    expect(formatIsoDateDisplay(null)).toBe("");
    expect(formatIsoDateDisplay("garbage")).toBe("garbage");
  });
  it("money shows R1,035.00 everywhere, ZAR never", () => {
    expect(formatZarAmount(1035)).toBe("R1,035.00");
    expect(formatMoney(5000, "ZAR")).toBe("R5,000.00");
    expect(formatMoney("650", null)).toBe("R650.00");
    expect(formatMoney(961.45, "ZAR")).toBe("R961.45");
    expect(formatMoney(10, "USD")).toBe("USD 10.00");
  });
});

describe("IsoDateInput", () => {
  function Harness() {
    const [v, setV] = useState("2026-03-02");
    return (
      <>
        <IsoDateInput label="Date" value={v} onChange={setV} />
        <output data-testid="iso">{v}</output>
      </>
    );
  }
  it("shows DD/MM/YYYY and keeps the value ISO", () => {
    render(<Harness />);
    const input = screen.getByLabelText("Date") as HTMLInputElement;
    expect(input.type).toBe("text");
    expect(input.value).toBe("02/03/2026");
    fireEvent.change(input, { target: { value: "15/04/2026" } });
    expect(screen.getByTestId("iso").textContent).toBe("2026-04-15");
    fireEvent.change(input, { target: { value: "31/02/2026" } });
    expect(screen.getByTestId("iso").textContent).toBe("");
  });
});

describe("no developer text, no native date inputs left in features", () => {
  it("maps never mention the env var", () => {
    for (const f of ["features/trips/components/staff-trip-gps-map.tsx", "features/dispatch/components/dispatch-map.tsx"]) {
      const s = readFileSync(f, "utf8");
      expect(s).not.toMatch(/Set NEXT_PUBLIC_MAPBOX_TOKEN/);
      expect(s).toContain("Map not available");
    }
  });
  it("no raw type=\"date\" Input outside TextField delegates", () => {
    const { execSync } = require("node:child_process") as typeof import("node:child_process");
    const out = execSync(`grep -rn '<Input[^>]*type="date"' features app || true`).toString();
    expect(out.trim()).toBe("");
  });
});
