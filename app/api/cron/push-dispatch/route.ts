import { NextResponse } from "next/server";

import { sastParts } from "@/features/notifications/lib/alert-types";
import { isAuthorizedCronBearer, unauthorizedCronResponse } from "@/lib/auth/cron-bearer";
import { isMissingColumnError } from "@/lib/postgrest-errors";
import { isPushUnavailableError } from "@/lib/push/db-errors";
import { loadPushOrgData } from "@/lib/push/org-data";
import { BASELINE_KEY, DELIVERY_RETENTION_DAYS, buildPushAlerts, factsForAlert, planPush, type DeliveryState } from "@/lib/push/plan";
import { isPushSendConfigured, sendPush, type PushPayload, type PushSubscriptionRow } from "@/lib/push/send";
import { createServiceClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Phone push dispatcher. Same alerts as the bell, filtered by role, the user's Phone switches, quiet hours
 * and frequency, deduped through push_deliveries. Service role. Auth: Authorization: Bearer <CRON_SECRET>.
 * No vercel.json entry (the schedule is decided separately). The response holds counts only: endpoints,
 * keys and payloads are never returned or logged. Returns { configured: false } and sends nothing when
 * migration 00121 is not applied or the VAPID keys are missing.
 */
export async function GET(request: Request) {
  return run(request);
}
export async function POST(request: Request) {
  return run(request);
}

type Device = PushSubscriptionRow & { user_id: string };

async function run(request: Request) {
  if (!isAuthorizedCronBearer(request)) return unauthorizedCronResponse();
  const admin = createServiceClient();
  if (!admin) return NextResponse.json({ error: "Service role not configured" }, { status: 503 });
  if (!isPushSendConfigured()) return NextResponse.json({ configured: false, reason: "keys_missing", sent: 0 });

  const now = new Date();
  const summary = {
    configured: true,
    organisations: 0,
    users_checked: 0,
    baselined: 0,
    instant_sent: 0,
    summaries_sent: 0,
    held: 0,
    released: 0,
    skipped: 0,
    devices_removed: 0,
    send_failures: 0,
    pruned: 0,
    errors: 0,
  };

  const { data: orgs, error: orgErr } = await admin.from("organisations").select("id").is("deleted_at", null).eq("status", "active");
  if (orgErr) return NextResponse.json({ error: "Could not load organisations" }, { status: 500 });

  for (const o of (orgs ?? []) as { id: string }[]) {
    try {
      const subs = await admin
        .from("push_subscriptions")
        .select("id, user_id, endpoint, p256dh, auth, failure_count")
        .eq("organisation_id", o.id)
        .eq("enabled", true);
      if (subs.error) {
        if (isPushUnavailableError(subs.error)) return NextResponse.json({ configured: false, reason: "migration_00121_missing", sent: 0 });
        summary.errors += 1;
        continue;
      }
      const devicesBy = new Map<string, Device[]>();
      for (const d of (subs.data ?? []) as Device[]) devicesBy.set(d.user_id, [...(devicesBy.get(d.user_id) ?? []), d]);
      if (devicesBy.size === 0) continue;
      summary.organisations += 1;

      let org;
      try {
        org = await loadPushOrgData(admin, o.id, now);
      } catch (e) {
        if (isPushUnavailableError(e) || isMissingColumnError(e)) return NextResponse.json({ configured: false, reason: "migration_00121_missing", sent: 0 });
        throw e;
      }
      const deliveriesBy = new Map<string, Map<string, DeliveryState>>();
      for (let from = 0; ; from += 1000) {
        const page = await admin
          .from("push_deliveries")
          .select("user_id, alert_key, status")
          .eq("organisation_id", o.id)
          .in("user_id", [...devicesBy.keys()])
          .order("created_at", { ascending: true })
          .range(from, from + 999);
        if (page.error) {
          if (isPushUnavailableError(page.error)) return NextResponse.json({ configured: false, reason: "migration_00121_missing", sent: 0 });
          throw page.error;
        }
        for (const r of (page.data ?? []) as { user_id: string; alert_key: string; status: string }[]) {
          const m = deliveriesBy.get(r.user_id) ?? new Map<string, DeliveryState>();
          m.set(r.alert_key, { status: r.status });
          deliveriesBy.set(r.user_id, m);
        }
        if ((page.data ?? []).length < 1000) break;
      }

      const record = async (userId: string, rows: { key: string; status: "sent" | "skipped" | "held"; payload?: PushPayload }[]) => {
        if (rows.length === 0) return;
        for (let i = 0; i < rows.length; i += 500) {
          const { error } = await admin.from("push_deliveries").upsert(
            rows.slice(i, i + 500).map((r) => ({
              organisation_id: o.id,
              user_id: userId,
              alert_key: r.key,
              status: r.status,
              payload: r.payload ?? null,
            })),
            { onConflict: "organisation_id,user_id,alert_key" }
          );
          if (error) {
            summary.errors += 1;
            return;
          }
        }
      };

      for (const m of org.members) {
        const devices = devicesBy.get(m.user_id);
        if (!devices?.length) continue;
        summary.users_checked += 1;
        const driverId = org.driverByProfile.get(m.user_id) ?? null;
        const vehicleIds = driverId ? (org.vehiclesByDriver.get(driverId) ?? []) : [];
        const user = { userId: m.user_id, role: m.role, isPlatformOwner: m.isPlatformOwner, prefs: org.prefsBy.get(m.user_id) ?? [], settings: org.settingsBy.get(m.user_id) ?? null };
        const alerts = buildPushAlerts(user, org.data, { driverId, vehicleIds }, now);
        const plan = planPush({
          user,
          orgDefaults: org.orgDefaults,
          alerts,
          facts: (a) => factsForAlert(a, org.lookups),
          deliveries: deliveriesBy.get(m.user_id) ?? new Map(),
          now,
        });

        if (plan.baseline) {
          await record(m.user_id, [{ key: BASELINE_KEY, status: "skipped" }, ...plan.baseline.map((key) => ({ key, status: "skipped" as const }))]);
          summary.baselined += 1;
          continue;
        }
        if (plan.skip.length) {
          await record(m.user_id, plan.skip.map((key) => ({ key, status: "skipped" as const })));
          summary.skipped += plan.skip.length;
        }
        if (plan.hold.length) {
          await record(m.user_id, plan.hold.map((h) => ({ key: h.key, status: "held" as const, payload: h.payload })));
          summary.held += plan.hold.length;
        }
        for (const s of plan.sends) {
          let delivered = false;
          for (const d of devices) {
            const result = await sendPush(d, s.payload);
            if (result === "sent") delivered = true;
            else if (result === "removed") summary.devices_removed += 1;
            else summary.send_failures += 1;
          }
          // Not recorded when nothing was delivered, so the next run tries again (a dead device is removed after 5 failures).
          if (!delivered) continue;
          const wasHeld = new Set(Array.from(deliveriesBy.get(m.user_id) ?? new Map<string, DeliveryState>()).filter(([, v]) => v.status === "held").map(([k]) => k));
          await record(m.user_id, s.keys.map((key) => ({ key, status: "sent" as const })));
          if (s.kind === "summary") summary.summaries_sent += 1;
          else summary.instant_sent += 1;
          summary.released += s.keys.filter((k) => wasHeld.has(k)).length;
        }
      }
    } catch {
      summary.errors += 1;
    }
  }

  const cutoff = new Date(now.getTime() - DELIVERY_RETENTION_DAYS * 86_400_000).toISOString();
  const pruned = await admin.from("push_deliveries").delete({ count: "exact" }).lt("created_at", cutoff).neq("alert_key", BASELINE_KEY);
  if (pruned.error) summary.errors += 1;
  else summary.pruned = pruned.count ?? 0;

  console.log(`[push-dispatch] orgs=${summary.organisations} users=${summary.users_checked} sent=${summary.instant_sent + summary.summaries_sent} errors=${summary.errors} sast=${sastParts(now).date}`);
  return NextResponse.json(summary);
}
