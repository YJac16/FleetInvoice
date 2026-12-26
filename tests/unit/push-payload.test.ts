import { describe, expect, it } from "vitest";

import { ALERT_TYPES, MONEY_RE, typesForRole } from "@/features/notifications/lib/alert-types";
import type { Alert } from "@/features/notifications/lib/alerts";
import { INJURY_RE, buildPushPayload, buildSummaryPayload, safePushUrl, type PushRole } from "@/lib/push/payload";

const ROLES: PushRole[] = ["organisation_admin", "manager", "dispatcher", "supervisor", "driver"];
const alertFor = (type: string, over: Partial<Alert> = {}): Alert => ({
  key: `inboxd:${type}:1`,
  severity: "recent",
  tag: "New",
  // Hostile free text that must never reach the payload.
  title: "Invoice R1 250.00 total amount; driver broke his leg, hospital",
  body: "Rejected because price was R900 and the passenger was injured and died",
  href: "/driver/trips",
  order: 0,
  ...over,
});

describe("push payload: every catalogue type and role", () => {
  for (const role of ROLES) {
    for (const t of ALERT_TYPES) {
      const allowedByCatalogue = typesForRole(role).some((x) => x.id === t.id);
      const driverBlocked = role === "driver" && (t.group === "finance" || t.group === "maintenance" || t.id.startsWith("invoice"));
      const moneyLabel = MONEY_RE.test(t.label) || INJURY_RE.test(t.label);
      const expected = allowedByCatalogue && !driverBlocked && !moneyLabel;
      it(`${role} / ${t.id}: ${expected ? "built" : "dropped"}`, () => {
        const out = buildPushPayload(alertFor(t.id), role);
        if (!expected) return expect(out).toBeNull();
        expect(out).not.toBeNull();
        const { payload } = out!;
        expect(payload.title).toBe(t.label);
        // Hostile alert text is never used: body is empty without facts.
        expect(payload.body).toBe("");
        expect(`${payload.title} ${payload.body}`).not.toMatch(MONEY_RE);
        expect(`${payload.title} ${payload.body}`).not.toMatch(INJURY_RE);
        if (role === "driver") expect(payload.url === "/driver" || payload.url.startsWith("/driver/")).toBe(true);
        else expect(payload.url.startsWith("/driver")).toBe(false);
      });
    }
  }

  it("drivers never get finance, maintenance or invoice types, even for a forged key", () => {
    for (const id of ["invoice_paid", "maintenance_overdue", "fuel_slip_review", "workshop_bill_waiting"]) {
      expect(buildPushPayload(alertFor(id), "driver")).toBeNull();
    }
  });

  it("fuel_price_missing is dropped for everyone because its label matches the money guard", () => {
    for (const r of ROLES) expect(buildPushPayload(alertFor("fuel_price_missing"), r)).toBeNull();
  });

  it("returns null for keys that map to no alert type", () => {
    expect(buildPushPayload(alertFor("x", { key: "unknown:1" }), "manager")).toBeNull();
  });
});

describe("push payload body facts", () => {
  const compliance = alertFor("x", { key: "compliance:vehicle_disc:v1:2027-01-05", severity: "soon", href: "/compliance" });
  it("allows a registration and a DD/MM/YYYY date only", () => {
    const out = buildPushPayload(compliance, "manager", { registration: "ca 123-456", date: "2027-01-05" });
    expect(out?.payload.body).toBe("CA 123-456 · 05/01/2027");
    expect(out?.payload.title).toBe("Vehicle licence disc expiring or expired");
  });
  it("rejects free text posing as a registration, bad dates and bad counts", () => {
    expect(buildPushPayload(compliance, "manager", { registration: "Rejected: price R500", date: "yesterday", count: -2 })?.payload.body).toBe("");
  });
  it("drops the whole push if a fact would read as money", () => {
    expect(buildPushPayload(compliance, "manager", { registration: "total 12" })).toBeNull();
  });
  it("tag is the alert key", () => {
    expect(buildPushPayload(compliance, "manager")?.payload.tag).toBe(compliance.key);
  });
});

describe("push url", () => {
  it("keeps drivers under /driver and everyone else out of it", () => {
    expect(safePushUrl("driver", "/driver/incidents/1")).toBe("/driver/incidents/1");
    expect(safePushUrl("driver", "/trips")).toBe("/driver");
    expect(safePushUrl("manager", "/driver/trips")).toBe("/");
    expect(safePushUrl("manager", "/incidents/9")).toBe("/incidents/9");
  });
  it("rejects absolute, protocol-relative and odd urls", () => {
    for (const bad of ["https://evil.test", "//evil.test", "/\\evil", "javascript:1", "", null, undefined, "/x\ny"]) {
      expect(safePushUrl("manager", bad as string)).toBe("/");
      expect(safePushUrl("driver", bad as string)).toBe("/driver");
    }
  });
});

describe("summary payload", () => {
  it("counts by group with no amounts", () => {
    const s = buildSummaryPayload(["trip_assigned", "trip_changed", "compliance_driver_pdp"], "driver")!;
    expect(s.title).toBe("GoOps: 3 new alerts");
    expect(s.body).toBe("Compliance and documents: 1 · Trips and dispatch: 2");
    expect(s.url).toBe("/driver");
    expect(`${s.title} ${s.body}`).not.toMatch(MONEY_RE);
  });
  it("is null for nothing, and ignores types the role cannot receive", () => {
    expect(buildSummaryPayload([], "manager")).toBeNull();
    expect(buildSummaryPayload(["invoice_paid"], "driver")).toBeNull();
    expect(buildSummaryPayload(["invoice_paid"], "manager")?.title).toBe("GoOps: 1 new alert");
  });
  it("finance summaries for office roles pass the money guard", () => {
    const s = buildSummaryPayload(ALERT_TYPES.map((t) => t.id), "organisation_admin")!;
    expect(`${s.title} ${s.body}`).not.toMatch(MONEY_RE);
    expect(`${s.title} ${s.body}`).not.toMatch(INJURY_RE);
  });
});
