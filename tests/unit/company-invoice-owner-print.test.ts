import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  companyInvoiceOwnerOverride,
  parseInvoicePrintSettings,
  resolveInvoicePrintSettings,
  resolvePrintSupplierName,
} from "@/features/invoices/lib/invoice-print-settings";
import { mergeOrgSettings } from "@/features/settings/lib/org-settings-merge";

// Fake data only.
const yaseenBanking = {
  bank: "DEMO-FNB",
  account_name: "Demo Yaseen Org",
  account_number: "DEMO-ACC-3170",
  branch_code: "DEMO-BR-1",
  account_type: "Current",
};
const yaseenContact = { name: "Demo Yaseen Org Accounts", phone: "011", email: "y@example.test" };
const shaheedBanking = {
  bank: "DEMO-ABSA",
  account_name: "Demo Shaheed",
  account_number: "DEMO-ACC-0256",
  branch_code: "DEMO-BR-2",
  account_type: "Cheque",
};
const shaheedContact = { name: "Demo Shaheed Jacobs", phone: "022", email: "s@example.test" };

// The Yaseen SOURCE org: what the invoice printed before the merge.
const yaseenSource = {
  name: "Yaseen Org",
  settings: { invoice_print: { contact: yaseenContact, banking: yaseenBanking } },
};

// The Jacobs TARGET org as the print path sees it (row settings + RPC banking merged).
function jacobsOrg(owner: Record<string, unknown> | null) {
  return {
    name: "Jacobs Org",
    settings: mergeOrgSettings(
      { invoice_print: { contact: shaheedContact, ...(owner ? { owners: { yaseen: owner } } : {}) } },
      {
        invoice_print: {
          contact: shaheedContact,
          banking: shaheedBanking,
          owners: { yaseen: { ...(owner ?? {}), banking: yaseenBanking } },
        },
      }
    ),
  };
}
const OWNER_BLOCK = { company_invoices: true, contact: yaseenContact };
const company = (owner_tag: string | null) => ({ driver_id: null, owner_tag });

describe("company invoice owner issuer (Jacobs merge)", () => {
  it("a driver_id-null invoice tagged yaseen prints exactly what the Yaseen source printed", () => {
    const target = resolveInvoicePrintSettings(jacobsOrg(OWNER_BLOCK), null, company("yaseen"));
    const source = resolveInvoicePrintSettings(yaseenSource, null, company("yaseen"));
    expect(target.banking).toEqual(source.banking);
    expect(target.contact).toEqual(source.contact);
    expect(target.supplier?.name).toBe("Demo Yaseen Org Accounts");
    expect(resolvePrintSupplierName(target, "Jacobs Org")).toBe(
      resolvePrintSupplierName(source, "Yaseen Org")
    );
    expect(target.banking?.account_number).toBe("DEMO-ACC-3170");
  });

  it("copies a source supplier block (name + address) too", () => {
    const withSupplier = { ...OWNER_BLOCK, supplier: { name: "Demo Yaseen Trading", address_lines: ["1 Demo Rd"] } };
    const r = resolveInvoicePrintSettings(jacobsOrg(withSupplier), null, company("yaseen"));
    expect(r.supplier?.name).toBe("Demo Yaseen Trading");
    expect(r.supplier?.address_lines).toEqual(["1 Demo Rd"]);
  });

  it("untagged, fadia, mansur company invoices still print the org default (Shaheed)", () => {
    const org = jacobsOrg(OWNER_BLOCK);
    const base = parseInvoicePrintSettings(org);
    for (const tag of [null, "fadia", "mansur", ""]) {
      expect(resolveInvoicePrintSettings(org, null, company(tag))).toEqual(base);
    }
    expect(base.banking?.account_number).toBe("DEMO-ACC-0256");
  });

  it("driver invoices never use the owner block, even when tagged yaseen", () => {
    const org = jacobsOrg(OWNER_BLOCK);
    const base = parseInvoicePrintSettings(org);
    expect(resolveInvoicePrintSettings(org, null, { driver_id: "d1", owner_tag: "yaseen" })).toEqual(base);
  });

  it("a driver override still wins when present", () => {
    const ov = { banking: { account_name: "Drv", account_number: "DEMO-ACC-9999" }, contact: { name: "Drv" } };
    const r = resolveInvoicePrintSettings(jacobsOrg(OWNER_BLOCK), ov, { driver_id: "d1", owner_tag: "yaseen" });
    expect(r.banking?.account_number).toBe("DEMO-ACC-9999");
  });

  it("no opt-in flag (other orgs, e.g. Cape Shuttle Ops) = unchanged, even with owners.yaseen banking", () => {
    for (const block of [null, { contact: yaseenContact }, { company_invoices: false, contact: yaseenContact }, { company_invoices: "true", contact: yaseenContact }]) {
      const org = jacobsOrg(block);
      expect(resolveInvoicePrintSettings(org, null, company("yaseen"))).toEqual(parseInvoicePrintSettings(org));
    }
  });

  it("without an invoice argument resolution is as before", () => {
    const org = jacobsOrg(OWNER_BLOCK);
    expect(resolveInvoicePrintSettings(org, null)).toEqual(parseInvoicePrintSettings(org));
    expect(companyInvoiceOwnerOverride(org, undefined)).toBeNull();
  });

  it("never mixes parties: owner block without readable banking prints no banking, not Shaheed's", () => {
    const org = {
      name: "Jacobs Org",
      settings: mergeOrgSettings({ invoice_print: { contact: shaheedContact, owners: { yaseen: OWNER_BLOCK } } }, null),
    };
    const r = resolveInvoicePrintSettings(org, null, company("yaseen"));
    expect(r.banking).toEqual({});
    expect(r.contact?.name).toBe("Demo Yaseen Org Accounts");
  });

  it("owner tag lookup ignores prototype keys", () => {
    expect(companyInvoiceOwnerOverride(jacobsOrg(OWNER_BLOCK), company("constructor"))).toBeNull();
    expect(companyInvoiceOwnerOverride(jacobsOrg(OWNER_BLOCK), company("__proto__"))).toBeNull();
  });
});

describe("both print entry points pass the invoice to the resolver", () => {
  const read = (p: string) => readFileSync(p, "utf8");
  const call = /resolveInvoicePrintSettings\(\s*[\s\S]*?\n\s*\)/;
  it("print page", () => {
    const src = read("features/invoices/components/invoice-print-page.tsx");
    expect(src.match(call)?.[0]).toMatch(/driverOverrideQuery\.data \?\? null,\s*invoice\s*\)/);
  });
  it("send-email route (select * carries driver_id + owner_tag)", () => {
    const src = read("app/api/invoices/send/route.ts");
    expect(src.match(call)?.[0]).toMatch(/driverOverride,\s*invoice\s*\)/);
    expect(src).toMatch(/\.select\("\*, companies/);
  });
});
