"use client";

import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import { useOrg } from "@/components/layout/org-context";
import type { DashboardSummary } from "@/features/dashboard/lib/summary";
import type { NavBadgeMap } from "@/lib/nav-model";
import { queryKeys } from "@/utils/query";

/**
 * Nav attention badges. CACHE ONLY: these read counts that other screens have
 * already loaded into the query cache and never start a query of their own, so
 * a badge appears once its source screen has loaded (Trips, Dashboard) and is
 * as fresh as that screen left it. Zero shows nothing. Never money.
 */
const Ctx = createContext<NavBadgeMap>({});
export const useNavBadges = () => useContext(Ctx);

export const navMaintenanceOverdueKey = (orgId: string) =>
  ["nav", "maintenance-overdue", orgId] as const;

/** Keep the count in the cache for the session (no observer would otherwise let it be collected). */
export function publishMaintenanceOverdue(qc: QueryClient, orgId: string, overdue: number) {
  qc.setQueryDefaults(navMaintenanceOverdueKey(orgId), { gcTime: Infinity });
  qc.setQueryData(navMaintenanceOverdueKey(orgId), overdue);
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function NavBadgesProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const { can, canModule, activeOrganisationId: orgId } = useOrg();
  const [badges, setBadges] = useState<NavBadgeMap>({});

  useEffect(() => {
    if (!orgId) return;
    const read = () => {
      const next: NavBadgeMap = {};

      if (can("trips:manage")) {
        const n = qc.getQueryData<number>([...queryKeys.pendingDriverSubmissions(orgId), "count"]);
        if (n && n > 0)
          next["/trips"] = { count: n, label: plural(n, "pending driver submission", "pending driver submissions") };
      }

      if (can("maintenance:view") && canModule("maintenance")) {
        const n = qc.getQueryData<number>(navMaintenanceOverdueKey(orgId));
        if (n && n > 0)
          next["/maintenance"] = { count: n, label: `${n} maintenance ${n === 1 ? "item" : "items"} overdue` };
      }

      if (can("vehicles:view") && can("drivers:view")) {
        const hit = qc
          .getQueriesData<DashboardSummary>({ queryKey: ["dashboard-summary", orgId] })
          .find(([, d]) => d?.vehiclesDue);
        const n = hit?.[1]?.vehiclesDue?.overdue ?? 0;
        if (n > 0)
          next["/compliance"] = { count: n, label: `${n} vehicle ${n === 1 ? "paper" : "papers"} overdue` };
      }

      const key = JSON.stringify(next);
      setBadges((prev) => (JSON.stringify(prev) === key ? prev : next));
    };
    read();
    return qc.getQueryCache().subscribe(read);
  }, [qc, orgId, can, canModule]);

  return <Ctx.Provider value={badges}>{children}</Ctx.Provider>;
}
