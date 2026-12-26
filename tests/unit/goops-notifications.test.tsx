// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/notifications/actions", () => ({ getServerAlertData: vi.fn() }));
vi.mock("@/components/layout/org-context", () => ({ useOrg: vi.fn() }));
import {
  billAlerts,
  complianceAlerts,
  driverTripResultAlerts,
  inboxAlerts,
  invoiceAlerts,
  isUnread,
  loadRead,
  maintenanceAlerts,
  readStorageKey,
  saveRead,
  sortAlerts,
} from "@/features/notifications/lib/alerts";
import { AlertsList } from "@/features/notifications/components/alerts-bell";
import type { ComplianceRenewalRow } from "@/services/compliance.service";

const row = (o: Partial<ComplianceRenewalRow>): ComplianceRenewalRow => ({
  subject_kind: "driver_pdp",
  subject_id: "d1",
  organisation_id: "o",
  driver_id: "d1",
  vehicle_id: null,
  subject_name: "Sipho",
  registration_number: null,
  document_label: null,
  expires_on: "2026-12-30",
  days_remaining: 5,
  status: "x",
  ...o,
});

describe("derived alerts", () => {
  it("compliance: severity tags, stable key with expiry date, 60-day cap", () => {
    const a = complianceAlerts(
      [
        row({ days_remaining: -3, expires_on: "2026-12-01" }),
        row({ subject_id: "d2", days_remaining: 5 }),
        row({ subject_id: "d3", days_remaining: 20 }),
        row({ subject_id: "d4", days_remaining: 55 }),
        row({ subject_id: "d5", days_remaining: 90 }),
        row({ subject_kind: "vehicle_disc", subject_id: "v1", registration_number: "CA 123", subject_name: "Hilux", days_remaining: 10 }),
      ],
      "/compliance"
    );
    expect(a.map((x) => x.tag)).toEqual(["Expired", "Within 7 days", "Within 30 days", "Within 60 days", "Within 30 days"]);
    expect(a[0].key).toBe("compliance:driver_pdp:d1:2026-12-01");
    expect(a[0].severity).toBe("overdue");
    expect(a.at(-1)!.title).toContain("CA 123");
    expect(a.every((x) => x.href === "/compliance")).toBe(true);
  });

  it("a renewed document gets a new key, so it is unread again", () => {
    const old = complianceAlerts([row({ expires_on: "2026-12-30" })], "/compliance")[0];
    const renewed = complianceAlerts([row({ expires_on: "2027-12-30" })], "/compliance")[0];
    const read = new Set([old.key]);
    expect(isUnread(old, read)).toBe(false);
    expect(isUnread(renewed, read)).toBe(true);
  });

  it("maintenance labels figures as estimates and links /maintenance/due", () => {
    const [a] = maintenanceAlerts([
      { key: "v:c", vehicle: "Hilux", part: "Service", status: "overdue", dueKm: 120000, dueDate: null },
    ]);
    expect(a.body).toContain("(estimate)");
    expect(a.body).toContain("~120");
    expect(a.href).toBe("/maintenance/due");
    expect(a.severity).toBe("overdue");
  });

  it("sorts overdue, then due soon, then recent", () => {
    const sorted = sortAlerts([
      ...billAlerts([{ id: "b", billDate: "2026-12-20", invoiceRef: "X", supplier: "S" }]),
      ...complianceAlerts([row({ days_remaining: 10 }), row({ subject_id: "z", days_remaining: -1 })], "/compliance"),
    ]);
    expect(sorted.map((a) => a.severity)).toEqual(["overdue", "soon", "recent"]);
  });

  it("invoice alerts only for the last 7 days and never carry amounts", () => {
    const now = new Date("2026-12-25T10:00:00Z");
    const a = invoiceAlerts(
      [
        { id: "i1", issued_at: "2026-12-24T08:00:00Z", paid_at: null, period_start: "2026-12-01", period_end: "2026-12-15", companies: { name: "Acme" } },
        { id: "i2", issued_at: "2026-11-01T08:00:00Z", paid_at: null, period_start: "2026-10-01", period_end: "2026-10-15" },
      ],
      now
    );
    expect(a).toHaveLength(1);
    expect(JSON.stringify(a)).not.toMatch(/R\s?\d|total|amount/i);
  });

  it("driver trip results: approved/rejected recently, link to driver pages, no amounts", () => {
    const now = new Date("2026-12-25T10:00:00Z");
    const a = driverTripResultAlerts(
      [
        { id: "t1", planned_start: "2026-12-23T08:00:00Z", approved_at: "2026-12-24T08:00:00Z" },
        { id: "t2", planned_start: "2026-12-22T08:00:00Z", rejected_reason: "Wrong km" },
      ],
      now
    );
    expect(a.map((x) => x.tag).sort()).toEqual(["Approved", "Rejected"]);
    expect(a.every((x) => x.href.startsWith("/driver"))).toBe(true);
  });

  it("existing inbox rows use their own read_at", () => {
    const [a] = inboxAlerts("admin", [
      { id: "n1", title: "T", body: "B", created_at: "2026-12-20T00:00:00Z", read_at: null },
    ]);
    expect(isUnread(a, new Set())).toBe(true);
    const [b] = inboxAlerts("admin", [
      { id: "n2", title: "T", body: "B", created_at: "2026-12-20T00:00:00Z", read_at: "2026-12-21T00:00:00Z" },
    ]);
    expect(isUnread(b, new Set())).toBe(false);
  });
});

describe("read state", () => {
  beforeEach(() => window.localStorage.clear());

  it("uses goops.notifications.read.v1:<user>:<org> and prunes stale keys", () => {
    const k = readStorageKey("u1", "o1");
    expect(k).toBe("goops.notifications.read.v1:u1:o1");
    saveRead(k, new Set(["a", "gone"]), ["a", "b"]);
    expect([...loadRead(k)]).toEqual(["a"]);
    expect(loadRead("missing").size).toBe(0);
  });
});

describe("AlertsList", () => {
  const alerts = sortAlerts(complianceAlerts([row({ days_remaining: -2 }), row({ subject_id: "q", days_remaining: 12 })], "/compliance"));

  it("groups, marks unread, opens and marks all", () => {
    const onOpen = vi.fn();
    const onMarkAll = vi.fn();
    render(<AlertsList alerts={alerts} isUnread={() => true} onOpen={onOpen} onMarkAll={onMarkAll} unread={2} loading={false} />);
    expect(screen.getByRole("heading", { name: "Overdue and expired" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Due soon" })).toBeTruthy();
    fireEvent.click(screen.getAllByRole("link")[0]);
    expect(onOpen).toHaveBeenCalledWith(alerts[0]);
    fireEvent.click(screen.getByRole("button", { name: "Mark all read" }));
    expect(onMarkAll).toHaveBeenCalled();
  });

  it("empty state", () => {
    render(<AlertsList alerts={[]} isUnread={() => false} onOpen={vi.fn()} onMarkAll={vi.fn()} unread={0} loading={false} />);
    expect(screen.getByText("You're all caught up.")).toBeTruthy();
  });
});
