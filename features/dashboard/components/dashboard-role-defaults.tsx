"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";

import { CompactSelect } from "@/components/shared/compact-select";
import { DashboardCardPicker } from "@/features/dashboard/components/dashboard-card-picker";
import { dashboardLayoutKey } from "@/features/dashboard/hooks/use-dashboard-layout";
import {
  appDefaultOrder,
  cardsForRole,
  filterForRole,
  ROLE_LABELS,
  type DashboardRole,
} from "@/features/dashboard/lib/card-catalogue";
import { useActiveOrgId } from "@/hooks/use-active-org-id";
import { getRoleDefault, resetRoleDefault, saveRoleDefault } from "@/services/dashboard-layout.service";
import { getErrorMessage } from "@/utils/errors";

const ROLES = ["organisation_admin", "manager", "dispatcher", "supervisor", "driver"] as const;
type PickableRole = (typeof ROLES)[number];

/** Organisation > Dashboard defaults (organisation admin / platform owner; the RPCs enforce it). */
export function DashboardRoleDefaults() {
  const organisationId = useActiveOrgId();
  const queryClient = useQueryClient();
  const [role, setRole] = useState<PickableRole>("manager");

  const query = useQuery({
    queryKey: ["dashboard-role-default", organisationId, role],
    queryFn: () => getRoleDefault(organisationId!, role),
    enabled: Boolean(organisationId),
  });

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["dashboard-role-default", organisationId] });
    // The signed-in admin's own layout may follow their role default.
    await queryClient.invalidateQueries({ queryKey: dashboardLayoutKey(organisationId) });
  };
  const save = useMutation({
    mutationFn: (cards: string[]) => saveRoleDefault(organisationId!, role, cards),
    onSuccess: async () => {
      await refresh();
      toast.success("Default saved");
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const reset = useMutation({
    mutationFn: () => resetRoleDefault(organisationId!, role),
    onSuccess: async () => {
      await refresh();
      toast.success("Default reset to app default");
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  if (!organisationId) return null;
  const roleKey: DashboardRole = role;
  const saved = query.data ? filterForRole(roleKey, query.data) : null;
  const initial = saved ?? appDefaultOrder(roleKey);

  return (
    <div className="space-y-4">
      <CompactSelect
        label="Role"
        value={role}
        options={ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r] }))}
        onChange={(r) => setRole(r)}
      />
      <DashboardCardPicker
        key={role}
        idPrefix="role-default"
        role={roleKey}
        initial={initial}
        allowed={cardsForRole(roleKey).map((c) => c.id)}
        note={`Applies to people who haven't customised their dashboard.${saved ? "" : " Currently the app default."}`}
        saveLabel="Save default"
        resetLabel="Reset default to app default"
        pending={save.isPending || reset.isPending || query.isLoading}
        onSave={(cards) => save.mutate(cards)}
        onReset={() => reset.mutate()}
      />
    </div>
  );
}
