"use server";

import type { BillAlertRow, MaintenanceAlertRow } from "@/features/notifications/lib/alerts";
import { listDue } from "@/features/maintenance/lib/insights-queries";
import { getOrgThresholds } from "@/features/maintenance/lib/org-thresholds";
import { serviceStatus } from "@/features/maintenance/lib/service-status";
import { assertMaintenanceAccess } from "@/lib/auth/maintenance-access";
import { getSessionContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { PORTAL_CLOCK_TIME_ZONE } from "@/lib/time/portal-clock";

export type ServerAlertData = { maintenance: MaintenanceAlertRow[]; bills: BillAlertRow[]; reminderLeadDays?: number };

/**
 * Maintenance + workshop-bill alert rows, same access rule as the dashboard
 * Maintenance due card (maintenance:view and the module: admin, manager).
 * Reuses listDue (no rand amounts: includeCost false) and the viewer's own
 * session for the bills read. Null when not allowed; never throws.
 */
export async function getServerAlertData(): Promise<ServerAlertData | null> {
  try {
    const session = await getSessionContext();
    const organisationId = session?.activeOrganisationId;
    if (!session || !organisationId) return null;
    const access = await assertMaintenanceAccess("view", { organisationId, userId: session.userId });
    if (!access.ok) return null;

    const today = new Intl.DateTimeFormat("en-CA", { timeZone: PORTAL_CLOCK_TIME_ZONE }).format(new Date());
    const thresholds = await getOrgThresholds(await createClient(), organisationId);
    const due = await listDue(organisationId, { today, includeCost: false });
    const maintenance: MaintenanceAlertRow[] = [];
    for (const r of due) {
      const status = serviceStatus(r, today, thresholds.dueSoonDays);
      if (status === "overdue" || status === "due_soon")
        maintenance.push({
          key: r.key,
          vehicle: r.vehicle_label,
          part: r.category_name,
          status,
          dueKm: r.dueKm,
          dueDate: r.dueDate,
        });
    }

    const supabase = await createClient();
    const { data } = await supabase
      .from("workshop_bills")
      .select("id, bill_date, invoice_ref, supplier:suppliers(name)")
      .eq("organisation_id", organisationId)
      .eq("status", "draft")
      .is("deleted_at", null)
      .order("bill_date", { ascending: false })
      .limit(20);
    const bills: BillAlertRow[] = (data ?? []).map((row) => {
      const b = row as unknown as {
        id: string;
        bill_date: string;
        invoice_ref: string;
        supplier: { name: string } | { name: string }[] | null;
      };
      const s = Array.isArray(b.supplier) ? b.supplier[0] : b.supplier;
      return { id: b.id, billDate: b.bill_date, invoiceRef: b.invoice_ref, supplier: s?.name ?? "Supplier" };
    });
    return { maintenance, bills, reminderLeadDays: thresholds.reminderLeadDays };
  } catch {
    return null;
  }
}
