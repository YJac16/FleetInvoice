/**
 * GET /api/invoices/[id]/pdf: access control and cookie forwarding. The
 * headless renderer is mocked; the real render is verified end to end locally.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const INV = "d0000000-0000-4000-8000-000000000001";
const ORG = "a0000000-0000-4000-8000-000000000001";

const state = {
  user: { id: "u1" } as { id: string } | null,
  invoice: { id: INV, organisation_id: ORG } as Record<string, unknown> | null,
  roles: [{ role: "organisation_admin" }] as Array<{ role: string }>,
  whiteLabelOrg: "a0000000-0000-4000-8000-000000000001",
  access: "granted" as "granted" | "forbidden" | "not_member",
  cookies: [
    { name: "sb-abc-auth-token", value: "SECRET-SESSION" },
    { name: "workops_organisation_id", value: ORG },
    { name: "unrelated", value: "x" },
  ],
};

const render = vi.fn();

vi.mock("@/features/invoices/lib/render-invoice-pdf", () => ({
  InvoicePdfRenderError: class extends Error {
    constructor(readonly code: string, readonly status = 502) {
      super(code);
    }
  },
  renderInvoicePdf: (input: unknown) => render(input),
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({ getAll: () => state.cookies }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user } }) },
    from: () => {
      const b: Record<string, unknown> = {};
      b.select = () => b;
      b.eq = () => b;
      b.is = () => b;
      b.maybeSingle = async () => ({ data: state.invoice, error: null });
      return b;
    },
  }),
}));

vi.mock("@/lib/auth/module-access", () => ({
  assertAnyModuleAccess: async () => {
    if (state.access === "forbidden")
      return { ok: false, status: 403, error: "forbidden", notMember: false };
    if (state.access === "not_member")
      return { ok: false, status: 403, error: "forbidden", notMember: true };
    return {
      ok: true,
      isPlatformOwner: false,
      admin: {
        rpc: async (_fn: string, args: { p_hostname: string }) => ({
          data:
            args.p_hostname === "pdf.customer.test"
              ? [{ organisation_id: state.whiteLabelOrg }]
              : [],
        }),
        from: () => {
          const b: Record<string, unknown> = {};
          b.select = () => b;
          b.eq = () => b;
          b.then = (resolve: (v: unknown) => unknown) =>
            Promise.resolve({ data: state.roles, error: null }).then(resolve);
          return b;
        },
      },
    };
  },
}));

import { GET } from "@/app/api/invoices/[id]/pdf/route";

function call(id = INV, url = `http://localhost:3000/api/invoices/${INV}/pdf`) {
  return GET(new Request(url), { params: Promise.resolve({ id }) });
}

describe("GET /api/invoices/[id]/pdf", () => {
  beforeEach(() => {
    state.user = { id: "u1" };
    state.invoice = { id: INV, organisation_id: ORG };
    state.roles = [{ role: "organisation_admin" }];
    state.access = "granted";
    render.mockReset();
    render.mockResolvedValue({ pdf: new Uint8Array([37, 80, 68, 70]), title: "Driver_INV_14122026_20122026" });
  });

  it("returns an attachment PDF for an ops user and forwards only session cookies", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
    expect(res.headers.get("Content-Disposition")).toContain(
      'attachment; filename="Driver_INV_14122026_20122026.pdf"'
    );
    const input = render.mock.calls[0]![0] as {
      url: string;
      cookies: Array<{ name: string; url: string }>;
    };
    expect(input.url).toBe(`http://localhost:3000/invoices/${INV}/print`);
    expect(input.url).not.toContain("SECRET");
    expect(typeof (input as { startedAt?: number }).startedAt).toBe("number");
    expect(input.cookies.map((c) => c.name).sort()).toEqual([
      "sb-abc-auth-token",
      "workops_organisation_id",
    ]);
  });

  it("401 without a session, never rendering", async () => {
    state.user = null;
    expect((await call()).status).toBe(401);
    expect(render).not.toHaveBeenCalled();
  });

  it("404 for a driver: RLS hides the invoice before any permission check", async () => {
    state.invoice = null;
    expect((await call()).status).toBe(404);
    expect(render).not.toHaveBeenCalled();
  });

  it("403 when the invoice is visible but invoices:view is missing", async () => {
    state.access = "forbidden";
    expect((await call()).status).toBe(403);
    expect(render).not.toHaveBeenCalled();
  });

  it("404 for another org's invoice / non-member", async () => {
    state.access = "not_member";
    expect((await call()).status).toBe(404);
    state.invoice = null;
    expect((await call()).status).toBe(404);
    expect(render).not.toHaveBeenCalled();
  });

  it("403 for a company_manager (ops render would show driver/vehicle)", async () => {
    state.roles = [{ role: "company_manager" }];
    expect((await call()).status).toBe(403);
    expect(render).not.toHaveBeenCalled();
  });

  it("pins the forwarded org cookie to the invoice's org, not the caller's current org", async () => {
    state.cookies = [
      { name: "sb-abc-auth-token", value: "S" },
      { name: "workops_organisation_id", value: "other-org" },
      { name: "_vercel_jwt", value: "J" },
    ];
    await call();
    const input = render.mock.calls[0]![0] as {
      cookies: Array<{ name: string; value: string; url: string }>;
    };
    const org = input.cookies.filter((c) => c.name === "workops_organisation_id");
    expect(org).toEqual([
      { name: "workops_organisation_id", value: ORG, url: "http://localhost:3000" },
    ]);
    expect(input.cookies.map((c) => c.name)).toContain("_vercel_jwt");
    expect(input.cookies.every((c) => c.url === "http://localhost:3000")).toBe(true);
  });

  it("accepts the org's own white-label host, rejects another org's", async () => {
    const url = `https://pdf.customer.test/api/invoices/${INV}/pdf`;
    expect((await call(INV, url)).status).toBe(200);
    state.whiteLabelOrg = "ffffffff-0000-4000-8000-000000000000";
    expect((await call(INV, url)).status).toBe(400);
  });

  it("400 for a bad id and for an untrusted Host", async () => {
    expect((await call("nope")).status).toBe(400);
    const res = await call(INV, `https://evil.example/api/invoices/${INV}/pdf`);
    expect(res.status).toBe(400);
    expect(render).not.toHaveBeenCalled();
  });
});
