import { NextResponse } from "next/server";

import { isAuthorizedCronBearer, unauthorizedCronResponse } from "@/lib/auth/cron-bearer";
import { createServiceClient } from "@/lib/supabase/admin";
import { sastParts, type OrgDefaultRow, type PrefRow, type UserSettings } from "@/features/notifications/lib/alert-types";
import {
  DIGEST_LOG_ERROR,
  DIGEST_TEMPLATE_KEY,
  planDigest,
  type DigestUser,
} from "@/features/notifications/lib/digest";
import { listDue } from "@/features/maintenance/lib/insights-queries";
import { getOrgThresholds } from "@/features/maintenance/lib/org-thresholds";
import { serviceStatus } from "@/features/maintenance/lib/service-status";
import type { BillAlertRow, IncidentAlertRow, InvoiceAlertInput, MaintenanceAlertRow, TripAlertInput } from "@/features/notifications/lib/alerts";
import type { ComplianceRenewalRow, ComplianceSubjectKind } from "@/services/compliance.service";

/**
 * Notification digest, LOG ONLY. Decides per user whether a digest is due now
 * (SAST), builds it from the same derived alerts as the bell, and writes it to
 * notification_outbox with status 'skipped' (the processor only drains
 * 'pending'). It never calls Resend or any provider and never drains the
 * outbox. NOTIFICATION_EMAIL_SEND is read only to say it is ignored.
 * Auth: Authorization: Bearer <CRON_SECRET>. Manual: no vercel.json entry.
 */
export async function GET(request: Request) {
  return run(request);
}
export async function POST(request: Request) {
  return run(request);
}

const DAY = 86_400_000;
const WITHIN = 60;

async function run(request: Request) {
  if (!isAuthorizedCronBearer(request)) return unauthorizedCronResponse();
  const admin = createServiceClient();
  if (!admin) return NextResponse.json({ error: "Service role not configured" }, { status: 503 });

  const now = new Date();
  const today = sastParts(now).date;
  const daysTo = (iso: string) => Math.round((Date.parse(iso + "T00:00:00Z") - Date.parse(today + "T00:00:00Z")) / DAY);
  const summary = {
    mode: "log_only",
    email_send_flag_ignored: process.env.NOTIFICATION_EMAIL_SEND ? true : false,
    organisations: 0,
    users_checked: 0,
    digests_logged: 0,
    already_logged: 0,
    not_due: 0,
    nothing_to_send: 0,
    errors: [] as string[],
  };

  const { data: orgs, error: orgErr } = await admin
    .from("organisations")
    .select("id")
    .is("deleted_at", null)
    .eq("status", "active");
  if (orgErr) return NextResponse.json({ error: orgErr.message }, { status: 500 });

  for (const o of (orgs ?? []) as { id: string }[]) {
    summary.organisations += 1;
    try {
      const since7 = new Date(now.getTime() - 7 * DAY).toISOString();
      const since60 = new Date(now.getTime() - 60 * DAY).toISOString();
      const [bills, invoices, incidents, mods] = await Promise.all([
        admin.from("workshop_bills").select("id, bill_date, invoice_ref, supplier:suppliers(name)").eq("organisation_id", o.id).eq("status", "draft").is("deleted_at", null).limit(20),
        admin.from("invoices").select("id, issued_at, paid_at, period_start, period_end, companies:company_id(name)").eq("organisation_id", o.id).is("deleted_at", null).neq("status", "void").or(`issued_at.gte.${since7},paid_at.gte.${since7}`).limit(50),
        admin.from("incidents").select("id, driver_id, reference_code, status, police_reported, police_legal_deadline_at, police_nudge_deadline_at, created_at, updated_at, vehicles:vehicle_id (registration_number)").eq("organisation_id", o.id).is("deleted_at", null).gte("created_at", since60).limit(100),
        admin.rpc("org_entitled_modules", { p_organisation_id: o.id }),
      ]);
      const followupModule = ((mods.data ?? []) as unknown[]).some((m) => (typeof m === "string" ? m : (m as { module_key?: string }).module_key) === "maintenance");
      const maintenance: MaintenanceAlertRow[] = [];
      if (followupModule) {
        const today0 = sastParts(now).date;
        const dueSoon = (await getOrgThresholds(admin, o.id)).dueSoonDays;
        for (const r of await listDue(o.id, { today: today0, includeCost: false, client: admin })) {
          const st = serviceStatus(r, today0, dueSoon);
          if (st === "overdue" || st === "due_soon") maintenance.push({ key: r.key, vehicle: r.vehicle_label, part: r.category_name, status: st, dueKm: r.dueKm, dueDate: r.dueDate });
        }
      }
      const billRows: BillAlertRow[] = ((bills.data ?? []) as unknown as { id: string; bill_date: string; invoice_ref: string; supplier: { name: string } | { name: string }[] | null }[]).map((b) => {
        const s = Array.isArray(b.supplier) ? b.supplier[0] : b.supplier;
        return { id: b.id, billDate: b.bill_date, invoiceRef: b.invoice_ref, supplier: s?.name ?? "Supplier" };
      });
      const invoiceRows = ((invoices.data ?? []) as unknown as (InvoiceAlertInput & { companies?: { name: string } | { name: string }[] | null })[]).map((r) => ({ ...r, companies: Array.isArray(r.companies) ? (r.companies[0] ?? null) : (r.companies ?? null) }));
      const incidentRows = ((incidents.data ?? []) as unknown as (Omit<IncidentAlertRow, "registration"> & { driver_id: string | null; vehicles: { registration_number: string | null } | null })[]).map(({ vehicles, ...r }) => ({ ...r, registration: vehicles?.registration_number ?? null }));

      const [subs, dInbox, aInbox] = await Promise.all([
        admin
          .from("trips")
          .select("id, planned_start, rejected_reason, approved_at, companies:company_id(name), trip_assignments(driver_id, released_at)")
          .eq("organisation_id", o.id)
          .eq("submitted_by_driver", true)
          .is("deleted_at", null)
          .gte("planned_start", since60)
          .limit(200),
        admin.from("driver_inbox_notifications").select("id, driver_id, notification_type, title, body, created_at").eq("organisation_id", o.id).gte("created_at", since60).limit(300),
        admin.from("admin_inbox_notifications").select("id, recipient_user_id, notification_type, title, body, link_path, created_at").eq("organisation_id", o.id).gte("created_at", since60).limit(300),
      ]);
      const submissions = ((subs.data ?? []) as unknown as (Omit<TripAlertInput, "trip_assignments"> & { trip_assignments?: { driver_id: string; released_at: string | null }[] | null })[]).map(({ trip_assignments, ...t }) => ({
        ...t,
        driver_ids: (trip_assignments ?? []).filter((a) => !a.released_at).map((a) => a.driver_id),
      }));
      const driverInbox = ((dInbox.data ?? []) as { id: string; driver_id: string; notification_type: string; title: string; body: string; created_at: string }[]).map((r) => ({ ...r, owner_id: r.driver_id }));
      const adminInbox = ((aInbox.data ?? []) as { id: string; recipient_user_id: string; notification_type: string; title: string; body: string; link_path: string | null; created_at: string }[]).map((r) => ({ ...r, owner_id: r.recipient_user_id }));

      const [members, defaults, prefs, settings, drivers, vehicles, vdocs, assigns, trips] = await Promise.all([
        admin.from("organisation_members").select("user_id, role, profiles:user_id(email, is_platform_owner)").eq("organisation_id", o.id).eq("status", "active").is("deleted_at", null),
        admin.from("notification_org_defaults").select("alert_type, in_app, email, email_frequency").eq("organisation_id", o.id),
        admin.from("notification_user_prefs").select("user_id, alert_type, in_app, email").eq("organisation_id", o.id),
        admin.from("notification_user_settings").select("user_id, email_frequency, digest_time, digest_weekday, quiet_start, quiet_end").eq("organisation_id", o.id),
        admin.from("drivers").select("id, full_name, profile_id, license_expires_on, pdp_expires_on").eq("organisation_id", o.id).is("deleted_at", null),
        admin.from("vehicles").select("id, name, registration_number, operating_permit_expires_on, license_disc_expires_on").eq("organisation_id", o.id).is("deleted_at", null),
        admin.from("vehicle_documents").select("id, vehicle_id, name, expires_at").eq("organisation_id", o.id).is("deleted_at", null).not("expires_at", "is", null),
        admin.from("driver_vehicle_assignments").select("driver_id, vehicle_id").eq("organisation_id", o.id).is("ends_on", null).is("deleted_at", null),
        admin
          .from("trips")
          .select("id, planned_start, rejected_reason, approved_at, companies:company_id(name), trip_assignments(released_at, drivers:driver_id(full_name))")
          .eq("organisation_id", o.id)
          .eq("submitted_by_driver", true)
          .eq("status", "planned")
          .is("approved_at", null)
          .is("deleted_at", null)
          .limit(100),
      ]);

      const compliance: ComplianceRenewalRow[] = [];
      const push = (kind: ComplianceSubjectKind, id: string, name: string, on: string | null, extra: Partial<ComplianceRenewalRow>) => {
        if (!on) return;
        const d = daysTo(on);
        if (d > WITHIN) return;
        compliance.push({
          subject_kind: kind, subject_id: id, organisation_id: o.id, driver_id: null, vehicle_id: null,
          subject_name: name, registration_number: null, document_label: null,
          expires_on: on, days_remaining: d, status: d < 0 ? "expired" : "expiring", ...extra,
        });
      };
      for (const d of (drivers.data ?? []) as { id: string; full_name: string; license_expires_on: string | null; pdp_expires_on: string | null }[]) {
        push("driver_license", d.id, d.full_name, d.license_expires_on, { driver_id: d.id });
        push("driver_pdp", d.id, d.full_name, d.pdp_expires_on, { driver_id: d.id });
      }
      type V = { id: string; name: string; registration_number: string | null; operating_permit_expires_on: string | null; license_disc_expires_on: string | null };
      const vById = new Map(((vehicles.data ?? []) as V[]).map((v) => [v.id, v]));
      for (const v of vById.values()) {
        push("vehicle_permit", v.id, v.name, v.operating_permit_expires_on, { vehicle_id: v.id, registration_number: v.registration_number });
        push("vehicle_disc", v.id, v.name, v.license_disc_expires_on, { vehicle_id: v.id, registration_number: v.registration_number });
      }
      for (const d of (vdocs.data ?? []) as { id: string; vehicle_id: string; name: string; expires_at: string | null }[]) {
        const v = vById.get(d.vehicle_id);
        if (v) push("vehicle_document", d.id, v.name, d.expires_at, { vehicle_id: v.id, registration_number: v.registration_number, document_label: d.name });
      }

      const orgDefaults = (defaults.data ?? []) as OrgDefaultRow[];
      const prefsBy = groupBy((prefs.data ?? []) as (PrefRow & { user_id: string })[]);
      const settingsBy = new Map(((settings.data ?? []) as (Partial<UserSettings> & { user_id: string })[]).map((s) => [s.user_id, s]));
      const driverByProfile = new Map(((drivers.data ?? []) as { id: string; profile_id: string | null }[]).filter((d) => d.profile_id).map((d) => [d.profile_id!, d.id]));
      const pendingTrips = (trips.data ?? []) as unknown as TripAlertInput[];

      for (const m of (members.data ?? []) as unknown as { user_id: string; role: string; profiles: { email: string | null; is_platform_owner: boolean } | { email: string | null; is_platform_owner: boolean }[] | null }[]) {
        const p = Array.isArray(m.profiles) ? m.profiles[0] : m.profiles;
        if (!p?.email) continue;
        summary.users_checked += 1;
        const driverId = driverByProfile.get(m.user_id) ?? null;
        const vehicleIds = ((assigns.data ?? []) as { driver_id: string; vehicle_id: string }[]).filter((a) => a.driver_id === driverId).map((a) => a.vehicle_id);
        const user: DigestUser = {
          userId: m.user_id, email: p.email, role: m.role, isPlatformOwner: p.is_platform_owner,
          prefs: prefsBy.get(m.user_id) ?? [], settings: settingsBy.get(m.user_id) ?? null,
        };
        const plan = planDigest(user, orgDefaults, { compliance, pendingTrips, maintenance, bills: billRows, invoices: invoiceRows, incidents: incidentRows, followupModule, submissions, driverInbox, adminInbox }, { driverId, vehicleIds }, now);
        if (!plan.due) { summary.not_due += 1; continue; }
        if (plan.skipped) { summary.nothing_to_send += 1; continue; }

        const digestKey = `${m.user_id}:${plan.key}`;
        const { data: existing } = await admin
          .from("notification_outbox")
          .select("id")
          .eq("organisation_id", o.id)
          .eq("template_key", DIGEST_TEMPLATE_KEY)
          .eq("recipient", p.email)
          .contains("payload", { digest_key: digestKey })
          .limit(1);
        if (existing && existing.length) { summary.already_logged += 1; continue; }

        // LOG ONLY: 'skipped' is never drained by the processor; no provider is called.
        const { error } = await admin.from("notification_outbox").insert({
          organisation_id: o.id,
          channel: "email",
          status: "skipped",
          recipient: p.email,
          subject: plan.subject,
          body: plan.body,
          template_key: DIGEST_TEMPLATE_KEY,
          payload: { digest_key: digestKey, user_id: m.user_id, item_count: plan.alerts.length, alert_keys: plan.alerts.map((a) => a.key) },
          last_error: DIGEST_LOG_ERROR,
        });
        if (error) summary.errors.push(`outbox: ${error.message}`);
        else {
          summary.digests_logged += 1;
          console.log(`[notification-digest] logged (not sent) org=${o.id} user=${m.user_id} items=${plan.alerts.length}`);
        }
      }
    } catch (e) {
      summary.errors.push(e instanceof Error ? e.message : "unknown error");
    }
  }
  return NextResponse.json(summary);
}

function groupBy<T extends { user_id: string }>(rows: T[]) {
  const m = new Map<string, T[]>();
  for (const r of rows) m.set(r.user_id, [...(m.get(r.user_id) ?? []), r]);
  return m;
}
