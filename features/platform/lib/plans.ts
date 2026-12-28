export const PLAN_CODES = ["starter", "growth", "scale"] as const;
export type PlanCode = (typeof PLAN_CODES)[number];

export const PLAN_LABELS: Record<string, string> = {
  starter: "Starter",
  growth: "Growth",
  scale: "Scale",
  none: "No plan",
};

export const PLAN_COLORS: Record<string, string> = {
  starter: "#5a6b82",
  growth: "#006dff",
  scale: "#00a371",
  none: "#b45309",
};
