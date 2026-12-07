# GO.md — Per-driver invoice print override (main / live candidate)

This file replaces the leftover PR #87 `GO.md` that is still on `main`. Ignore that old brief.


Do GO.md. You are Claude Code. **Build this yourself.** Do not ask Engineering to write the feature. Commit on this branch, open a **DRAFT** PR into `main`, and **do not merge**.

This branch was cut from `main` @ `c9d4db20549e12b552620ae2319de06e9af0c274` (Live: driver price leak + finance role isolation, #87, 2 Dec 2026). The old branch `feat/driver-invoice-print-override` and draft PR #76 are closed, unmerged, and stale (base `25a2ded`, migration number `00072`). Do not push to that branch and do not reopen #76.

## Goal

Invoice print today on `main` / live fyx reads **only** `organisations.settings.invoice_print` (see `parseInvoicePrintSettings` in `features/invoices/lib/invoice-print-settings.ts`). Freddy is in Fadia Org with Shaheed and Zain, but his invoices must print with Mansur Jacobs' header and ABSA account ending **0332**. Finance currently hand-swaps Fadia Org's settings every Monday, prints Freddy, then restores Shaheed's banking (`/workspace/goops-invoices/WEEKLY-INVOICE-RUNBOOK.md` Freddy rules).

Fix: a driver may optionally hold its own invoice header name and banking. Print uses the driver's override when set, otherwise the org settings as today, so Shaheed, Zain, Paulin and Yaseen print exactly as now. Admins can edit the override on the driver page. Drivers never see invoices or prices.

## Hard rules

- No merge, no prod deploy, no domain, no live fyx write, no `supabase db push`.
- Live DB is `fyxyajsugvhjgukzhlkc` only. Never touch `tggxnvombexvxblsntsm` or KhayrCape.
- **Do not apply this migration to goops-demo** (`afeeqbcwwpquqjeowksa`). Demo already has `00089_driver_invoice_print_override` applied (25 Nov 2026) and the objects already exist.
- **Do not apply anything to live fyx.** Engineering has separate live steps for Yaseen.
- Never invent banking or contact details. Never hardcode real or demo account numbers in repo code, tests, seeds, logs, or the PR body. Tests use obviously fake values only (`DEMO-*`, `…0002`, `…3003`, etc.).
- Never print a full account number. Mask as `…0332` / `…0256` if you must mention live accounts.
- Do not touch rate cards or `/workspace/goops-invoices/PRICING-REFERENCE.md`.
- Do not read `/workspace/finance/` or `/workspace/personal/`.
- Drivers never see invoices or prices (live rule, #87). Do not weaken 00077/00079/00080/00081/00084/00085/00103–00105.
- No Cursor / Codex implementation route; you are the builder.

## Port, do not invent

The feature already exists on the **`demo`** branch (`490b8daeb2bb717a8fdd0295b7f0011e232a0e4a`, production of https://demo.goops.co.za) as migration **`00089_driver_invoice_print_override`**. Port that implementation onto this `main`-based branch. Prefer `demo` @ `490b8da` over the stale PR #76 / `00072` code.

Port these (adapt paths/names to 00106):

- `supabase/migrations/00089_driver_invoice_print_override.sql` → **`supabase/migrations/00106_driver_invoice_print_override.sql`**
- `supabase/rollback-00089.sql` → **`supabase/rollback-00106.sql`**
- `features/invoices/lib/driver-invoice-print-override.ts`
- Driver-override helpers already on demo in `features/invoices/lib/invoice-print-settings.ts`: `parseDriverInvoicePrintOverride`, `applyDriverInvoicePrintOverride`
- `services/driver-invoice-print-override.service.ts`
- `features/invoices/components/invoice-print-page.tsx` (load override, pass through `resolveInvoicePrintSettings` / `applyDriverInvoicePrintOverride`)
- Invoice email path if demo already uses the override issuer name (PR #76's third commit; confirm it is still on `demo` and port that too)
- `features/drivers/components/driver-invoice-issuer-dialog.tsx` plus the **Invoice issuer** item on `features/drivers/components/drivers-page.tsx` (org admin + `invoices:manage` only)
- `tests/unit/driver-invoice-print-override.test.ts`
- `tests/db/driver-invoice-print-override.test.mjs` (and the npm script that runs it; rename any `00072` / `00089` script tag to `00106`)

### Do **not** port from demo onto main

- `00088` owner columns, `00090`–`00092` Jacobs / source-org seeds, `00073`–`00076` maintenance/entitlements, or any other demo-only migration.
- `parseOwnerInvoicePrintOverride` / `settings.invoice_print.owners.{yaseen|fadia}` and `invoices.owner_tag` print layer. Those depend on 00088, which is **not** on `main`. On this branch the resolver is:

  **driver override > org `settings.invoice_print`**

  No owner-tag middle layer. If you copy `resolveInvoicePrintSettings` from demo, strip the owner-block step so it does not assume `owner_tag` or `settings.invoice_print.owners`.

## Migration 00106

`main` already has `00077`, `00079`–`00081`, `00084`–`00087`, `00103`–`00105`. Next number is **00106**. Do not reuse `00072` (PR #76) or `00089` (already in goops-demo history).

If `docs/migrations/SKIPPED.md` exists on this branch after the port, record that `00072` and `00089` must not be applied on fyx (00072 never landed; 00089 is demo-only and 00106 is the live number). If a later demo→main merge would introduce `00089`, it must be skipped on fyx because 00106 already creates the same objects.

Shape (keep the demo 00089 design; do not put banking on `public.drivers` — `drivers_select` is visible to supervisors and the driver):

- New table `public.driver_invoice_print_overrides` (`driver_id` PK → `drivers`, `organisation_id`, `settings jsonb` object, timestamps, `updated_by`).
- `settings` mirrors org `invoice_print` blocks: `{ supplier?, contact?, banking? }` with the same keys (`name`, `address_lines`, `phone`, `email` / `bank`, `account_name`, `account_number`, `branch_code`, `account_type`).
- RLS enabled. No insert/update/delete policies; writes only through `set_driver_invoice_print_override(p_driver_id, p_settings)` SECURITY DEFINER, `search_path = pg_catalog, public`, org **organisation_admin** only, anon revoked. `null` or `{}` clears the row (fallback to org). Audit logs block names only, never banking values (`driver.invoice_print_override.set` / `.cleared`).
- SELECT policy: **platform owner, or `organisation_admin` / `manager` of that org**. This is the 00089 security change vs PR #76: do **not** give dispatcher or supervisor SELECT (main already has 00081/00084/00085 finance isolation). Drivers, employees, and company managers must not read the table. Do not add a "can see one of this driver's invoices" subquery if 00089 already dropped it — stay aligned with 00089.
- App print: if the table is missing (`42P01` / `PGRST205`), fall back to org settings so a deploy before the migration still prints. Permission errors (`42501`) must **not** silently fall back to org banking.
- Resolver fallback is **per block, not per field** (`applyDriverInvoicePrintOverride`): an override banking block fully replaces org banking; an override supplier or contact replaces the issuer/letterhead. Never mix two parties' account name and account number. Driver label, REG NO, and filename stay as they are today.
- Idempotent SQL (`create table if not exists`, `create or replace function`) is fine, but **still do not apply 00106 on goops-demo**.
- Include `supabase/rollback-00106.sql` (drop function + table, IF EXISTS, no CASCADE onto `drivers` / `organisations`).

## Admin UI

On the drivers page, org admins with `invoices:manage` get an **Invoice issuer** action that opens the existing dialog (port it). Managers may see the override (SELECT) but must not write it (RPC is admin-only). Drivers never see this action or the banking fields. No hardcoded banking in the form; it loads and saves via the RPC / service.

## Tests

Keep and adapt the existing unit tests. They must cover:

- No override → org letterhead and banking unchanged (Zain / org fallback).
- Override present → issuer and banking are the override party's (Freddy-style); nothing of the org party leaks.
- No mixing of banking fields across parties.
- Per-block fallback when the override omits a block.
- Driver label and vehicle reg stay on the org/trip path.
- Fetch returns null when the table is missing; permission errors are not swallowed.

Add or keep a local Postgres RLS test: admin can set/read; manager can read but not set; dispatcher / driver / employee cannot read or write; driver role cannot see prices or invoices (existing #87 tests must still pass).

Use fake names and fake banks only in tests (e.g. "Demo Mansur Logistics" / `DEMO-NEDBANK` / last4 `3003` vs org "Demo Fadia Org Accounts" / last4 `0002`). Do not use real Mansur or Shaheed account numbers.

`npm run lint`, `npx tsc --noEmit`, `npm test`, plus the 00106 DB/RLS script. Fix anything you break.

## Demo preview and seed (goops-demo only, fake data)

| | |
|---|---|
| App (current production) | https://demo.goops.co.za (also `goops-demo.vercel.app`) |
| Vercel project | `goops-demo` (`prj_A5Mx8nYZF4jpQbsyWmSGSiK2uyDT`), production branch **`demo`** |
| Demo DB | `afeeqbcwwpquqjeowksa` (connector `user-Supabase`). Fake data only. Nothing paid. |
| Live app (do not use for this work) | `workops` / https://goops.co.za — production env is live fyx |

**Already true on goops-demo / 00089:**

- Jacobs Org and Demo Fadia Org have fake drivers `Freddy Demo` and `Zain Demo`.
- `Freddy Demo` has a driver override: contact/account name "Demo Mansur Logistics", bank `DEMO-NEDBANK`, account last4 `3003`.
- `Zain Demo` has **no** override, so print falls back to the org (`Demo Fadia Org Accounts` last4 `0002` on the source org, or `Jacobs Org Accounts` last4 `0900` on the copy).
- These are FAKE. Real Mansur details are for the live step only and must not be seeded into demo.

Captured "before" prints (7 Dec 2026 16:40 SAST, Africa/Johannesburg) are in `/workspace/goops-invoices/driver-override/before/`:

- Freddy Demo, Jacobs Org, draft 23–29 Nov (`0c28d5bb-197f-40d7-a6b9-ac83ab53f164`): letterhead **Demo Mansur Logistics**, bank `DEMO-NEDBANK`, account `DEMO-ACC-3003`. This is the driver override.
- Zain Demo, Jacobs Org, void 16–22 Nov (`5a2c4288-9d77-4fe0-a704-56dce4d8155d` — his only invoice on demo): letterhead **Jacobs Fadia (Demo)**, bank `DEMO-ABSA`, account `DEMO-ACC-2009`. Zain has no driver override. On demo this comes from the **fadia owner block** (`settings.invoice_print.owners.fadia` / `owner_tag`), not from the bare org block (`Jacobs Org Accounts`, last4 `0900`). Do not port that owner layer onto main. The proof that matters is: Zain does **not** show Freddy's Demo Mansur / `DEMO-ACC-3003` details. On live, Zain must keep printing Fadia Org's Shaheed letterhead (`…0256`).


If you need a preview of **this** branch (the main port) against the demo DB:

1. Do **not** test on a `workops` PR preview. `workops` is the live project. A PR into `main` may auto-preview there. Do not log into that preview and do not point it at fyx.
2. If the ported app code is behaviour-identical to `demo` @ `490b8da`, Engineering will use the existing https://demo.goops.co.za prints as the demo proof. You do not need a second deploy.
3. If you must change print behaviour vs current demo, cherry-pick **only the TypeScript/UI/test commits** onto a new branch cut from `demo` (e.g. `feat/driver-invoice-print-override-00106-demo-preview`) and open a **separate DRAFT PR into `demo`**. Do not add `00106` to the `demo` branch (00089 already created the objects). That PR is how the `goops-demo` Vercel project builds a preview on `afeeqbcwwpquqjeowksa`.
4. Do not merge the demo preview PR, do not apply 00106 to afeeq, and do not change demo seed banking to real accounts.

## PR

- One DRAFT PR, **base `main`**, head this branch.
- Title along the lines of: `Per-driver invoice print override (00106)`.
- Body: what it does, that it is a port of demo 00089 (not a rewrite), that 00106 is **not** applied on demo or fyx, that workops previews must not be used for QA, link to #76 as superseded, and "Do not merge or apply on fyx without Yaseen's go."
- You may delete this `GO.md` in a follow-up commit on the same branch before opening the PR, or leave it; either is fine.
- Report: lint / tsc / tests, the draft PR URL, and whether a demo-preview PR was needed.

## Out of scope

- Applying migrations to any remote DB.
- Writing Freddy's live override (Engineering has a chmod 600 SQL file for Yaseen).
- Rate cards, weekly invoice entry, renaming Lee Freddy, Google Wallet, or ignore-builds work on the `workops` project.
