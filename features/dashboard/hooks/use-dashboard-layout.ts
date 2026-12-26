"use client";

import { useQuery } from "@tanstack/react-query";

import { useOrg } from "@/components/layout/org-context";
import {
  APP_DEFAULT_LAYOUT,
  dashboardRole,
  type DashboardLayout,
  type DashboardRole,
} from "@/features/dashboard/lib/card-catalogue";
import { useActiveOrgId } from "@/hooks/use-active-org-id";
import { getMyDashboardLayout } from "@/services/dashboard-layout.service";

export const dashboardLayoutKey = (orgId: string | null | undefined) =>
  ["dashboard-layout", orgId ?? "none"] as const;

/** The viewer's dashboard layout; while loading or on any error it is the app default (today's layout). */
export function useDashboardLayout(): {
  role: DashboardRole | null;
  layout: DashboardLayout;
  isLoading: boolean;
} {
  const { activeRole, isPlatformOwner } = useOrg();
  const organisationId = useActiveOrgId();
  const role = dashboardRole(isPlatformOwner, activeRole);
  const query = useQuery({
    queryKey: dashboardLayoutKey(organisationId),
    queryFn: () => getMyDashboardLayout(organisationId!, role),
    enabled: Boolean(organisationId) && role !== null,
    staleTime: 30_000,
  });
  return { role, layout: query.data ?? APP_DEFAULT_LAYOUT, isLoading: query.isLoading };
}
