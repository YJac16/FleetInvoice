import {
  ALERT_GROUPS,
  FINANCE_GROUP,
  MONEY_RE,
  alertTypeOf,
  roleKey,
  typesForRole,
  type AlertTypeDef,
} from "@/features/notifications/lib/alert-types";
import type { Alert } from "@/features/notifications/lib/alerts";

/**
 * Lock-screen payloads. Privacy by construction (POPIA s26): the title is the catalogue label of the
 * alert type and the body is built ONLY from validated facts (a registration, a date, a count). Inbox
 * text, rejection reasons, incident descriptions and amounts are never read here.
 */
export type PushPayload = { title: string; body: string; url: string; tag: string };
export type PushFacts = { registration?: string | null; date?: string | null; count?: number | null };

/** Words that must never reach a lock screen. Checked on title and body as a second guard. */
export const INJURY_RE = /injur|fatal|death|dead\b|died|kill|hospital|ambulance|bleed|casualt|trauma|wound|paramedic|critical condition/i;

const REG_RE = /^[A-Za-z0-9][A-Za-z0-9 -]{1,14}$/;

export type PushRole = "organisation_admin" | "manager" | "dispatcher" | "supervisor" | "driver";

/** Effective role: platform owners are treated as admin. Null when the role gets no alerts. */
export function pushRole(role: string | null | undefined, isPlatformOwner = false): PushRole | null {
  return isPlatformOwner ? "organisation_admin" : roleKey(role);
}

/** The catalogue definition of this alert's type if this role may receive it by phone, else null. */
export function allowedType(alert: Pick<Alert, "key" | "severity">, role: PushRole): AlertTypeDef | null {
  const id = alertTypeOf(alert);
  if (!id) return null;
  const def = typesForRole(role).find((t) => t.id === id);
  if (!def) return null;
  // Drivers never get finance, maintenance or invoice alerts, whatever the catalogue or prefs say.
  if (role === "driver" && (def.group === FINANCE_GROUP || def.group === "maintenance" || def.id.startsWith("invoice"))) return null;
  return def;
}

/** DD/MM/YYYY from an ISO date or timestamp (date part only). Null if it is not a date. */
export function ddmmyyyy(iso: string | null | undefined): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : null;
}

/** A same-origin relative path this role can open. Drivers: only under /driver. Others: never /driver. */
export function safePushUrl(role: PushRole, href: string | null | undefined): string {
  const fallback = role === "driver" ? "/driver" : "/";
  if (typeof href !== "string" || !href.startsWith("/") || href.startsWith("//") || href.includes("\\") || /[\u0000-\u001f]/.test(href)) {
    return fallback;
  }
  const underDriver = href === "/driver" || href.startsWith("/driver/") || href.startsWith("/driver?");
  if (role === "driver") return underDriver ? href : fallback;
  return underDriver ? fallback : href;
}

function bodyFrom(facts: PushFacts | undefined): string {
  const parts: string[] = [];
  const reg = facts?.registration?.trim();
  if (reg && REG_RE.test(reg)) parts.push(reg.toUpperCase());
  const date = ddmmyyyy(facts?.date);
  if (date) parts.push(date);
  if (typeof facts?.count === "number" && Number.isFinite(facts.count) && facts.count > 0) parts.push(String(Math.floor(facts.count)));
  return parts.join(" · ");
}

const unsafe = (title: string, body: string) => MONEY_RE.test(`${title} ${body}`) || INJURY_RE.test(`${title} ${body}`);

/** One alert -> one payload, or null when the type is not allowed for the role or the text is unsafe. */
export function buildPushPayload(
  alert: Alert,
  role: PushRole,
  facts?: PushFacts
): { type: string; payload: PushPayload } | null {
  const def = allowedType(alert, role);
  if (!def) return null;
  const title = def.label;
  const body = bodyFrom(facts);
  if (unsafe(title, body)) return null;
  return { type: def.id, payload: { title, body, url: safePushUrl(role, alert.href), tag: alert.key.slice(0, 100) } };
}

/** One summary for several alerts: counts by group, no amounts. */
export function buildSummaryPayload(types: readonly string[], role: PushRole): PushPayload | null {
  if (types.length === 0) return null;
  const byType = new Map(typesForRole(role).map((t) => [t.id, t.group]));
  const counts = new Map<string, number>();
  for (const t of types) {
    const g = byType.get(t);
    if (g) counts.set(g, (counts.get(g) ?? 0) + 1);
  }
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  if (total === 0) return null;
  const body = ALERT_GROUPS.filter((g) => counts.has(g.id))
    .map((g) => `${g.label}: ${counts.get(g.id)}`)
    .join(" · ");
  const title = `GoOps: ${total} new alert${total === 1 ? "" : "s"}`;
  if (unsafe(title, body)) return null;
  return { title, body, url: role === "driver" ? "/driver" : "/", tag: "goops-summary" };
}
