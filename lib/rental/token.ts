import { createHash, randomBytes } from "node:crypto";

/** 32 random bytes as 43-char base64url. Only the sha256 hex of it is ever stored. */
export function newCheckinToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Cheap shape check before any database call. */
export function isPlausibleToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(token);
}

/** Caller fingerprint for the bad-token rate limit; the raw address is never stored. */
export function hashIp(ip: string | null | undefined): string {
  return createHash("sha256").update(`rental-checkin|${ip ?? "unknown"}`).digest("hex").slice(0, 32);
}
