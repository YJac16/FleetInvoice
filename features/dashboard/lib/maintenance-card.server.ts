import { getOrgThresholds } from "@/features/maintenance/lib/org-thresholds";
import { createClient } from "@/lib/supabase/server";
import "server-only";

import {
  buildMaintenanceCard,
  type MaintenanceDueCardData,
} from "@/features/dashboard/lib/maintenance-card";
import { listDue, listIntervals } from "@/features/maintenance/lib/insights-queries";
import { assertMaintenanceAccess, assertMaintenanceAdminAccess } from "@/lib/auth/maintenance-access";
import { getSessionContext } from "@/lib/auth/session";
import { PORTAL_CLOCK_TIME_ZONE } from "@/lib/time/portal-clock";

function todayInSast(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: PORTAL_CLOCK_TIME_ZONE }).format(new Date());
}

/**
 * Data for the dashboard "Maintenance due" card. Same access rule as the
 * /maintenance pages (maintenance:view + the maintenance module); anyone else
 * gets null and no card. Reuses the existing forecast (listDue). No rand
 * amounts are read (includeCost: false). Never throws into the dashboard.
 */
export async function getDashboardMaintenanceDue(): Promise<MaintenanceDueCardData | null> {
  try {
    const session = await getSessionContext();
    const organisationId = session?.activeOrganisationId;
    if (!session || !organisationId) return null;
    const input = { organisationId, userId: session.userId };
    const [view, admin] = await Promise.all([
      assertMaintenanceAccess("view", input),
      assertMaintenanceAdminAccess(input),
    ]);
    if (!view.ok) return null;

    const intervals = await listIntervals(organisationId);
    const today = todayInSast();
    // listDue resolves vehicle overrides, so a per-vehicle interval alone also counts as "has intervals".
    const rows = await listDue(organisationId, { today, includeCost: false });
    const hasIntervals = rows.length > 0 || intervals.some((i) => i.interval_km != null || i.interval_months != null);
    const { dueSoonDays } = await getOrgThresholds(await createClient(), organisationId);
    return buildMaintenanceCard(rows, today, { hasIntervals, canEditIntervals: admin.ok, dueSoonDays });
  } catch {
    return null;
  }
}
