"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { DEMO_PLAN_CODES, type DemoPlanCode } from "@/lib/demo/plans";
import { cn } from "@/lib/utils";

const LABELS: Record<DemoPlanCode, string> = {
  starter: "Starter",
  growth: "Growth",
  scale: "Scale",
};

export function DemoPlanSwitcherPanel({ current }: { current: DemoPlanCode | null }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [active, setActive] = useState<DemoPlanCode | null>(current);
  const [pending, setPending] = useState<DemoPlanCode | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function choose(plan: DemoPlanCode) {
    if (pending || plan === active) return;
    setPending(plan);
    setError(null);
    try {
      const res = await fetch("/api/demo/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(json.error ?? "Plan change failed");
        return;
      }
      setActive(plan);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["entitlements"] }),
        queryClient.invalidateQueries({ queryKey: ["subscription"] }),
        queryClient.invalidateQueries({ queryKey: ["subscriptions"] }),
        queryClient.invalidateQueries({ queryKey: ["vehicles-count"] }),
        queryClient.invalidateQueries({ queryKey: ["plans"] }),
      ]);
      router.refresh();
    } catch {
      setError("Plan change failed");
    } finally {
      setPending(null);
    }
  }

  return (
    <div
      data-testid="demo-plan-switcher"
      className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-500 bg-background px-3 py-2 text-sm"
    >
      <span className="rounded bg-amber-500 px-1.5 py-0.5 text-xs font-bold tracking-wide text-black">
        DEMO
      </span>
      <span className="text-muted-foreground">Try a plan</span>
      <div role="group" aria-label="Demo plan" className="inline-flex gap-1">
        {DEMO_PLAN_CODES.map((code) => (
          <button
            key={code}
            type="button"
            aria-pressed={active === code}
            disabled={pending !== null}
            onClick={() => void choose(code)}
            className={cn(
              "h-8 rounded-md border px-3 text-sm font-medium transition-colors duration-150 motion-reduce:transition-none disabled:opacity-60",
              active === code
                ? "border-primary bg-primary text-primary-foreground"
                : "border-border bg-background hover:bg-muted"
            )}
          >
            {pending === code ? "Switching…" : LABELS[code]}
          </button>
        ))}
      </div>
      {error ? (
        <span role="alert" className="text-destructive">
          {error}
        </span>
      ) : null}
    </div>
  );
}
