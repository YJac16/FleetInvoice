import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const root = process.cwd();
const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(f) ? [p] : [];
  });
const resolve = (spec: string) => {
  const base = join(root, spec.replace(/^@\//, ""));
  for (const ext of [".tsx", ".ts"]) {
    try { statSync(base + ext); return base + ext; } catch { /* next */ }
  }
  return null;
};

/** A Server Component may render client components but must not CALL functions exported from a "use client" file. */
describe("server/client boundary (rental + profitability + check-in pages)", () => {
  const dirs = ["app/(dashboard)/rental-fleet", "app/(dashboard)/profitability", "app/check-in"];
  const files = dirs.flatMap((d) => walk(join(root, d))).filter((f) => !f.endsWith("actions.ts"));
  it("does not import non-component values from client modules", () => {
    const bad: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      if (/^\s*["']use client["']/.test(src)) continue;
      for (const m of src.matchAll(/import\s+\{([^}]+)\}\s+from\s+"(@\/[^"]+)"/g)) {
        const target = resolve(m[2]);
        if (!target || !/^\s*["']use client["']/.test(readFileSync(target, "utf8"))) continue;
        for (const name of m[1].split(",").map((s) => s.trim().replace(/^type\s+.*/, "")).filter(Boolean)) {
          const n = name.split(" as ")[0].trim();
          if (!/^[A-Z]/.test(n)) bad.push(`${f.replace(root, "")}: ${n} from ${m[2]}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });
  it("zar lives in a module without use client", () => {
    expect(readFileSync(join(root, "features/rental/lib/format.ts"), "utf8")).not.toMatch(/^\s*["']use client["']/m);
  });
});
