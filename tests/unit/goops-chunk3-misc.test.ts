import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { greetingWord, hourInZone } from "@/features/dashboard/lib/greeting";

const at = (utc: string) => new Date(`2026-03-10T${utc}:00Z`); // SAST = UTC+2

describe("dashboard greeting uses Africa/Johannesburg, not server UTC", () => {
  it("morning, afternoon, evening", () => {
    expect(greetingWord(at("04:00"))).toBe("Morning"); // 06:00 SAST
    expect(greetingWord(at("09:59"))).toBe("Morning"); // 11:59 SAST
    expect(greetingWord(at("10:00"))).toBe("Afternoon"); // 12:00 SAST
    expect(greetingWord(at("15:59"))).toBe("Afternoon"); // 17:59 SAST
    expect(greetingWord(at("16:00"))).toBe("Evening"); // 18:00 SAST
  });
  it("22:45 SAST is Evening (the audit bug), 00:30 SAST is Evening, 05:00 SAST is Morning", () => {
    expect(greetingWord(at("20:45"))).toBe("Evening");
    expect(greetingWord(at("22:30"))).toBe("Evening"); // 00:30 SAST next day
    expect(greetingWord(at("03:00"))).toBe("Morning");
    expect(hourInZone(at("20:45"))).toBe(22);
  });
  it("an explicit zone is honoured", () => {
    expect(hourInZone(at("20:45"), "UTC")).toBe(20);
  });
});

describe("vehicle row actions stay on one line on desktop", () => {
  it("nowrap from xl, wrap kept below", () => {
    const src = readFileSync("components/shared/entity-crud-page.tsx", "utf8");
    expect(src).toMatch(/flex-wrap[^"]*xl:flex-nowrap[^"]*xl:whitespace-nowrap/);
  });
});

describe("Users inside Settings", () => {
  it("reuses UsersPage (embedded) and the re-send action never logs tokens", () => {
    expect(readFileSync("features/settings/components/settings-page.tsx", "utf8")).toContain("<UsersPage embedded />");
    const svc = readFileSync("services/users.service.ts", "utf8");
    const fn = svc.slice(svc.indexOf("export async function resendInvitation"), svc.indexOf("export async function revokeInvitation"));
    expect(fn).not.toMatch(/console\.|metadata:[^}]*token/);
    expect(fn).toContain('status !== "pending"');
    expect(readFileSync("features/users/components/users-page.tsx", "utf8")).toContain("Re-send access");
  });
});
