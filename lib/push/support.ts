/** Pure helpers for phone-push support detection (browser facts are passed in, so they unit test). */

export type PushEnv = {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
  /** navigator.standalone (iOS) or display-mode: standalone match. */
  standalone: boolean;
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  hasNotification: boolean;
  permission: "default" | "granted" | "denied" | "unsupported";
};

export type PushSupport = "unsupported" | "needs-home-screen" | "denied" | "ready";

/** iPhone, iPad, iPod, and iPadOS (reports as a touch Mac). */
export function isIosLike(userAgent: string, platform = "", maxTouchPoints = 0): boolean {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return true;
  return platform === "MacIntel" && maxTouchPoints > 1;
}

export function pushSupport(env: PushEnv): PushSupport {
  const ios = isIosLike(env.userAgent, env.platform, env.maxTouchPoints);
  // iOS only exposes Web Push to Home Screen apps (16.4+), so the hint comes before the feature checks.
  if (ios && !env.standalone) return "needs-home-screen";
  if (!env.hasServiceWorker || !env.hasPushManager || !env.hasNotification) return "unsupported";
  if (env.permission === "denied") return "denied";
  if (env.permission === "unsupported") return "unsupported";
  return "ready";
}

export const IOS_HOME_SCREEN_HINT =
  "On iPhone, add GoOps to your Home Screen first: Share > Add to Home Screen, then open GoOps from the icon.";
export const PUSH_DENIED_HINT = "Notifications are blocked for GoOps. Allow them in your phone settings.";
export const PUSH_UNSUPPORTED_HINT = "This browser can't receive phone notifications.";

export function deviceLabelFromUserAgent(userAgent: string): string {
  if (/iPhone/i.test(userAgent)) return "iPhone";
  if (/iPad/i.test(userAgent)) return "iPad";
  if (/Android/i.test(userAgent)) return /Mobile/i.test(userAgent) ? "Android phone" : "Android tablet";
  if (/Windows/i.test(userAgent)) return "Windows browser";
  if (/Macintosh/i.test(userAgent)) return "Mac browser";
  if (/Linux/i.test(userAgent)) return "Linux browser";
  return "This device";
}

export function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** DD/MM/YYYY (UTC-independent: uses the viewer's local date). */
export function formatDeviceDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}
