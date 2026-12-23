import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/client", () => ({ createClient: () => ({}) }));

import { DRIVER_SUBMISSION_SELECT } from "@/services/driver-submitted-trips.service";
import { STAFF_TRIP_ADMIN_SELECT, STAFF_TRIP_SELECT } from "@/services/staff-trips.service";
import { TRIP_SELECT } from "@/services/trips.service";

/** Top-level embed names of a PostgREST select (alias if present, else table). */
function topLevelEmbeds(select: string): string[] {
  const names: string[] = [];
  let depth = 0;
  let token = "";
  const flush = () => {
    const t = token.trim();
    token = "";
    if (!t) return;
    const m = t.match(/^(?:(\w+):)?(\w+)(?:!\w+)?(?:\s*:\s*\w+)?\s*\(?$/);
    if (m && t.endsWith("(")) names.push(m[1] ?? m[2]);
  };
  for (const ch of select) {
    if (ch === "(") {
      if (depth === 0) {
        token += ch;
        flush();
      }
      depth += 1;
    } else if (ch === ")") {
      depth -= 1;
    } else if (depth === 0) {
      if (ch === ",") token = "";
      else token += ch;
    }
  }
  return names;
}

function nestedDuplicates(select: string): string[] {
  // Same check at every nesting level: split on balanced parentheses.
  const dups: string[] = [];
  const walk = (s: string) => {
    const seen = new Set<string>();
    for (const n of topLevelEmbeds(s)) {
      if (seen.has(n)) dups.push(n);
      seen.add(n);
    }
    let depth = 0;
    let start = -1;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === "(") {
        if (depth === 0) start = i + 1;
        depth += 1;
      } else if (s[i] === ")") {
        depth -= 1;
        if (depth === 0 && start >= 0) walk(s.slice(start, i));
      }
    }
  };
  walk(select);
  return dups;
}

describe("trip selects have no duplicate embeds (42712 trips_companies_1)", () => {
  it("the checker catches a duplicate", () => {
    expect(nestedDuplicates("id, companies:company_id (name), x(a), companies:company_id (name)")).toEqual(["companies"]);
  });

  it.each([
    ["STAFF_TRIP_SELECT", STAFF_TRIP_SELECT],
    ["STAFF_TRIP_ADMIN_SELECT", STAFF_TRIP_ADMIN_SELECT],
    ["DRIVER_SUBMISSION_SELECT", DRIVER_SUBMISSION_SELECT],
    ["TRIP_SELECT", TRIP_SELECT],
  ])("%s", (_name, select) => {
    expect(nestedDuplicates(select)).toEqual([]);
    expect(topLevelEmbeds(select)).toContain("companies");
  });
});
