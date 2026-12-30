import "server-only";

import { headers } from "next/headers";

import { createServiceClient } from "@/lib/supabase/admin";
import { hashIp, hashToken, isPlausibleToken } from "@/lib/rental/token";

export type DriverView = {
  balance: number; rent_owed: number; other_owed: number; overdue_total: number; late_1_20: number; late_21_plus: number;
  credit: number; deposit_held: number; deposit_required: number; weekly_rent: number;
};
export type CheckinInfo =
  | { status: "invalid" }
  | { status: "locked"; view?: DriverView }
  | {
      status: "ok"; token_id: string; organisation_id: string; first_name: string; vehicle_name: string; vehicle_registration: string | null;
      week_start: string; expires_at: string; due_at: string; view: DriverView;
    };

export async function callerHash(): Promise<string> {
  const h = await headers();
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || h.get("x-real-ip");
  return hashIp(ip);
}

/** Token lookup through the service-role-only RPC. Anything unusable is the same neutral "invalid". */
export async function lookupCheckin(token: string): Promise<CheckinInfo> {
  const ipHash = await callerHash();
  const svc = createServiceClient();
  if (!svc) return { status: "invalid" };
  // An implausible token still counts as a bad attempt, so scanning is rate limited too.
  const hash = isPlausibleToken(token) ? hashToken(token) : hashToken(`bad:${token.slice(0, 200)}`);
  const { data, error } = await svc.rpc("rental_public_checkin_lookup", { p_token_hash: hash, p_ip_hash: ipHash });
  if (error || !data || typeof data !== "object") return { status: "invalid" };
  const d = data as CheckinInfo;
  return d.status === "ok" || d.status === "locked" ? d : { status: "invalid" };
}
