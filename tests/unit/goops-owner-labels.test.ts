import { describe, expect, it } from "vitest";

import { buildOwnerFilterLabels, buildOwnerLabels, OWNER_LABELS, ownerLabel } from "@/lib/owner-tag";

describe("owner labels from NEXT_PUBLIC_OWNER_LABELS", () => {
  const defaults = { yaseen: "Yaseen", fadia: "Fadia", mansur: "Mansur", unassigned: "Unassigned" };

  it("unset or invalid JSON gives today's labels", () => {
    expect(buildOwnerLabels(undefined)).toEqual(defaults);
    expect(buildOwnerLabels("")).toEqual(defaults);
    expect(buildOwnerLabels("{not json")).toEqual(defaults);
    expect(buildOwnerLabels("[1,2]")).toEqual(defaults);
    expect(buildOwnerLabels('"x"')).toEqual(defaults);
    expect(buildOwnerLabels('{"yaseen":42,"fadia":"  "}')).toEqual(defaults);
  });

  it("valid JSON replaces labels; partial keeps the rest; extra keys ignored", () => {
    expect(buildOwnerLabels('{"yaseen":"Northgate","fadia":"Harbour","mansur":"Cedar","other":"X"}')).toEqual({
      yaseen: "Northgate",
      fadia: "Harbour",
      mansur: "Cedar",
      unassigned: "Unassigned",
    });
    expect(buildOwnerLabels('{"fadia":"Harbour"}')).toEqual({ ...defaults, fadia: "Harbour" });
    expect(buildOwnerFilterLabels(buildOwnerLabels('{"yaseen":"Northgate"}'))).toEqual({
      all: "All",
      yaseen: "Northgate",
      fadia: "Fadia",
      mansur: "Mansur",
    });
  });

  it("with the env var unset the exported labels are today's (stored keys unchanged)", () => {
    expect(OWNER_LABELS).toEqual(defaults);
    expect(ownerLabel("yaseen")).toBe("Yaseen");
    expect(ownerLabel("mansur")).toBe("Mansur");
    expect(ownerLabel(null)).toBe("Unassigned");
  });
});
