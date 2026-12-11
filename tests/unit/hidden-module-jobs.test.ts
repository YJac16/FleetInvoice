/**
 * GO.md 7.4: jobs of hidden modules are off.
 *  - /api/notifications/process does not pick up dispatch / geofence /
 *    attendance notifications: they stay pending and untouched (no update,
 *    no delete, no send). Other rows (invitations, compliance) still send.
 *  - GPS ingest keeps ingesting but asks the RPC (00112) not to create
 *    geofence events/alerts, with a 2-arg fallback before 00112 is applied.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  HIDDEN_NOTIFICATION_TEMPLATE_KEYS,
  hiddenNotificationOrFilter,
  isHiddenModuleNotification,
} from "@/lib/notifications/hidden-jobs";
import { rpcIngestGpsPoints } from "@/lib/gps/ingest";

const root = path.resolve(__dirname, "../..");

describe("hidden-module notification types", () => {
  it("lists every type the hidden modules enqueue (from the migrations)", () => {
    const found = new Set<string>();
    for (const f of [
      "00008_phase6_employee_qr_attendance.sql",
      "00009_phase7_gps_and_dispatch.sql",
      "00015_phase10_hub_ux.sql",
      "00019_phase11_staff_transport_driver_portal.sql",
      "00021_phase11_staff_transport_gps.sql",
    ]) {
      const sql = readFileSync(path.join(root, "supabase/migrations", f), "utf8");
      for (const m of sql.matchAll(/'((?:attendance|geofence|dispatch)\.[a-z_]+)'/g)) found.add(m[1]!);
    }
    expect([...found].sort()).toEqual([...HIDDEN_NOTIFICATION_TEMPLATE_KEYS].sort());
  });

  it.each([...HIDDEN_NOTIFICATION_TEMPLATE_KEYS, "dispatch.anything"])("%s is skipped", (key) => {
    expect(isHiddenModuleNotification(key)).toBe(true);
  });

  it.each([null, "invitation", "compliance_renewals_digest", "compliance_expiry"])("%s is processed", (key) => {
    expect(isHiddenModuleNotification(key)).toBe(false);
  });

  it("the query filter keeps null keys and excludes the hidden prefixes", () => {
    expect(hiddenNotificationOrFilter()).toBe(
      'template_key.is.null,and(template_key.not.like."attendance.*",template_key.not.like."geofence.*",template_key.not.like."dispatch.*")'
    );
  });
});

// ---------------------------------------------------------------------------
// Processor: hidden rows untouched
// ---------------------------------------------------------------------------
const state = vi.hoisted(() => ({
  rows: [] as Array<Record<string, unknown>>,
  updates: [] as Array<{ id: unknown; payload: Record<string, unknown> }>,
  orFilters: [] as string[],
  deletes: 0,
}));

vi.mock("@/lib/supabase/admin", () => {
  const chain: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const k of ["select", "eq", "lte", "order"]) chain[k] = vi.fn(() => chain);
  chain.or = vi.fn((f: string) => {
    state.orFilters.push(f);
    return chain;
  });
  chain.limit = vi.fn(async () => ({ data: state.rows, error: null }));
  chain.delete = vi.fn(() => {
    state.deletes += 1;
    return chain;
  });
  chain.update = vi.fn((payload: Record<string, unknown>) => ({
    eq: vi.fn(async (_c: string, id: unknown) => {
      state.updates.push({ id, payload });
      return { error: null };
    }),
  }));
  return { createServiceClient: () => ({ from: () => chain }) };
});

beforeEach(() => {
  state.rows = [];
  state.updates = [];
  state.orFilters = [];
  state.deletes = 0;
  delete process.env.RESEND_API_KEY;
  process.env.CRON_SECRET = "cron-secret-value";
  process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
});

async function postProcess() {
  const { POST } = await import("@/app/api/notifications/process/route");
  return POST(
    new Request("http://localhost/api/notifications/process", {
      method: "POST",
      headers: { Authorization: "Bearer cron-secret-value" },
    })
  );
}

describe("/api/notifications/process", () => {
  it("filters hidden-module rows out of the pending query", async () => {
    await postProcess();
    expect(state.orFilters).toEqual([hiddenNotificationOrFilter()]);
  });

  it("never touches a hidden-module row even if one is returned; other rows still processed", async () => {
    state.rows = [
      { id: "geo", channel: "email", recipient: "a@example.com", subject: "x", body: "y", attempts: 0, template_key: "geofence.transition" },
      { id: "att", channel: "email", recipient: "b@example.com", subject: "x", body: "y", attempts: 0, template_key: "attendance.boarded" },
      { id: "inv", channel: "email", recipient: "c@example.com", subject: "x", body: "y", attempts: 0, template_key: "invitation" },
    ];
    const res = await postProcess();
    const json = (await res.json()) as { processed: number; results: Array<{ id: string }> };
    expect(json.results.map((r) => r.id)).toEqual(["inv"]);
    expect(state.updates.map((u) => u.id)).not.toContain("geo");
    expect(state.updates.map((u) => u.id)).not.toContain("att");
    expect(state.updates.some((u) => u.id === "inv")).toBe(true);
    expect(state.deletes).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// GPS ingest switch
// ---------------------------------------------------------------------------
describe("GPS ingest: no geofence events while hidden", () => {
  const points = [{ lat: -33.9, lng: 18.4 }];

  it("passes p_detect_geofences = false", async () => {
    const rpc = vi.fn(async () => ({ data: 1, error: null }));
    await expect(rpcIngestGpsPoints({ rpc } as never, "org", points)).resolves.toEqual({ data: 1, error: null });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith("ingest_gps_points", {
      p_organisation_id: "org",
      p_points: points,
      p_detect_geofences: false,
    });
  });

  it("falls back to the 2-arg call before 00112 is applied (ingest still runs)", async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "Could not find the function" } })
      .mockResolvedValueOnce({ data: 1, error: null });
    await expect(rpcIngestGpsPoints({ rpc } as never, "org", points)).resolves.toEqual({ data: 1, error: null });
    expect(rpc).toHaveBeenLastCalledWith("ingest_gps_points", { p_organisation_id: "org", p_points: points });
  });

  it("other errors are returned, not retried", async () => {
    const rpc = vi.fn(async () => ({ data: null, error: { code: "P0001", message: "Not authorised to publish GPS" } }));
    const r = await rpcIngestGpsPoints({ rpc } as never, "org", points);
    expect(r.error).toMatchObject({ code: "P0001" });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("route and driver service both use the switch", () => {
    for (const f of ["app/api/gps/ingest/route.ts", "services/gps.service.ts"]) {
      const src = readFileSync(path.join(root, f), "utf8");
      expect(src, f).toContain("rpcIngestGpsPoints(");
      expect(src, f).not.toMatch(/rpc\("ingest_gps_points"/);
    }
  });

  it("00112 wraps only the geofence loop and keeps the 00021 body otherwise", () => {
    const m21 = readFileSync(path.join(root, "supabase/migrations/00021_phase11_staff_transport_gps.sql"), "utf8");
    const m112 = readFileSync(path.join(root, "supabase/migrations/00112_gps_ingest_geofence_switch.sql"), "utf8");
    const fn = (s: string, head: string) => s.slice(s.indexOf(head), s.indexOf("$$;", s.indexOf(head)) + 3);
    const old = fn(m21, "create or replace function public.ingest_gps_points(");
    const neu = fn(m112, "create function public.ingest_gps_points(");
    const norm = (s: string) =>
      s
        .replace(/create (or replace )?function/, "create function")
        .replace(",\n  p_detect_geofences boolean default true", "")
        .replace(/    -- 00112:[^\n]*\n    -- [^\n]*\n    if p_detect_geofences then\n/, "")
        .replace(/\n    end if;\n\n    prev_lat := lat;/, "\n\n    prev_lat := lat;")
        .split("\n")
        .map((l) => l.replace(/^  (?=      )/, ""))
        .join("\n")
        .replace(/\s+/g, " ");
    expect(norm(neu)).toBe(norm(old).replace(/\s+/g, " "));
    expect(m112).toMatch(/drop function if exists public\.ingest_gps_points\(uuid, jsonb\);/);
    expect(m112).toMatch(/grant execute on function public\.ingest_gps_points\(uuid, jsonb, boolean\) to authenticated;/);
    expect(m112).not.toMatch(/to anon/);
  });
});
