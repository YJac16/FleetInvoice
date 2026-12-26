"use client";

import { deviceLabelFromUserAgent, urlBase64ToUint8Array, type PushEnv } from "@/lib/push/support";

export type PushDevice = {
  id: string;
  endpoint: string;
  device_label: string | null;
  enabled: boolean;
  created_at: string;
  last_success_at: string | null;
};

export function readPushEnv(): PushEnv {
  const nav = window.navigator as Navigator & { standalone?: boolean };
  const standalone = nav.standalone === true || window.matchMedia?.("(display-mode: standalone)").matches === true;
  const hasNotification = "Notification" in window;
  return {
    userAgent: nav.userAgent,
    platform: nav.platform,
    maxTouchPoints: nav.maxTouchPoints,
    standalone,
    hasServiceWorker: "serviceWorker" in nav,
    hasPushManager: "PushManager" in window,
    hasNotification,
    permission: hasNotification ? Notification.permission : "unsupported",
  };
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration> {
  await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  return navigator.serviceWorker.ready;
}

/** This browser's current push endpoint, or null. Never prompts. */
export async function currentEndpoint(): Promise<string | null> {
  try {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return null;
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = await reg?.pushManager.getSubscription();
    return sub?.endpoint ?? null;
  } catch {
    return null;
  }
}

async function json<T>(res: Response): Promise<T> {
  return (await res.json().catch(() => ({}))) as T;
}

/** Must be called from a click handler: asks for permission, subscribes, registers with the server. */
export async function enablePhoneNotifications(): Promise<{ ok: true; endpoint: string } | { ok: false; reason: "denied" | "not-configured" | "failed" }> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return { ok: false, reason: permission === "denied" ? "denied" : "failed" };

  const keyRes = await fetch("/api/push/public-key", { credentials: "same-origin" });
  const key = await json<{ configured?: boolean; publicKey?: string }>(keyRes);
  if (!keyRes.ok || !key.publicKey) return { ok: false, reason: "not-configured" };

  const reg = await registerServiceWorker();
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key.publicKey) });
  }
  const data = sub.toJSON();
  const res = await fetch("/api/push/subscribe", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint: data.endpoint, keys: data.keys, deviceLabel: deviceLabelFromUserAgent(navigator.userAgent) }),
  });
  const out = await json<{ configured?: boolean; ok?: boolean }>(res);
  if (out.configured === false) return { ok: false, reason: "not-configured" };
  if (!res.ok || !out.ok) return { ok: false, reason: "failed" };
  return { ok: true, endpoint: sub.endpoint };
}

/** Removes this browser's device on the server and unsubscribes locally. Best effort; never throws. */
export async function removeThisDevice(endpoint?: string | null): Promise<void> {
  // Never hold up sign-out for more than 2 s.
  await Promise.race([removeThisDeviceNow(endpoint), new Promise<void>((r) => setTimeout(r, 2000))]);
}

async function removeThisDeviceNow(endpoint?: string | null): Promise<void> {
  try {
    const reg = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration("/") : undefined;
    const sub = await reg?.pushManager.getSubscription();
    const target = endpoint ?? sub?.endpoint ?? null;
    if (target) {
      await fetch("/api/push/unsubscribe", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ endpoint: target }),
        keepalive: true,
      });
    }
    await sub?.unsubscribe();
  } catch {
    /* best effort */
  }
}
