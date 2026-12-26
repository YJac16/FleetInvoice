import { beforeEach, describe, expect, it, vi } from "vitest";

type Result = { data?: unknown; error?: unknown; count?: number | null };
let rpcResult: Result;
let tableResult: Result;
const rpc = vi.fn(async () => rpcResult);
const tableCalls: string[] = [];

function table() {
  const b: Record<string, unknown> = {};
  const chain = () => b;
  b.select = (_cols: string, opts?: { head?: boolean }) => {
    tableCalls.push(opts?.head ? "count" : "list");
    return b;
  };
  b.eq = chain;
  b.is = chain;
  b.order = chain;
  b.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
    Promise.resolve(tableResult).then(resolve, reject);
  return b;
}

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ rpc, from: () => table() }),
}));
vi.mock("@/services/tenant-entity.service", () => ({
  createTenantRow: vi.fn(),
  createTenantRows: vi.fn(),
  listTenantRows: vi.fn(),
  restoreTenantRow: vi.fn(),
  softDeleteTenantRow: vi.fn(),
  updateTenantRow: vi.fn(),
}));
vi.mock("@/services/audit.service", () => ({ writeAuditLog: vi.fn() }));

import { countPassengers, listPassengerDirectory } from "@/services/employees.service";

const missing = (code: string) => ({ code, message: "Could not find the function public.x" });

beforeEach(() => {
  rpc.mockClear();
  tableCalls.length = 0;
});

describe("countPassengers", () => {
  it("uses the RPC when 00115 is applied", async () => {
    rpcResult = { data: 7, error: null };
    expect(await countPassengers("org")).toBe(7);
    expect(tableCalls).toEqual([]);
  });

  it.each(["PGRST202", "42883"])("falls back to the old employees count on %s", async (code) => {
    rpcResult = { data: null, error: missing(code) };
    tableResult = { count: 12, error: null };
    expect(await countPassengers("org")).toBe(12);
    expect(tableCalls).toEqual(["count"]);
  });

  it("does not hide other errors", async () => {
    rpcResult = { data: null, error: { code: "42501", message: "permission denied" } };
    await expect(countPassengers("org")).rejects.toMatchObject({ code: "42501" });
    expect(tableCalls).toEqual([]);
  });
});

describe("listPassengerDirectory", () => {
  it("returns the RPC rows when available", async () => {
    rpcResult = { data: [{ id: "e1", full_name: "A", company_id: null, company_name: null }], error: null };
    expect(await listPassengerDirectory("org")).toHaveLength(1);
  });

  it("falls back to reading employees (names + company only) when the function is missing", async () => {
    rpcResult = { data: null, error: missing("PGRST202") };
    tableResult = {
      data: [
        { id: "e1", full_name: "A", company_id: "c1", companies: { name: "Acme" } },
        { id: "e2", full_name: "B", company_id: null, companies: null },
      ],
      error: null,
    };
    expect(await listPassengerDirectory("org")).toEqual([
      { id: "e1", full_name: "A", company_id: "c1", company_name: "Acme" },
      { id: "e2", full_name: "B", company_id: null, company_name: null },
    ]);
    expect(tableCalls).toEqual(["list"]);
  });

  it("surfaces real errors so the pickers can show a message", async () => {
    rpcResult = { data: null, error: { code: "42501", message: "denied" } };
    await expect(listPassengerDirectory("org")).rejects.toMatchObject({ code: "42501" });
  });
});
