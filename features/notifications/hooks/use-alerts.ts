"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";

import { useOrg } from "@/components/layout/org-context";
import { getServerAlertData } from "@/features/notifications/actions";
import {
  billAlerts,
  complianceAlerts,
  driverTripResultAlerts,
  inboxAlerts,
  incidentAlerts,
  invoiceAlerts,
  isUnread,
  loadRead,
  maintenanceAlerts,
  pendingTripAlerts,
  readStorageKey,
  saveRead,
  sortAlerts,
  COMPLIANCE_WINDOW_DAYS,
  type Alert,
} from "@/features/notifications/lib/alerts";
import { alertTypeOf, resolveChannels, typesForRole } from "@/features/notifications/lib/alert-types";
import { listRecentInvoiceEvents } from "@/features/notifications/lib/queries";
import { listComplianceRenewals, listMyCompliance } from "@/services/compliance.service";
import {
  listMyDriverNotifications,
  markNotificationRead,
} from "@/services/driver-notifications.service";
import {
  listMyPrefs,
  listOrgDefaults,
  listMyReads,
  upsertMyReads,
} from "@/services/notification-preferences.service";
import { getOrgThresholds } from "@/features/maintenance/lib/org-thresholds";
import { createClient as createBrowserClient } from "@/lib/supabase/client";
import { listIncidentsForAlerts } from "@/services/incidents.service";
import { incidentAccess } from "@/lib/incidents/access";
import { listMyAdminNotifications, markAdminNotificationRead } from "@/services/admin-notifications.service";
import { listMyDriverSubmissions, listPendingDriverSubmissions } from "@/services/driver-submitted-trips.service";

const OFFICE_ROLES = ["organisation_admin", "manager", "dispatcher", "supervisor"] as const;
const MONEY_ROLES = ["organisation_admin", "manager"] as const;

/** Alerts for the signed-in user, derived from data they can already read. Never any rand amount. */
export function useAlerts() {
  const { profile, activeOrganisationId: orgId, activeRole, isPlatformOwner, can, canModule } = useOrg();
  const queryClient = useQueryClient();

  const isDriver = activeRole === "driver";
  const isOffice = isPlatformOwner || (activeRole !== null && (OFFICE_ROLES as readonly string[]).includes(activeRole));
  const isMoney = isPlatformOwner || (activeRole !== null && (MONEY_ROLES as readonly string[]).includes(activeRole));
  const on = Boolean(orgId);
  const opts = { retry: false, refetchInterval: 60_000, staleTime: 30_000 } as const;
  const org = orgId ?? "none";

  const compliance = useQuery({
    queryKey: ["alerts", "compliance", org, isDriver],
    queryFn: () => (isDriver ? listMyCompliance(orgId!) : listComplianceRenewals(orgId!, COMPLIANCE_WINDOW_DAYS)),
    enabled: on && (isOffice || isDriver),
    ...opts,
  });
  const thresholds = useQuery({
    queryKey: ["alerts", "thresholds", org],
    queryFn: () => getOrgThresholds(createBrowserClient(), orgId!),
    enabled: on && isMoney, // org_settings is readable by admin and manager only; others keep the default 30
    retry: false,
    staleTime: 120_000,
  });
  const server = useQuery({
    queryKey: ["alerts", "server", org],
    queryFn: () => getServerAlertData(),
    enabled: on && isMoney && can("maintenance:view") && canModule("maintenance"),
    retry: false,
    refetchInterval: 300_000,
    staleTime: 120_000,
  });
  const pending = useQuery({
    queryKey: ["alerts", "pending-trips", org],
    queryFn: () => listPendingDriverSubmissions(orgId!),
    enabled: on && isOffice && (isMoney || activeRole === "dispatcher" || isPlatformOwner),
    ...opts,
  });
  const invoices = useQuery({
    queryKey: ["alerts", "invoices", org],
    queryFn: () => listRecentInvoiceEvents(orgId!),
    enabled: on && isMoney && can("invoices:view") && canModule("billing"),
    ...opts,
  });
  const adminInbox = useQuery({
    queryKey: ["alerts", "admin-inbox", org],
    queryFn: () => listMyAdminNotifications(orgId!),
    enabled: on && isOffice,
    ...opts,
  });
  const driverInbox = useQuery({
    queryKey: ["alerts", "driver-inbox", org],
    queryFn: () => listMyDriverNotifications(orgId!),
    enabled: on && isDriver,
    ...opts,
  });
  const mySubmissions = useQuery({
    queryKey: ["alerts", "my-submissions", org],
    queryFn: () => listMyDriverSubmissions(orgId!),
    enabled: on && isDriver,
    ...opts,
  });

  const incidentView = isDriver || isPlatformOwner || activeRole === "organisation_admin" || activeRole === "manager" || activeRole === "dispatcher";
  const incidents = useQuery({
    queryKey: ["alerts", "incidents", org, isDriver],
    queryFn: () => listIncidentsForAlerts(orgId!),
    enabled: on && incidentView,
    ...opts,
  });

  const userId = profile?.id ?? null;
  const storageKey = userId && orgId ? readStorageKey(userId, orgId) : null;
  const [read, setRead] = useState<Set<string>>(() => new Set());

  const prefs = useQuery({
    queryKey: ["alerts", "prefs", org, userId],
    queryFn: () => listMyPrefs(orgId!, userId!),
    enabled: on && Boolean(userId),
    retry: false,
    staleTime: 60_000,
  });
  const orgDefaults = useQuery({
    queryKey: ["alerts", "org-defaults", org],
    queryFn: () => listOrgDefaults(orgId!),
    enabled: on,
    retry: false,
    staleTime: 60_000,
  });
  const serverReads = useQuery({
    queryKey: ["alerts", "reads", org, userId],
    queryFn: () => listMyReads(orgId!, userId!),
    enabled: on && Boolean(userId),
    retry: false,
    refetchInterval: 60_000,
  });

  // Local first (instant, and the fallback if the table is unavailable).
  useEffect(() => {
    setRead(storageKey ? loadRead(storageKey) : new Set());
  }, [storageKey]);

  // Once the table answers: merge the local set into it (one upsert), then adopt the union.
  const [merged, setMerged] = useState<string | null>(null);
  useEffect(() => {
    if (!storageKey || !orgId || !userId || !serverReads.data) return;
    const local = loadRead(storageKey);
    const remote = new Set(serverReads.data);
    if (merged !== storageKey) {
      const missing = [...local].filter((k) => !remote.has(k));
      setMerged(storageKey);
      if (missing.length) void upsertMyReads(orgId, userId, missing).catch(() => undefined);
    }
    setRead(new Set([...local, ...remote]));
  }, [serverReads.data, storageKey, orgId, userId, merged]);

  const alerts = useMemo<Alert[]>(() => {
    const now = new Date();
    const list: Alert[] = [];
    if (compliance.data) list.push(...complianceAlerts(compliance.data, isDriver ? "/driver/documents" : "/compliance", thresholds.data?.reminderLeadDays));
    if (server.data) {
      list.push(...maintenanceAlerts(server.data.maintenance), ...billAlerts(server.data.bills));
    }
    if (pending.data) list.push(...pendingTripAlerts(pending.data));
    if (invoices.data) list.push(...invoiceAlerts(invoices.data, now));
    if (adminInbox.data) list.push(...inboxAlerts("admin", adminInbox.data));
    if (driverInbox.data) {
      // Never surface money from inbox text for drivers.
      list.push(...inboxAlerts("driver", driverInbox.data).filter((a) => !/\bR\s?\d/.test(`${a.title} ${a.body}`)));
    }
    if (mySubmissions.data) list.push(...driverTripResultAlerts(mySubmissions.data, now));
    if (incidents.data) {
      const canFollowup = incidentAccess(activeRole, isPlatformOwner, canModule).followup;
      list.push(...incidentAlerts(incidents.data, { now, role: isDriver ? "driver" : "office", canFollowup }));
    }
    const allowed = new Set(typesForRole(activeRole, isPlatformOwner).map((t) => t.id));
    const u = prefs.data ?? [];
    const o = orgDefaults.data ?? [];
    return sortAlerts(
      list.filter((a) => {
        const type = alertTypeOf(a);
        if (!type) return true; // existing inbox rows are always shown
        return allowed.has(type) && resolveChannels(type, u, o).inApp;
      })
    );
  }, [prefs.data, orgDefaults.data, activeRole, isPlatformOwner, compliance.data, server.data, pending.data, invoices.data, adminInbox.data, driverInbox.data, mySubmissions.data, incidents.data, isDriver, canModule, thresholds.data]);

  const readMutation = useMutation({
    mutationFn: async (a: Alert) => {
      if (!a.inbox || a.inbox.readAt) return;
      if (a.inbox.kind === "admin") await markAdminNotificationRead(a.inbox.id);
      else await markNotificationRead(a.inbox.id);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["alerts", "admin-inbox", org] });
      void queryClient.invalidateQueries({ queryKey: ["alerts", "driver-inbox", org] });
    },
  });

  const markRead = useCallback(
    (items: Alert[]) => {
      if (!storageKey) return;
      setRead((prev) => {
        const next = new Set(prev);
        items.forEach((a) => next.add(a.key));
        saveRead(storageKey, next, alerts.map((a) => a.key));
        return next;
      });
      if (orgId && userId) {
        const keys = items.filter((a) => !a.inbox).map((a) => a.key);
        void upsertMyReads(orgId, userId, keys)
          .then(() => queryClient.invalidateQueries({ queryKey: ["alerts", "reads", org, userId] }))
          .catch(() => undefined); // table unavailable: localStorage already has it
      }
      items.forEach((a) => {
        if (a.inbox && !a.inbox.readAt) readMutation.mutate(a);
      });
    },
    [storageKey, alerts, readMutation, orgId, userId, org, queryClient]
  );

  const unreadAlerts = alerts.filter((a) => isUnread(a, read));
  const loading = [compliance, server, pending, invoices, adminInbox, driverInbox, mySubmissions, incidents].some(
    (q) => q.isLoading
  );
  return {
    alerts,
    read,
    unread: unreadAlerts.length,
    isUnread: (a: Alert) => isUnread(a, read),
    markRead,
    markAllRead: () => markRead(unreadAlerts),
    loading,
  };
}
