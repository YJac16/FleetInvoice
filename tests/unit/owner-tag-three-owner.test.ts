import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildOwnerFilterLabels,
  buildOwnerLabels,
  isOwnerTag,
  matchesOwnerFilter,
  OWNER_FILTERS,
  OWNER_TAGS,
  ownerBucket,
  ownerLabel,
  parseOwnerTag,
} from "@/lib/owner-tag";

const root = path.resolve(__dirname, "../..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");

describe("lib/owner-tag three owners (00125)", () => {
  it("lists yaseen, fadia and mansur in a stable order", () => {
    expect([...OWNER_TAGS]).toEqual(["yaseen", "fadia", "mansur"]);
    expect([...OWNER_FILTERS]).toEqual(["all", "yaseen", "fadia", "mansur"]);
  });

  it("helpers accept and label mansur", () => {
    expect(isOwnerTag("mansur")).toBe(true);
    expect(isOwnerTag("someone")).toBe(false);
    expect(parseOwnerTag("  MANSUR ")).toBe("mansur");
    expect(parseOwnerTag("unassigned")).toBeNull();
    expect(ownerBucket("mansur")).toBe("mansur");
    expect(ownerLabel("mansur")).toBe("Mansur");
    expect(buildOwnerFilterLabels(buildOwnerLabels(undefined))).toEqual({
      all: "All",
      yaseen: "Yaseen",
      fadia: "Fadia",
      mansur: "Mansur",
    });
  });

  it("matchesOwnerFilter isolates each owner", () => {
    expect(matchesOwnerFilter("mansur", "mansur")).toBe(true);
    expect(matchesOwnerFilter("mansur", "fadia")).toBe(false);
    expect(matchesOwnerFilter("fadia", "mansur")).toBe(false);
    expect(matchesOwnerFilter(null, "mansur")).toBe(false);
    expect(matchesOwnerFilter(null, "all")).toBe(true);
  });

  it("owner label env override can rename Mansur", () => {
    expect(buildOwnerLabels('{"mansur":"Cedar"}').mansur).toBe("Cedar");
  });
});

describe("00125 migration + rollback (text checks; behaviour is proven in the local DB dry-run)", () => {
  const mig = read("supabase/migrations/00125_owner_tag_mansur.sql");
  const rb = read("supabase/rollback-00125.sql");

  it("re-adds all three CHECK constraints with mansur", () => {
    for (const t of ["drivers", "vehicles", "invoices"]) {
      expect(mig).toContain(`alter table public.${t} drop constraint if exists ${t}_owner_tag_check;`);
      expect(mig).toContain(
        `add constraint ${t}_owner_tag_check\n  check (owner_tag is null or owner_tag in ('yaseen', 'fadia', 'mansur'))`
      );
    }
  });

  it("only touches the two capture functions' owner check; generators untouched", () => {
    expect(mig.match(/v_owner not in \('yaseen', 'fadia', 'mansur'\)/g)).toHaveLength(2);
    expect(mig).not.toMatch(/create or replace function public\.generate_/);
    // no top-level data write (function bodies are indented): the migration writes no rows
    expect(mig).not.toMatch(/^(insert into|update|delete from)\b/im);
  });

  it("rollback refuses while mansur rows exist and restores two-owner checks", () => {
    expect(rb).toMatch(/owner_tag = 'mansur'/);
    expect(rb).toMatch(/raise exception 'rollback-00125/);
    expect(rb).toContain("owner_tag in ('yaseen', 'fadia'))");
    expect(rb).not.toContain("mansur'))");
  });
});

describe("settings bank blocks", () => {
  it("do not offer a Mansur bank block (DB banking accepts yaseen / fadia only)", () => {
    const src = read("features/settings/components/invoices-section.tsx");
    expect(src).toMatch(/BANKING_OWNER_TAGS = OWNER_TAGS\.filter\(\(tag\) => tag !== "mansur"\)/);
    expect(src).toMatch(/BANKING_OWNER_TAGS\.map/);
  });
});
