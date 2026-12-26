/** Request validation for the push routes. Pure: no I/O, easy to unit test. */

export const MAX_ENDPOINT_LENGTH = 2048;
export const MAX_LABEL_LENGTH = 80;
const B64URL = /^[A-Za-z0-9_-]+={0,2}$/;

export type SubscribeInput = {
  endpoint: string;
  p256dh: string;
  auth: string;
  deviceLabel: string | null;
};

export type Validated<T> = { ok: true; value: T } | { ok: false; error: string };

export function isValidEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.length === 0 || endpoint.length > MAX_ENDPOINT_LENGTH) return false;
  try {
    const url = new URL(endpoint);
    return url.protocol === "https:" && url.hostname.length > 0 && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function cleanLabel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return trimmed ? trimmed.slice(0, MAX_LABEL_LENGTH) : null;
}

/** Accepts `{ endpoint, keys: { p256dh, auth }, deviceLabel? }` (PushSubscription.toJSON() shape). */
export function validateSubscribeBody(body: unknown): Validated<SubscribeInput> {
  if (!body || typeof body !== "object") return { ok: false, error: "Invalid body" };
  const b = body as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } | null; deviceLabel?: unknown };
  if (!isValidEndpoint(b.endpoint)) return { ok: false, error: "Invalid endpoint" };
  const p256dh = b.keys?.p256dh;
  const auth = b.keys?.auth;
  if (typeof p256dh !== "string" || p256dh.length < 20 || p256dh.length > 200 || !B64URL.test(p256dh)) {
    return { ok: false, error: "Invalid keys" };
  }
  if (typeof auth !== "string" || auth.length < 8 || auth.length > 64 || !B64URL.test(auth)) {
    return { ok: false, error: "Invalid keys" };
  }
  return { ok: true, value: { endpoint: b.endpoint, p256dh, auth, deviceLabel: cleanLabel(b.deviceLabel) } };
}
