import "server-only";

import webpush from "web-push";

import { createServiceClient } from "@/lib/supabase/admin";

/** A push_subscriptions row, as needed for sending. */
export type PushSubscriptionRow = {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  failure_count?: number | null;
};

/**
 * Payload shown on the lock screen. Callers must keep it free of prices, amounts and injury
 * details (POPIA s26): only short, generic text and an in-app relative url.
 */
export type PushPayload = { title: string; body: string; url?: string; tag?: string };

export type SendResult = "sent" | "removed" | "failed" | "disabled";

export const MAX_FAILURES = 5;

let configured: boolean | null = null;

function keys() {
  return {
    publicKey: process.env.NEXT_PUBLIC_WEB_PUSH_PUBLIC_KEY?.trim(),
    privateKey: process.env.WEB_PUSH_PRIVATE_KEY?.trim(),
    subject: process.env.WEB_PUSH_SUBJECT?.trim() || "mailto:support@goops.co.za",
  };
}

/** True when VAPID keys are present and accepted by the library. Never logs the keys. */
export function isPushSendConfigured(): boolean {
  if (configured !== null) return configured;
  const { publicKey, privateKey, subject } = keys();
  if (!publicKey || !privateKey) return (configured = false);
  try {
    webpush.setVapidDetails(subject, publicKey, privateKey);
    configured = true;
  } catch {
    configured = false;
  }
  return configured;
}

export function resetPushSendConfigForTests() {
  configured = null;
}

function statusOf(error: unknown): number {
  const s = (error as { statusCode?: unknown } | null)?.statusCode;
  return typeof s === "number" ? s : 0;
}

/** Sends one notification and keeps the subscription row healthy. Never throws. */
export async function sendPush(row: PushSubscriptionRow, payload: PushPayload): Promise<SendResult> {
  if (!isPushSendConfigured()) return "disabled";
  const admin = createServiceClient();
  const body = JSON.stringify({
    title: payload.title,
    body: payload.body,
    url: payload.url ?? "/",
    tag: payload.tag,
  });
  try {
    await webpush.sendNotification(
      { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
      body,
      { TTL: 60 * 60, urgency: "normal" }
    );
    await admin?.from("push_subscriptions").update({ last_success_at: new Date().toISOString(), failure_count: 0 }).eq("id", row.id);
    return "sent";
  } catch (error) {
    const status = statusOf(error);
    try {
      if (status === 404 || status === 410) {
        await admin?.from("push_subscriptions").delete().eq("id", row.id);
        return "removed";
      }
      if (status === 429 || status >= 500 || status === 0) {
        const next = (row.failure_count ?? 0) + 1;
        if (next >= MAX_FAILURES) {
          await admin?.from("push_subscriptions").delete().eq("id", row.id);
          return "removed";
        }
        await admin?.from("push_subscriptions").update({ failure_count: next }).eq("id", row.id);
      }
    } catch {
      /* bookkeeping is best effort */
    }
    return "failed";
  }
}
