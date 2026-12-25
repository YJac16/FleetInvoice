"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Lock } from "lucide-react";
import { toast } from "sonner";

import { useOrg } from "@/components/layout/org-context";
import { Switch } from "@/components/ui/switch";
import { CollapsibleCard } from "@/features/settings/components/org-profile-extras";
import {
  MATRIX_MODULES,
  MATRIX_ROLES,
  MODULE_ROW_LABELS,
  ROLE_LABELS,
  roleModuleEnabled,
  type MatrixModule,
  type MatrixRole,
} from "@/features/settings/lib/role-modules";
import { patchOrgCompany } from "@/services/org-company.service";
import { getRoleModulesState, saveRoleModule } from "@/services/role-modules.service";
import { getErrorMessage } from "@/utils/errors";

/**
 * Settings > Organisation > Role modules (N1). Which modules each office role can use, inside the plan.
 * It can only narrow: plan AND role setting AND not hidden. Off by default (feature_role_modules);
 * while off the matrix is shown disabled and changes nothing. Only the platform owner switches the flag.
 */
export function RoleModulesCard({ organisationId }: { organisationId: string }) {
  const qc = useQueryClient();
  const { isPlatformOwner, activeRole, canModule } = useOrg();
  const key = ["role-modules-state", organisationId];
  const q = useQuery({ queryKey: key, queryFn: () => getRoleModulesState(organisationId), retry: false });
  const flagOn = q.data?.flagOn === true;
  const rows = q.data?.rows ?? [];
  const canEditCells = flagOn && (activeRole === "organisation_admin" || isPlatformOwner);

  const cell = useMutation({
    mutationFn: (v: { role: MatrixRole; module: MatrixModule; enabled: boolean }) => saveRoleModule(organisationId, v.role, v.module, v.enabled),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: key });
      await qc.invalidateQueries({ queryKey: ["role-modules"] });
      toast.success("Role modules saved");
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const flag = useMutation({
    mutationFn: (on: boolean) => patchOrgCompany(organisationId, { feature_role_modules: on }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: key });
      await qc.invalidateQueries({ queryKey: ["role-modules"] });
      toast.success("Role modules setting saved");
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  const inPlan = (m: MatrixModule) => isPlatformOwner || canModule(m);
  const renderCell = (role: MatrixRole, module: MatrixModule) => {
    const planOff = !inPlan(module);
    const on = !planOff && roleModuleEnabled(rows, role, module);
    return (
      <Switch
        checked={on}
        disabled={!canEditCells || planOff || cell.isPending}
        aria-label={`${ROLE_LABELS[role]}: ${MODULE_ROW_LABELS[module]}`}
        onCheckedChange={(enabled) => cell.mutate({ role, module, enabled })}
      />
    );
  };

  return (
    <CollapsibleCard
      id="role-modules"
      wide
      title="Role modules"
      summary={q.isLoading ? "Loading…" : flagOn ? "On: narrows what each role can open." : "Off: every role keeps what its plan allows."}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 px-3 py-3" data-testid="role-modules-flag">
        <div className="min-w-0">
          <p id="role-modules-flag-label" className="text-sm font-medium">Per-role modules</p>
          <p className="text-sm text-muted-foreground">
            {flagOn ? "On." : "Off. The matrix below is a preview and changes nothing."}{" "}
            {isPlatformOwner ? "" : "Only the platform owner can change this."}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Switch
            checked={flagOn}
            disabled={!isPlatformOwner || flag.isPending || q.isLoading}
            aria-labelledby="role-modules-flag-label"
            onCheckedChange={(on) => flag.mutate(on)}
          />
          {isPlatformOwner ? null : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-2.5 py-1 text-xs font-medium text-secondary-foreground">
              <Lock className="size-3" aria-hidden />
              Platform owner only
            </span>
          )}
        </div>
      </div>

      <p className="text-sm text-muted-foreground">
        This can only switch things off. A module your plan does not include, or that GoOps has hidden, stays off whatever is set here.
        Dashboard, Users and Settings are always on for every role, so an admin is never locked out.
      </p>

      {/* Phone: one card per role. */}
      <div className="space-y-3 md:hidden" data-testid="role-modules-cards">
        {MATRIX_ROLES.map((role) => (
          <div key={role} className="rounded-xl border p-3">
            <h3 className="font-sans text-sm font-semibold">{ROLE_LABELS[role]}</h3>
            <ul className="mt-2 divide-y">
              {MATRIX_MODULES.map((m) => (
                <li key={m} className="flex min-h-11 items-center justify-between gap-3 py-1.5">
                  <span className="min-w-0 text-sm">
                    {MODULE_ROW_LABELS[m]}
                    {inPlan(m) ? null : <span className="block text-xs text-muted-foreground">Not in your plan</span>}
                  </span>
                  {renderCell(role, m)}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      {/* Tablet and up: roles across, modules down. */}
      <div className="hidden overflow-x-auto md:block" data-testid="role-modules-table">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left">
              <th scope="col" className="py-2 pr-3 font-medium">Module</th>
              {MATRIX_ROLES.map((r) => (
                <th key={r} scope="col" className="px-3 py-2 text-center font-medium">{ROLE_LABELS[r]}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="border-b bg-muted/30">
              <th scope="row" className="py-2 pr-3 text-left font-normal">Dashboard, Users, Settings</th>
              {MATRIX_ROLES.map((r) => (
                <td key={r} className="px-3 py-2 text-center text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1"><Lock className="size-3" aria-hidden />Always on</span>
                </td>
              ))}
            </tr>
            {MATRIX_MODULES.map((m) => (
              <tr key={m} className="border-b last:border-0">
                <th scope="row" className="py-2 pr-3 text-left font-normal">
                  {MODULE_ROW_LABELS[m]}
                  {inPlan(m) ? null : <span className="block text-xs text-muted-foreground">Not in your plan</span>}
                </th>
                {MATRIX_ROLES.map((r) => (
                  <td key={r} className="px-3 py-2 text-center">{renderCell(r, m)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </CollapsibleCard>
  );
}
