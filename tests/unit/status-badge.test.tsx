import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StatusBadge, statusBadgeVariant } from "@/components/shared/status-badge";

describe("statusBadgeVariant", () => {
  it("Active is green", () => {
    expect(statusBadgeVariant("active")).toBe("success");
  });
  it.each(["inactive", "suspended", "archived", "cancelled"])("%s is red", (s) => {
    expect(statusBadgeVariant(s)).toBe("destructive");
  });
  it("invitation pending and invited stay neutral", () => {
    expect(statusBadgeVariant("pending")).toBe("secondary");
    expect(statusBadgeVariant("invited")).toBe("secondary");
  });
  it("trip statuses are unchanged", () => {
    expect(statusBadgeVariant("completed")).toBe("default");
    expect(statusBadgeVariant("in_progress")).toBe("default");
    expect(statusBadgeVariant("assigned")).toBe("outline");
    expect(statusBadgeVariant("planned")).toBe("secondary");
  });
});

describe("StatusBadge", () => {
  it("renders Active green and Inactive red with light and dark classes", () => {
    const { rerender } = render(<StatusBadge status="active" />);
    expect(screen.getByText("Active").className).toMatch(/emerald-800/);
    expect(screen.getByText("Active").className).toMatch(/dark:text-emerald-300/);
    rerender(<StatusBadge status="inactive" />);
    expect(screen.getByText("Inactive").className).toMatch(/text-destructive/);
  });
});
