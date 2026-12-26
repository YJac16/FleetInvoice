"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { useOrg } from "@/components/layout/org-context";
import { DashboardCardPicker } from "@/features/dashboard/components/dashboard-card-picker";
import { dashboardLayoutKey, useDashboardLayout } from "@/features/dashboard/hooks/use-dashboard-layout";
import { isCardAvailable } from "@/features/dashboard/lib/card-availability";
import { appDefaultOrder, cardsForRole, ROLE_LABELS } from "@/features/dashboard/lib/card-catalogue";
import { useActiveOrgId } from "@/hooks/use-active-org-id";
import { resetMyDashboardLayout, saveMyDashboardLayout } from "@/services/dashboard-layout.service";
import { getErrorMessage } from "@/utils/errors";

/**
 * "Dashboard" section in Settings > My account (office) and driver Settings:
 * pick which cards show and in what order. Only the cards the role may see.
 */
export function DashboardSettingsSlot({ audience }: { audience: "office" | "driver" }) {
  const { can, canModule } = useOrg();
  const organisationId = useActiveOrgId();
  const queryClient = useQueryClient();
  const { role, layout } = useDashboardLayout();

  const offered = cardsForRole(role)
    .filter((c) => c.audience === audience)
    .map((c) => c.id)
    .filter((id) => isCardAvailable(id, { can, canModule }));

  const current = layout.order ?? appDefaultOrder(role);
  const roleLabel = role === "platform_owner" ? "platform owner" : role ? ROLE_LABELS[role].toLowerCase() : "";
  const note =
    layout.source === "user"
      ? "Customised"
      : layout.source === "role_default"
        ? `Using your organisation's default for ${roleLabel}`
        : "Using the standard dashboard";

  const refresh = () => queryClient.invalidateQueries({ queryKey: dashboardLayoutKey(organisationId) });
  const save = useMutation({
    mutationFn: (cards: string[]) => saveMyDashboardLayout(organisationId!, cards),
    onSuccess: async () => {
      await refresh();
      toast.success("Dashboard saved");
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });
  const reset = useMutation({
    mutationFn: () => resetMyDashboardLayout(organisationId!),
    onSuccess: async () => {
      await refresh();
      toast.success("Dashboard reset to default");
    },
    onError: (e) => toast.error(getErrorMessage(e)),
  });

  if (!role || !organisationId) return null;
  if (offered.length === 0) return null;

  return (
    <section aria-labelledby="settings-dashboard-h" data-slot="dashboard-settings" className="space-y-3 border-t pt-4">
      <h2 id="settings-dashboard-h" className="font-sans text-base font-semibold">
        Dashboard
      </h2>
      <DashboardCardPicker
        idPrefix="my-dashboard"
        role={role}
        initial={current}
        allowed={offered}
        note={note}
        saveLabel="Save dashboard"
        resetLabel="Reset to default"
        pending={save.isPending || reset.isPending}
        onSave={(cards) => save.mutate(cards)}
        onReset={() => reset.mutate()}
      />
    </section>
  );
}

