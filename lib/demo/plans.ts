/** Plan codes the demo-only tier switcher may set (plans.code, migration 00016). */
export const DEMO_PLAN_CODES = ["starter", "growth", "scale"] as const;
export type DemoPlanCode = (typeof DEMO_PLAN_CODES)[number];

export function isDemoPlanCode(value: unknown): value is DemoPlanCode {
  return typeof value === "string" && (DEMO_PLAN_CODES as readonly string[]).includes(value);
}
