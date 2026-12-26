import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";

import {
  InvoicePdfRenderError,
  renderInvoicePdf,
} from "@/features/invoices/lib/render-invoice-pdf";
import { assertAnyModuleAccess } from "@/lib/auth/module-access";
import { ORG_COOKIE_NAME } from "@/lib/constants";
import { env } from "@/lib/env";
import { invoicePrintPath } from "@/lib/notifications/invoice-print-link";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Vercel Hobby allows up to 60s per invocation.
export const maxDuration = 60;

const idSchema = z.string().uuid();

function json(body: Record<string, unknown>, status: number) {
  const res = NextResponse.json(body, { status });
  res.headers.set("Cache-Control", "no-store");
  return res;
}

/** Hosts of this deployment. The headless browser only ever visits a trusted host. */
function deploymentHosts(): Set<string> {
  const hosts = new Set<string>();
  const add = (value: string | undefined) => {
    if (!value) return;
    try {
      hosts.add(new URL(value.includes("://") ? value : `https://${value}`).host);
    } catch {
      // ignore malformed env values
    }
  };
  add(env.NEXT_PUBLIC_APP_URL);
  add(process.env.VERCEL_URL);
  add(process.env.VERCEL_BRANCH_URL);
  add(process.env.VERCEL_PROJECT_PRODUCTION_URL);
  if (process.env.NODE_ENV !== "production") {
    hosts.add("localhost:3000");
  }
  return hosts;
}

/**
 * The request host is trusted if it is a deployment host, or a white-label /
 * custom host registered to the invoice's own org (same lookup as middleware).
 */
async function isTrustedHost(
  host: string,
  admin: { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown }> },
  organisationId: string
): Promise<boolean> {
  if (deploymentHosts().has(host)) return true;
  const hostname = host.split(":")[0]!.toLowerCase();
  if (!hostname || hostname === "localhost") return false;
  try {
    const { data } = await admin.rpc("lookup_white_label", {
      p_hostname: hostname,
    });
    const row = (Array.isArray(data) ? data[0] : data) as
      | { organisation_id?: string }
      | null
      | undefined;
    return row?.organisation_id === organisationId;
  } catch {
    return false;
  }
}

/**
 * GET /api/invoices/[id]/pdf: a real (text) A4 PDF of the invoice print page.
 *
 * Auth mirrors the ops print page (/invoices/[id]/print): signed in, member of
 * the invoice's org with invoices:view (platform owner, org admin, manager),
 * billing module entitled. Drivers, dispatchers and supervisors never get a
 * PDF: RLS hides the invoice from them, so the lookup answers 404 before any
 * permission check. A user who can see the invoice but lacks invoices:view,
 * and company managers, get 403. The caller's own Supabase
 * session cookies are handed to the headless page; no service-role key is ever
 * placed in the URL or the browser.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const startedAt = Date.now();
  const parsedId = idSchema.safeParse((await params).id);
  if (!parsedId.success) return json({ error: "Invalid invoice id" }, 400);
  const invoiceId = parsedId.data;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return json({ error: "Unauthorized" }, 401);

  // RLS-scoped lookup: another org's invoice is simply not found.
  const { data: invoice, error: invoiceError } = await supabase
    .from("invoices")
    .select("id, organisation_id")
    .eq("id", invoiceId)
    .is("deleted_at", null)
    .maybeSingle();
  if (invoiceError) return json({ error: "Could not load the invoice" }, 500);
  if (!invoice) return json({ error: "Invoice not found" }, 404);

  const access = await assertAnyModuleAccess(["billing"], {
    organisationId: invoice.organisation_id,
    userId: user.id,
    permission: "invoices:view",
  });
  if (!access.ok) {
    return json({ error: access.error }, access.notMember ? 404 : access.status);
  }

  // company_manager holds invoices:view for the company portal, whose print page
  // hides driver and vehicle. This ops render would not, so keep them out.
  if (!access.isPlatformOwner) {
    const { data: roles, error: rolesError } = await access.admin
      .from("organisation_members")
      .select("role")
      .eq("organisation_id", invoice.organisation_id)
      .eq("user_id", user.id)
      .eq("status", "active");
    if (rolesError) return json({ error: "Could not check access" }, 500);
    const opsRole = (roles ?? []).some(
      (r: { role: string }) =>
        r.role === "organisation_admin" || r.role === "manager"
    );
    if (!opsRole) return json({ error: "forbidden" }, 403);
  }

  const origin = new URL(request.url).origin;
  const host = new URL(origin).host;
  if (!(await isTrustedHost(host, access.admin, invoice.organisation_id))) {
    return json({ error: "Untrusted host" }, 400);
  }

  // Forward only the caller's Supabase session cookies, the active-org cookie
  // (pinned to this invoice's org) and, same-origin only, Vercel's own
  // protection cookie. Values are never logged.
  const cookieStore = await cookies();
  const forwarded: Array<{ name: string; value: string; url: string }> = cookieStore
    .getAll()
    .filter((c) => c.name.startsWith("sb-") || c.name === "_vercel_jwt")
    .map((c) => ({ name: c.name, value: c.value, url: origin }));
  if (!forwarded.some((c) => c.name.startsWith("sb-"))) {
    return json({ error: "Unauthorized" }, 401);
  }
  forwarded.push({
    name: ORG_COOKIE_NAME,
    value: invoice.organisation_id,
    url: origin,
  });

  try {
    const { pdf, title } = await renderInvoicePdf({
      url: new URL(invoicePrintPath(invoiceId, "ops"), origin).toString(),
      cookies: forwarded,
      startedAt,
    });
    const base = title.replace(/[^A-Za-z0-9_-]/g, "") || "invoice";
    const filename = `${base}.pdf`;
    return new NextResponse(Buffer.from(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Content-Length": String(pdf.byteLength),
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof InvoicePdfRenderError) {
      return json({ error: error.message, code: error.code }, error.status);
    }
    return json({ error: "Could not render the invoice PDF" }, 502);
  }
}
