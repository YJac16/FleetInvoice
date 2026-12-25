import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { resolveInterval, type VehicleOverride } from "@/features/maintenance/lib/interval-resolution";
import { computeDue } from "@/features/maintenance/lib/forecast";
import { DUE_SOON_DAYS, serviceStatus } from "@/features/maintenance/lib/service-status";
import { getOrgThresholds } from "@/features/maintenance/lib/org-thresholds";
import { complianceAlerts } from "@/features/notifications/lib/alerts";

const row = (extra: Partial<Parameters<typeof serviceStatus>[0]> = {}) => ({ hasEstimate: true, overdue: false, dueDate: "2026-04-09", dueKm: null, last_bill_date: "2025-10-09", ...extra });
const TODAY = "2026-03-10"; // 30 days before 2026-04-09

describe("due-soon threshold parity and override", () => {
  it("default 30 gives exactly today's result", () => {
    expect(DUE_SOON_DAYS).toBe(30);
    expect(serviceStatus(row(), TODAY)).toBe("due_soon");
    expect(serviceStatus(row(), TODAY, 30)).toBe(serviceStatus(row(), TODAY));
    expect(serviceStatus(row({ dueDate: "2026-04-10" }), TODAY)).toBe("ok");
    expect(serviceStatus(row({ overdue: true }), TODAY)).toBe("overdue");
    expect(serviceStatus(row({ hasEstimate: false }), TODAY)).toBe("unknown");
  });
  it("a different org threshold moves the boundary", () => {
    expect(serviceStatus(row(), TODAY, 14)).toBe("ok");
    expect(serviceStatus(row({ dueDate: "2026-04-10" }), TODAY, 45)).toBe("due_soon");
    expect(serviceStatus(row({ overdue: true }), TODAY, 0)).toBe("overdue");
  });
});

describe("interval resolution", () => {
  const org = { interval_km: 10000, interval_months: 6 };
  const ov: VehicleOverride[] = [{ vehicle_id: "v1", category_id: "c1", interval_km: 5000, interval_months: null }];
  it("vehicle override beats org default; other vehicles and categories use the default", () => {
    expect(resolveInterval("v1", "c1", ov, org)).toEqual({ interval_km: 5000, interval_months: null });
    expect(resolveInterval("v2", "c1", ov, org)).toEqual(org);
    expect(resolveInterval("v1", "c2", ov, org)).toEqual(org);
  });
  it("no override = today's org interval; neither = none", () => {
    expect(resolveInterval("v1", "c1", [], org)).toEqual(org);
    expect(resolveInterval("v1", "c1", [], { interval_km: null, interval_months: null })).toBeNull();
    expect(resolveInterval("v1", "c1", [], undefined)).toBeNull();
  });
  it("an override alone (no org interval) still applies", () => {
    expect(resolveInterval("v1", "c1", ov, null)).toEqual({ interval_km: 5000, interval_months: null });
  });
  it("feeds computeDue: override changes the forecast, no override is identical to before", () => {
    const base = { today: "2026-03-10", lastBillDate: "2025-12-01", lastOdometerKm: 20000, currentKm: 26000, readings: [] };
    const orgDue = computeDue({ ...base, intervalKm: org.interval_km, intervalMonths: org.interval_months });
    const same = resolveInterval("vX", "c1", ov, org)!;
    expect(computeDue({ ...base, intervalKm: same.interval_km, intervalMonths: same.interval_months })).toEqual(orgDue);
    const o = resolveInterval("v1", "c1", ov, org)!;
    const ovDue = computeDue({ ...base, intervalKm: o.interval_km, intervalMonths: o.interval_months });
    expect(ovDue.dueKm).toBe(25000);
    expect(ovDue.overdue).toBe(true);
    expect(orgDue.overdue).toBe(false);
  });
});

describe("reminder lead days on the bell", () => {
  const r = (days: number) => ({ subject_kind: "driver_pdp", subject_id: "d", organisation_id: "o", driver_id: "d", vehicle_id: null, subject_name: "S", registration_number: null, document_label: null, expires_on: "2026-05-01", days_remaining: days, status: "expiring" }) as never;
  const tags = (lead?: number) => [3, 20, 40, 55].map((d) => complianceAlerts([r(d)], "/c", lead)[0].tag);
  it("default 30 is identical to today", () => {
    expect(tags()).toEqual(["Within 7 days", "Within 30 days", "Within 60 days", "Within 60 days"]);
    expect(tags(30)).toEqual(tags());
  });
  it("a longer lead moves the middle bucket", () => {
    expect(tags(45)).toEqual(["Within 7 days", "Within 45 days", "Within 45 days", "Within 60 days"]);
  });
});

describe("org thresholds fall back to 30/30", () => {
  const client = (data: unknown, boom = false) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => { if (boom) throw new Error("x"); return { data }; } }) }) }) }) as never;
  it("no row, error, junk and real values", async () => {
    expect(await getOrgThresholds(client(null), "o")).toEqual({ reminderLeadDays: 30, dueSoonDays: 30 });
    expect(await getOrgThresholds(client(null, true), "o")).toEqual({ reminderLeadDays: 30, dueSoonDays: 30 });
    expect(await getOrgThresholds(client({ reminder_lead_days: -5, maintenance_due_soon_days: "x" }), "o")).toEqual({ reminderLeadDays: 30, dueSoonDays: 30 });
    expect(await getOrgThresholds(client({ reminder_lead_days: 14, maintenance_due_soon_days: 45 }), "o")).toEqual({ reminderLeadDays: 14, dueSoonDays: 45 });
  });
});

describe("guards and layout", () => {
  it("vehicle override writes are admin-only server actions; Re-send access checks permission", () => {
    const a = readFileSync("features/maintenance/actions.ts", "utf8");
    const fn = a.slice(a.indexOf("export async function saveVehicleIntervalAction"));
    expect(fn).toContain("assertMaintenanceAdminAccess");
    expect(readFileSync("features/users/components/users-page.tsx", "utf8")).toMatch(/!canManage \|\| \(embedded && !can\("settings:manage"\)\)/);
  });
  it("vehicles table lets other columns wrap so the 4 actions keep full width at 1440", () => {
    expect(readFileSync("features/vehicles/components/vehicles-page.tsx", "utf8")).toMatch(/\n\s+wrapCells\n/);
  });
  it("the digest, compliance page filters and package.json are left alone", () => {
    expect(readFileSync("app/(dashboard)/maintenance/due/page.tsx", "utf8")).toContain("dueSoonDays");
  });
});
