"use client";

import { useState } from "react";
import { toast } from "sonner";

import { setOrgPlanAction } from "@/app/(platform)/platform/actions";
import { ReasonDialog } from "@/features/platform/components/reason-dialog";
import { PLAN_CODES, PLAN_LABELS, type PlanCode } from "@/features/platform/lib/plans";

export type PlanChangeTarget = { id: string; name: string; plan_code: string | null };

/** The one audited plan-change dialog, used by the org list and the Org Detail drawer. */
export function PlanChangeDialog({
  target,
  onClose,
  onDone,
}: {
  target: PlanChangeTarget | null;
  onClose: () => void;
  onDone?: () => void;
}) {
  const [plan, setPlan] = useState<PlanCode>(() => pickDefault(target));

  return (
    <ReasonDialog
      key={target?.id ?? "none"}
      open={target !== null}
      onOpenChange={(o) => (!o ? onClose() : undefined)}
      title={target ? `Change plan for ${target.name}` : "Change plan"}
      description={
        target
          ? `Currently ${PLAN_LABELS[target.plan_code ?? "none"]}. Takes effect immediately and is recorded in the platform audit log.`
          : ""
      }
      confirmLabel="Switch plan"
      onConfirm={async (reason) => {
        if (!target) return "Nothing to change.";
        const res = await setOrgPlanAction({ organisationId: target.id, planCode: plan, reason });
        if (!res.ok) return res.error;
        toast.success(`${target.name} is now on ${PLAN_LABELS[plan]}`);
        onDone?.();
        return null;
      }}
    >
      <label className="flex flex-col gap-1 text-xs text-muted-foreground">
        New plan
        <select
          value={plan}
          onChange={(e) => setPlan(e.target.value as PlanCode)}
          className="h-10 w-full min-w-0 rounded-lg border border-input bg-background px-3 text-sm text-foreground"
        >
          {PLAN_CODES.map((p) => (
            <option key={p} value={p} disabled={p === target?.plan_code}>
              {PLAN_LABELS[p]}
              {p === target?.plan_code ? " (current)" : ""}
            </option>
          ))}
        </select>
      </label>
    </ReasonDialog>
  );
}

function pickDefault(target: PlanChangeTarget | null): PlanCode {
  return (PLAN_CODES.find((p) => p !== target?.plan_code) ?? "starter") as PlanCode;
}
