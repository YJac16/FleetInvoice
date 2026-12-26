import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "../..");
const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");

// Pass B: dormant Stripe code is gone; payments come later with a South African
// provider. The stripe_* DB columns (00013) stay so no live migration changes.
describe("no Stripe code in the app", () => {
  it.each([
    "app/api/billing/checkout/route.ts",
    "app/api/billing/portal/route.ts",
    "app/api/webhooks/stripe/route.ts",
    "lib/stripe.ts",
  ])("%s is removed", (rel) => {
    expect(existsSync(path.join(root, rel))).toBe(false);
  });

  it("package.json has no stripe dependency; env schema and .env.example have no Stripe vars", () => {
    const pkg = JSON.parse(read("package.json")) as { dependencies: Record<string, string> };
    expect(pkg.dependencies.stripe).toBeUndefined();
    expect(read("lib/env.ts")).not.toMatch(/stripe/i);
    expect(read(".env.example")).not.toMatch(/stripe/i);
  });

  it("subscriptions UI has no checkout / portal triggers", () => {
    for (const rel of [
      "features/subscriptions/components/subscriptions-page.tsx",
      "features/subscriptions/components/plan-card.tsx",
    ]) {
      expect(read(rel)).not.toMatch(/checkout|portal|stripe/i);
    }
  });

  it("00013 is untouched: the stripe_* columns still exist", () => {
    expect(read("supabase/migrations/00013_phase9_subscriptions.sql")).toMatch(/stripe_customer_id/);
  });
});
