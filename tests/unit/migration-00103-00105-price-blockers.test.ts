import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { AUTHENTICATED_CLIENT_RPCS } from "../../scripts/db/00060-client-rpc-allowlist.mjs";

const root = path.resolve(__dirname, "../..");
const read = (p: string) => readFileSync(path.join(root, p), "utf8");
const strip = (t: string) => t.replace(/--[^\n]*/g, "");
const ws = (t: string) => t.replace(/\s+/g, " ").trim();

const m103 = strip(read("supabase/migrations/00103_fuel_amounts_finance_only.sql"));
const m104 = strip(read("supabase/migrations/00104_price_columns_not_client_writable.sql"));
const m105 = strip(read("supabase/migrations/00105_invoice_sync_service_role_only.sql"));
const rb103 = strip(read("supabase/rollback-00103.sql"));
const rb104 = strip(read("supabase/rollback-00104.sql"));
const rb105 = strip(read("supabase/rollback-00105.sql"));
const m070 = strip(read("supabase/migrations/00070_route_price_templates.sql"));
const m086 = strip(read("supabase/migrations/00086_fuel_cost_finance_only.sql"));

function fn(text: string, name: string): string {
  const s = text.indexOf(`create or replace function public.${name}(`);
  expect(s).toBeGreaterThan(-1);
  return text.slice(s, text.indexOf("$$;", text.indexOf("$$", s) + 2) + 3);
}

describe("00103-00105 file hygiene", () => {
  it.each([
    ["00103", m103],
    ["00104", m104],
    ["00105", m105],
    ["rollback-00103", rb103],
    ["rollback-00104", rb104],
    ["rollback-00105", rb105],
  ])("%s is wrapped in begin/commit", (_name, text) => {
    expect(text).toMatch(/^\s*begin;/);
    expect(text).toMatch(/commit;\s*$/);
    expect(text.match(/\bbegin;/g)).toHaveLength(1);
  });

  // Rule changed by the GoOps v2 release (GO.md section 2): the demo numbers
  // that ship are reviewed and listed; anything else in 00088-00102 is refused.
  // 00093-00095 (fuel rate table) were deferred by the fuel simplification.
  it("uses only the release-approved demo numbers in 00088-00102", () => {
    // 00098 = maintenance service intervals, restored with Maintenance in Pass B.
    const allowed = new Set(["00088", "00097", "00098", "00099", "00101"]);
    const files = readdirSync(path.join(root, "supabase/migrations"));
    for (const n of Array.from({ length: 15 }, (_, i) => String(88 + i).padStart(5, "0"))) {
      if (allowed.has(n)) continue;
      expect(files.filter((f) => f.startsWith(n)), n).toEqual([]);
    }
  });

  it("does not touch rate card values, 00076 or generate_weekly_fuel_invoice", () => {
    for (const t of [m103, m104, m105]) {
      expect(t).not.toMatch(/generate_weekly_fuel_invoice/);
      expect(t).not.toMatch(/\b(insert into|update) public\.rate_cards/);
      expect(t).not.toMatch(/00076/);
    }
  });
});

describe("00103 (B1) list_fuel_fillup_amounts", () => {
  const body = fn(m103, "list_fuel_fillup_amounts");

  it("only owner/admin/manager get rows; no driver branch", () => {
    expect(body).toMatch(
      /if public\.is_platform_owner\(\)\s+or public\.has_org_role_names\(\s*p_organisation_id,\s*array\['organisation_admin', 'manager'\]\s*\) then\s+return query/
    );
    expect(body.match(/return query/g)).toHaveLength(1);
    expect(body).not.toMatch(/current_driver_id/);
    expect(body).not.toMatch(/elsif/);
    expect(body).not.toMatch(/dispatcher|supervisor/);
  });

  it("keeps the 00086 signature, security and grants", () => {
    const sig = (t: string) => t.slice(0, t.indexOf("begin"));
    expect(ws(sig(body))).toBe(ws(sig(fn(m086, "list_fuel_fillup_amounts"))));
    expect(m103).toMatch(/revoke all on function public\.list_fuel_fillup_amounts\(uuid\) from public, anon;/);
    expect(m103).toMatch(/grant execute on function public\.list_fuel_fillup_amounts\(uuid\) to authenticated;/);
    expect(AUTHENTICATED_CLIENT_RPCS).toContain("list_fuel_fillup_amounts");
  });
});

describe("00103 (B1) log_fuel_fillup", () => {
  const body = fn(m103, "log_fuel_fillup");

  it("refuses a price from anyone but owner/admin/manager", () => {
    expect(body).toMatch(
      /is_finance := public\.is_platform_owner\(\)\s+or public\.has_org_role_names\(\s*p_organisation_id,\s*array\['organisation_admin', 'manager'\]\s*\);/
    );
    expect(body).toMatch(
      /if p_unit_price is not null and not is_finance then\s+raise exception 'Only an admin or manager can record a fuel price';/
    );
    expect(body).toMatch(/v_unit_price := case when is_finance then p_unit_price else null end;/);
  });

  it("never persists p_unit_price directly", () => {
    const insert = body.slice(body.indexOf("insert into public.fuel_fillups"), body.indexOf("returning * into row"));
    expect(insert).toMatch(/p_litres,\s+v_unit_price,\s+total,/);
    expect(insert).not.toMatch(/p_unit_price/);
    expect(body).toMatch(/when v_unit_price is not null then round\(p_litres \* v_unit_price, 2\)/);
  });

  it("nulls every money column on the returned row for non-finance callers (self driver included)", () => {
    expect(body).toMatch(
      /if not is_finance then\s+row\.unit_price := null;\s+row\.total_amount := null;\s+row\.currency := null;\s+end if;\s+return row;/
    );
    const mask = body.slice(body.indexOf("if not is_finance then"));
    expect(mask).not.toMatch(/is_self_driver/);
  });

  it("still lets drivers log (auth check unchanged from 00086)", () => {
    expect(body).toMatch(/if not \(is_ops or is_self_driver\) then\s+raise exception 'Not authorised to log fuel';/);
  });

  it("keeps the signature and grants authenticated", () => {
    expect(m103).toMatch(
      /grant execute on function public\.log_fuel_fillup\(\s*uuid, uuid, numeric, numeric, uuid, uuid, timestamptz, numeric, text, text\s*\) to authenticated;/
    );
  });

  it("rollback-00103 restores both 00086 bodies verbatim", () => {
    expect(ws(fn(rb103, "list_fuel_fillup_amounts"))).toBe(ws(fn(m086, "list_fuel_fillup_amounts")));
    expect(ws(fn(rb103, "log_fuel_fillup"))).toBe(ws(fn(m086, "log_fuel_fillup")));
  });
});

describe("00104 (B2) trips billed-price trigger", () => {
  const body = fn(m104, "trips_reject_direct_billing_price");

  it("blocks client roles on insert and update of the three columns, with no admin exception", () => {
    expect(body).toMatch(/if current_user in \('authenticated', 'anon', 'authenticator'\) then/);
    for (const c of ["manual_unit_price", "manual_price_area_key", "reprice_on_next_sync"]) {
      expect(body).toContain(`new.${c}`);
      expect(body).toMatch(new RegExp(`new\\.${c} is distinct from old\\.${c}`));
    }
    expect(body).not.toMatch(/organisation_admin|manager|is_platform_owner/);
    expect(body).not.toMatch(/security definer/);
  });

  it("is a BEFORE INSERT OR UPDATE row trigger, idempotent", () => {
    expect(m104).toMatch(/drop trigger if exists trips_reject_direct_billing_price on public\.trips;/);
    expect(m104).toMatch(
      /create trigger trips_reject_direct_billing_price\s+before insert or update on public\.trips\s+for each row\s+execute function public\.trips_reject_direct_billing_price\(\);/
    );
    expect(m104).toMatch(/revoke all on function public\.trips_reject_direct_billing_price\(\) from public, anon, authenticated;/);
  });

  it("is defined once across 00104 and 00105", () => {
    expect(m105).not.toMatch(/trips_reject_direct_billing_price/);
  });
});

describe("00104 (B2) fuel_fillups amount trigger", () => {
  const body = fn(m104, "fuel_fillups_reject_direct_amount");

  it("lets only owner/admin/manager client callers write unit_price / total_amount", () => {
    expect(body).toMatch(
      /if current_user in \('authenticated', 'anon', 'authenticator'\)\s+and not \(\s*public\.is_platform_owner\(\)\s+or public\.has_org_role_names\(\s*new\.organisation_id,\s*array\['organisation_admin', 'manager'\]\s*\)\s*\)/
    );
    expect(body).toMatch(/if new\.unit_price is not null or new\.total_amount is not null then\s+raise exception/);
    expect(body).toMatch(/new\.unit_price is distinct from old\.unit_price\s+or new\.total_amount is distinct from old\.total_amount/);
    expect(body).not.toMatch(/dispatcher|supervisor|driver/);
    expect(body).not.toMatch(/security definer/);
  });

  it("is a BEFORE INSERT OR UPDATE row trigger, idempotent", () => {
    expect(m104).toMatch(/drop trigger if exists fuel_fillups_reject_direct_amount on public\.fuel_fillups;/);
    expect(m104).toMatch(
      /create trigger fuel_fillups_reject_direct_amount\s+before insert or update on public\.fuel_fillups\s+for each row\s+execute function public\.fuel_fillups_reject_direct_amount\(\);/
    );
  });

  it("rollback-00104 drops both triggers and functions", () => {
    for (const [t, tbl] of [
      ["trips_reject_direct_billing_price", "trips"],
      ["fuel_fillups_reject_direct_amount", "fuel_fillups"],
    ]) {
      expect(rb104).toContain(`drop trigger if exists ${t} on public.${tbl};`);
      expect(rb104).toContain(`drop function if exists public.${t}();`);
    }
  });
});

describe("00105 (B3) sync_staff_trip_invoice_line", () => {
  const body = fn(m105, "sync_staff_trip_invoice_line");
  const body70 = fn(m070, "sync_staff_trip_invoice_line");

  it("is the 00070 body plus the inner auth check only", () => {
    const withoutCheck = body.replace(
      /\s*if auth\.uid\(\) is not null\s+and not \([\s\S]*?raise exception 'Not authorised to sync this trip invoice line';\s+end if;\s+end if;\n/,
      "\n"
    );
    expect(ws(withoutCheck)).toBe(ws(body70));
  });

  it("keeps dispatcher/supervisor and the assigned driver (no admin/manager-only tightening)", () => {
    expect(body).toMatch(
      /array\['organisation_admin', 'manager', 'dispatcher', 'supervisor'\]/
    );
    expect(body).toMatch(/if p_remove\s+or not exists \(/);
    expect(body).toMatch(/d\.profile_id = auth\.uid\(\)/);
    expect(body).toMatch(/ta\.released_at is null/);
  });

  it("revokes authenticated and grants service_role only", () => {
    expect(m105).toMatch(
      /revoke all on function public\.sync_staff_trip_invoice_line\(uuid, boolean\) from public, anon, authenticated;\s+grant execute on function public\.sync_staff_trip_invoice_line\(uuid, boolean\) to service_role;/
    );
    expect(m105).not.toMatch(/to authenticated/);
    expect(AUTHENTICATED_CLIENT_RPCS).not.toContain("sync_staff_trip_invoice_line");
  });

  it("rollback-00105 restores the 00070 body and grant", () => {
    expect(ws(fn(rb105, "sync_staff_trip_invoice_line"))).toBe(ws(body70));
    expect(rb105).toMatch(/grant execute on function public\.sync_staff_trip_invoice_line\(uuid, boolean\) to authenticated;/);
  });
});
