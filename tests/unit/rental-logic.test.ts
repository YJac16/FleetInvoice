import { describe, expect, it } from "vitest";

import {
  ageingBucket,
  allocatePayment,
  arrearsCap,
  checkinMessage,
  evaluateRentalVehicles,
  fineFlag,
  isOverCap,
  matchesFleet,
  missedCheckins,
  odometerFlags,
  renewalBand,
  weekStart,
  whatsappNumber,
  whatsappShareUrl,
  type OpenCharge,
} from "@/lib/rental/logic";

describe("payment order", () => {
  const today = "2026-12-30"; // Wednesday, week starts Monday 2026-12-28
  const charges: OpenCharge[] = [
    { id: "topup", type: "deposit_topup", dueDate: "2026-12-28", weekStart: "2026-12-28", remaining: 200 },
    { id: "fine1", type: "fine", dueDate: "2026-12-27", remaining: 300 },
    { id: "rent", type: "rent", dueDate: "2026-12-28", weekStart: "2026-12-28", remaining: 2500 },
    { id: "fine2", type: "fine", dueDate: "2027-01-04", remaining: 300 }, // next week: untouched
  ];

  it("owes 2 500 rent + 300 overdue fine instalment + 200 top-up, pays 2 600", () => {
    const { lines, credit } = allocatePayment(charges, 2600, today);
    expect(lines).toEqual([
      { chargeId: "rent", type: "rent", amount: 2500 },
      { chargeId: "fine1", type: "fine", amount: 100 },
    ]);
    expect(credit).toBe(0);
  });

  it("oldest rent first, then overdue items oldest first, then due this week, then top-ups, then credit", () => {
    const many: OpenCharge[] = [
      { id: "rent-new", type: "rent", dueDate: "2026-12-28", weekStart: "2026-12-28", remaining: 100 },
      { id: "rent-old", type: "rent", dueDate: "2026-12-14", weekStart: "2026-12-14", remaining: 100 },
      { id: "fine-overdue-old", type: "excess", dueDate: "2026-12-01", remaining: 100 },
      { id: "fine-overdue-new", type: "fine", dueDate: "2026-12-20", remaining: 100 },
      { id: "repair-this-week", type: "repair", dueDate: "2026-12-31", remaining: 100 },
      { id: "topup", type: "deposit_topup", dueDate: "2026-12-28", remaining: 100 },
    ];
    const { lines, credit } = allocatePayment(many, 1000, today);
    expect(lines.map((l) => l.chargeId)).toEqual([
      "rent-old", "rent-new", "fine-overdue-old", "fine-overdue-new", "repair-this-week", "topup",
    ]);
    expect(credit).toBe(400);
  });

  it("never touches items due after this week", () => {
    const { lines, credit } = allocatePayment([{ id: "later", type: "fine", dueDate: "2027-02-01", remaining: 500 }], 500, today);
    expect(lines).toEqual([]);
    expect(credit).toBe(500);
  });
});

describe("ageing and the arrears cap", () => {
  it("buckets: current, 1-2 weeks (1-20 days), 3+ weeks (21+)", () => {
    expect(ageingBucket(0)).toBe("current");
    expect(ageingBucket(-3)).toBe("current");
    expect(ageingBucket(1)).toBe("weeks_1_2");
    expect(ageingBucket(20)).toBe("weeks_1_2");
    expect(ageingBucket(21)).toBe("weeks_3_plus");
  });

  it("cap is the lower of deposit held and 1.5 x rent; no deposit held -> 1.5 x rent", () => {
    expect(arrearsCap({ depositHeld: 2000, weeklyRent: 2400 })).toBe(2000);
    expect(arrearsCap({ depositHeld: 5000, weeklyRent: 2500 })).toBe(3750);
    expect(arrearsCap({ depositHeld: 0, weeklyRent: 2500 })).toBe(3750);
    expect(arrearsCap({ depositHeld: 2000, weeklyRent: 2400, depositFactor: 2, rentFactor: 1 })).toBe(2400);
  });

  it("flags only when overdue arrears are above the cap", () => {
    expect(isOverCap(2000, 2000)).toBe(false);
    expect(isOverCap(2000.01, 2000)).toBe(true);
    expect(isOverCap(9999, null)).toBe(false);
  });
});

describe("fines, renewals", () => {
  const today = "2026-12-30";
  it("flags 7 and 2 days before the nomination deadline and after it", () => {
    expect(fineFlag({ status: "received", nominationDeadline: "2027-01-04" }, today)).toEqual({ level: "seven_days", daysLeft: 5 });
    expect(fineFlag({ status: "received", nominationDeadline: "2026-12-31" }, today)).toEqual({ level: "two_days", daysLeft: 1 });
    expect(fineFlag({ status: "received", nominationDeadline: "2026-12-27" }, today)).toEqual({ level: "overdue", daysLeft: -3 });
    expect(fineFlag({ status: "received", nominationDeadline: "2027-02-01" }, today)).toBeNull();
  });
  it("closed fines never flag; charging the driver does not close nomination tracking", () => {
    expect(fineFlag({ status: "transferred", nominationDeadline: "2026-12-27" }, today)).toBeNull();
    expect(fineFlag({ status: "rejected", nominationDeadline: "2026-12-27" }, today)).toBeNull();
    // status is still 'nominated' after a charge, so it still flags
    expect(fineFlag({ status: "nominated", nominationDeadline: "2026-12-27" }, today)?.level).toBe("overdue");
  });
  it("renewal bands 90 / 60 / 30 / 7 and expired", () => {
    expect(renewalBand("2027-02-20", today)?.band).toBe(60);
    expect(renewalBand("2027-03-15", today)?.band).toBe(90);
    expect(renewalBand("2027-01-20", today)?.band).toBe(30);
    expect(renewalBand("2027-01-03", today)?.band).toBe(7);
    expect(renewalBand("2026-12-29", today)?.band).toBe("expired");
    expect(renewalBand("2027-12-01", today)).toBeNull();
    expect(renewalBand(null, today)).toBeNull();
  });
});

describe("check-ins", () => {
  // Wednesday 30 Dec 2026 12:00 SAST = 10:00 UTC; Sunday 18:00 SAST deadlines
  const now = new Date("2026-12-30T10:00:00Z");
  it("weekStart is the Monday", () => {
    expect(weekStart("2026-12-30")).toBe("2026-12-28");
    expect(weekStart("2026-12-28")).toBe("2026-12-28");
    expect(weekStart("2027-01-03")).toBe("2026-12-28");
  });
  it("counts missed weeks and prompts after two in a row", () => {
    const r = missedCheckins({ startDate: "2026-11-30", checkedWeeks: new Set(["2026-11-30", "2026-12-07"]), now });
    expect(r.missedWeeks).toEqual(["2026-12-14", "2026-12-21"]);
    expect(r.consecutive).toBe(2);
    expect(r.prompt).toBe(true);
  });
  it("this week is not missed before Sunday 18:00", () => {
    const r = missedCheckins({ startDate: "2026-12-21", checkedWeeks: new Set(["2026-12-21"]), now });
    expect(r.missedWeeks).toEqual([]);
    expect(r.prompt).toBe(false);
  });
  it("a check-in resets the run", () => {
    const r = missedCheckins({ startDate: "2026-11-30", checkedWeeks: new Set(["2026-12-14"]), now });
    expect(r.consecutive).toBe(1);
    expect(r.prompt).toBe(false);
  });
  it("odometer flags: lower, unchanged, jump over the limit", () => {
    expect(odometerFlags({ lastAccepted: 35000, reading: 34000 })).toEqual(["lower_than_last"]);
    expect(odometerFlags({ lastAccepted: 35000, reading: 35000 })).toEqual(["unchanged"]);
    expect(odometerFlags({ lastAccepted: 35000, reading: 38001 })).toEqual(["jump_over_limit"]);
    expect(odometerFlags({ lastAccepted: 35000, reading: 38000 })).toEqual([]);
    expect(odometerFlags({ lastAccepted: null, reading: 5 })).toEqual([]);
  });
});

describe("WhatsApp share", () => {
  it("normalises South African numbers", () => {
    expect(whatsappNumber("+27 82 555 0101")).toBe("27825550101");
    expect(whatsappNumber("082 555 0101")).toBe("27825550101");
    expect(whatsappNumber("0027825550101")).toBe("27825550101");
    expect(whatsappNumber("abc")).toBeNull();
    expect(whatsappNumber(null)).toBeNull();
  });
  it("builds wa.me/<phone>?text=<message + private link>", () => {
    const link = "https://app.example.com/check-in/TOKEN";
    const url = whatsappShareUrl("082 555 0101", checkinMessage("Thabo", link));
    expect(url.startsWith("https://wa.me/27825550101?text=")).toBe(true);
    expect(decodeURIComponent(url.split("?text=")[1])).toContain(link);
  });
});

describe("fleet filter", () => {
  it("treats a missing label as Staff & Travel", () => {
    expect(matchesFleet(undefined, "staff_travel")).toBe(true);
    expect(matchesFleet(null, "rental_fleet")).toBe(false);
    expect(matchesFleet("rental_fleet", "rental_fleet")).toBe(true);
    expect(matchesFleet("rental_fleet", "all")).toBe(true);
  });
});

describe("rental profitability per car", () => {
  const range = { from: "2026-12-01", to: "2026-12-31" };
  const base = { vehicleName: "A", registration: "X", rentCharged: 0, overdueArrears: 0, maintenanceRecords: 0, impoundDays: 0, workshopDays: 0 };
  it("owner fuel is R0; net cash = rent collected - maintenance - vehicle costs", () => {
    const { rows } = evaluateRentalVehicles({
      vehicles: [{ ...base, vehicleId: "v1", rentCollected: 10000, maintenanceCost: 1000 }],
      items: [
        { id: "i1", vehicleId: "v1", kind: "finance", name: "Finance", frequency: "monthly", amount: 4000, startDate: "2025-01-01", endDate: null },
        { id: "i2", vehicleId: "v1", kind: "insurance", name: "Insurance", frequency: "monthly", amount: 1000, startDate: null, endDate: null },
      ],
      incidents: [],
      signals: new Map(),
      range,
    });
    const r = rows[0];
    expect(r.ownerFuel).toBe(0);
    expect(r.vehicleCosts).toBe(5000);
    expect(r.netCash).toBe(4000);
    expect(r.upkeepPct).toBe(10);
    expect(r.verdict).toBe("worth_running");
  });
  it("a car that costs more than it collects is not paying its way", () => {
    const { rows } = evaluateRentalVehicles({
      vehicles: [{ ...base, vehicleId: "v2", rentCollected: 2000, maintenanceCost: 3000 }],
      items: [], incidents: [], signals: new Map(), range,
    });
    expect(rows[0].verdict).toBe("not_worth_it");
    expect(rows[0].upkeepPct).toBe(150);
  });
  it("alerts, arrears or downtime put a profitable car on watch", () => {
    const { rows } = evaluateRentalVehicles({
      vehicles: [{ ...base, vehicleId: "v3", rentCollected: 10000, maintenanceCost: 100, overdueArrears: 500, impoundDays: 6 }],
      items: [], incidents: [], signals: new Map([["v3", { latestOdometer: 1, weeklyKm: 1, openAlerts: 1 }]]), range,
    });
    expect(rows[0].verdict).toBe("watch");
    expect(rows[0].reasons.length).toBeGreaterThan(1);
  });
});
