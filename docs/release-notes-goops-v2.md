# GoOps v2 release (demo): release notes, non-UI phase

Branch `release/goops-v2` (from `demo` @ 490b8da). PR target `demo`. Nothing in this branch has been applied to any remote database.

## Merge-conflict log (step 1.2, `git merge origin/main`)

Rule: main is the live truth for everything #87 touched; demo additions re-applied only where in scope.

| File | Resolution | Why |
|---|---|---|
| `GO.md` | kept-branch | GO.md for this release replaces #87's stray file. |
| `app/(dashboard)/invoices/layout.tsx` | hand-merged | `guardModulePage("billing", undefined, "invoices:view")`; `guardModulePage` now checks the permission FIRST (404, main semantics) and then the 00076 entitlement. |
| `app/(dashboard)/pay-rates/layout.tsx` | hand-merged | as above, `payroll` + `payroll:view`. |
| `app/(dashboard)/payroll/layout.tsx` | hand-merged | as above, `payroll` + `payroll:view`. |
| `app/(dashboard)/rate-cards/layout.tsx` | hand-merged | as above, `billing` + `rate_cards:view`. |
| `app/(dashboard)/route-prices/layout.tsx` | hand-merged | as above, `billing` + `rate_cards:view`. |
| `lib/auth/module-guard.ts` (no conflict, changed) | hand-merged | permission check moved before the org/module checks so dispatcher/supervisor get 404 regardless of plan (no finance check weakened). |
| `features/fuel/components/driver-fuel-page.tsx` | kept-demo | fuel type field (#98); no price field (option B). |
| `features/fuel/components/fuel-fillups-page.tsx` | kept-demo | no unit price for anyone (rate table prices, option B); "Needs price" badge instead of R0; fuel type column. Stricter than main (main let finance type a price). |
| `features/reports/components/reports-page.tsx` | kept-demo | owner split + fuel type + needs-price count; amounts still behind `canViewFuelCost`. |
| `features/reports/lib/report-kinds.ts` | kept-main | comment only. |
| `lib/permissions/index.ts` | kept-demo | maintenance permissions stay (routes stay dark behind entitlement); finance sets are identical on both sides. |
| `lib/trip-columns.ts` | kept-demo | adds `updated_by` (00088 grants it with its own column GRANT); no price column. |
| `package.json` | kept-demo | demo test scripts (00084/00085 aliases, 00093). |
| `scripts/db/00060-client-rpc-allowlist.mjs` | kept-demo | adds `list_fuel_prices` (00093). |
| `services/fuel-fillups.service.ts` | hand-merged | demo safe columns (+fuel_type, region) and price-status fields; main's `loadFuelFillupAmounts` RPC-missing fallback kept (fallback fills price-status with null). |
| `services/reports.service.ts` | kept-demo | owner filter/split; fuel total counts only priced fills (no R0). |
| `supabase/migrations/00079_hide_trip_prices_from_drivers.sql` | kept-main | must be byte-identical to main. |
| `supabase/rollback-00079.sql` | kept-main | as above. |
| `tests/db/finance-select-00081.test.mjs` | kept-main | live truth; demo's 00082 workshop part goes with maintenance (deferred); fuel 00094 checks moved to `tests/db/fuel-option-b.test.mjs`. |
| `tests/unit/finance-nav-guard.test.ts` | hand-merged | both: permission-first 404s, signed-out -> /login, and manager in non-entitled org -> /app/no-access. |
| `tests/unit/fuel-report-cost-guard.test.tsx` | kept-demo | needs-price badge / no R0 tests. |
| `tests/unit/migration-00079-hide-trip-prices.test.ts` | hand-merged | main's transaction/anon tests + demo's "later column grants" (00088 updated_by). |
| `tests/unit/migration-00084-finance-rate-cards-payrates.test.ts` | kept-main | 00082 leaves the migrations folder (deferred). |
| `tests/unit/migration-00086-fuel-cost.test.ts` | hand-merged | main's 00103 assertions + demo's 00094 tightening + insights-queries allowance. |

Tests changed because a rule was deliberately changed here:
- `tests/unit/driver-no-prices-ui.test.tsx`: the admin fuel page no longer collects a unit price (option B); the driver page text changed.
- `tests/unit/migration-00103-00105-price-blockers.test.ts`: "no demo numbers 00088-00102" became "only the release-approved demo numbers".
- `tests/unit/migration-00093-fuel-prices.test.ts`: numbering test allows 00103+.

## Merge-conflict log (step 1.3, #112 `feat/driver-invoice-print-override-00106`)

00106 resolver (driver override > org settings, per block, no owner layer) wins over demo 00089.

| File | Resolution | Why |
|---|---|---|
| `GO.md` | kept-branch | #112 deleted its own GO.md; this release's GO.md stays until ready-for-review. |
| `app/api/invoices/send/route.ts` | hand-merged | demo's billing `guardModuleApi`, server-built print link and `drivers.owner_tag` select kept; #112's resolver (no owner arg) and "never fall back to org banking when the override cannot be read" (500) taken. |
| `features/drivers/components/driver-invoice-issuer-dialog.tsx` | kept-#112 | reviewed 00106 version. |
| `features/drivers/components/drivers-page.tsx` | hand-merged | demo's overflow menu; #112's issuer gate (organisation_admin / platform owner only). |
| `features/drivers/lib/invoice-issuer-form.ts` | kept-#112 | |
| `features/invoices/components/invoice-print-page.tsx` | kept-#112 | no owner layer; `retry: false`. |
| `features/invoices/lib/driver-invoice-print-override.ts` | kept-#112 | |
| `features/invoices/lib/invoice-print-settings.ts` | kept-#112 | `parseOwnerInvoicePrintOverride` / `PRINT_OWNER_KEYS` (the demo "fadia owner block" fallback) removed; the org bank account name is never borrowed as issuer. |
| `tests/db/driver-invoice-print-override.test.mjs` | kept-#112 | |
| `tests/unit/driver-invoice-print-override.test.ts` | kept-#112 | |

Also: 00089 + `rollback-00089.sql` deleted (replaced by 00106). Demo's settings "Prints as" owner card (`prints-as-card.tsx`, `owner-print-form.ts`) removed: nothing reads `settings.invoice_print.owners` any more, so the card would save blocks that never print. `owner_tag` columns (00088) and the owner filters/reports stay; 00101 still stamps `invoices.owner_tag`. Tests changed for the rule change: `ui-p0-print-void-drivers.test.ts` (owner print blocks are ignored), `jacobs-org-owner.test.ts` (policy read from 00106; issuer gate admin-only). Script `test:driver-invoice-override-00089` renamed `test:driver-invoice-override-00106`.

## Step 1.4: #111 and #109

`git merge origin/fix/demo-busy-97` and `git merge origin/feat/demo-nav-visuals` merged without conflicts on this branch (the `dashboard-page.tsx` overlap resolved automatically: #111's `AdminQueryGate` busy/loading states and #109's CompactSelect "Jump to" + collapsible rail are both present). Neither adds anything under `supabase/`. #111's removal of its own GO.md did not touch this release's GO.md. PRs #111 and #109 are left open for Engineering.

## Step 2: tree surgery

- `git mv` to `supabase/deferred/maintenance/`: 00073, 00074, 00075, 00078, 00082, 00083, 00098 + rollbacks; tests `maintenance-rpc`, `maintenance-final-lock`, `maintenance-attachment-rpc` (db), `maintenance-isolation` + runner (rls), `migration-00082…`, `migration-00083…` (unit). npm scripts `test:maintenance-rls`, `test:maintenance-rpc`, `test:maintenance-final-lock`, `test:maintenance-attachment-rpc` removed (they need the deferred migrations; see `supabase/deferred/README.md`).
- `git mv` to `supabase/deferred/jacobs/`: 00090, 00091, 00092, rollback-00090/00091, `archive-source-orgs-jacobs.sql` + `rollback-archive-source-orgs.sql`, `rollback-jacobs-org-copy.sql`, `jacobs-org-copy.test.mjs`. npm script `test:jacobs-org-copy` removed.
- Deleted: 00100 + `rollback-00100.sql` + `migration-00100-trip-price-guard.test.ts` (superseded by live 00104/00105, same trigger body). 00089 was deleted in step 1.3.
- `tsconfig.json` and `eslint.config.mjs` exclude `supabase/deferred/`.
- `tests/unit/migration-00080-mask-trip-prices-rpc.test.ts`: file regex `^\d{5}_` -> `^\d{5}[a-z]?_` (accepts 00076a). Other runners use `^\d+.*\.sql` or `ls | sort`, which already accept it and sort 00076a between 00076 and 00077.
- Maintenance reads outside `/maintenance`: only `services/dashboard.service.ts` (`workshop_bills` monthly costs). Platform owners bypass entitlements on the client, so on live this would hit a missing table: a missing relation (42P01 / PGRST205) now returns no chart instead of breaking the dashboard (unit-tested). Odometer capture unchanged.

## Step 3: entitlements and owner columns

- `00076a_goops_entitlements.sql` (git mv from demo 00076): key check widened to include maintenance + passengers; `org_entitled_modules` fail-open excludes portal/passengers/maintenance; portal removed from Starter/Growth/Scale; Starter gets billing. Growth and Scale do NOT get maintenance. `rollback-00076a.sql` restores the pre-release LIVE state (00016 key list, 00060 fail-open body, Starter without billing, portal back) and refuses while maintenance plan rows exist.
- `deferred/maintenance/00076b_goops_entitlements_maintenance.sql` + rollback: only the Growth/Scale maintenance rows. Not applied in release 1 (needs a Yaseen-Org-only plan first).
- `00088_owner_and_audit_columns.sql`: every `workshop_bills` statement removed (column, index, audit trigger) and wrapped in `begin;/commit;`; those statements are in `deferred/maintenance/00088b_workshop_bills_audit.sql` + rollback. `rollback-00088.sql` no longer references workshop_bills. Verified: applies on a fresh DB without workshop_bills.
- Tests: `tests/db/migration-00076a-goops-entitlements.test.mjs` (renamed; npm `test:migration-00076a`): no plan has maintenance, Fadia-shaped org (no subscription) gets the fail-open set only, rollback shape. `tests/unit/maintenance-layout-guard.test.ts`: `/maintenance` -> `/app/no-access` for Starter/Growth/Scale rows. `e2e/goops-entitlements.spec.ts`: `/maintenance` -> no-access on the core-only fixture.

## Step 4: 00097 rebased onto 00105 (as 00097 + 00111)

- `00097_void_release_trip_ids.sql`: keeps `invoice_lines.voided_trip_id`, the trigger function `invoices_release_trip_ids_on_void` + trigger, and the backfill of existing void invoices. It no longer touches `sync_staff_trip_invoice_line` and no longer ends with `grant execute … to authenticated` (trap 1).
- NEW `00111_invoice_sync_skip_void.sql`: `sync_staff_trip_invoice_line` = the live 00105 body byte-for-byte (inner auth check) plus the single line `and i.status <> 'void'`, ending with 00105's revoke/grant block (service_role only). **Why a new number instead of 00097:** live 00105 sorts after 00097, so in the fresh numeric order 00105 would overwrite a 00097 body and the fresh and live end states would differ. 00111 runs after 00105 in both orders. (Open question 1.)
- `rollback-00111.sql` = the exact 00105 body + grants (pre-release live state), not the 00070 body. `rollback-00097.sql` no longer restores the sync function.
- Tests: `tests/db/void-regenerate-00097.test.mjs` (void releases trips; regenerate bills the same trips to the cent; a void invoice's week is skipped by sync; `has_function_privilege` false for authenticated/anon, true for service_role; signed-in admin gets "permission denied"; a caller with no role is rejected by the auth check). `tests/unit/void-regenerate-00097.test.ts` (00111 = 00105 + one line; rollback = 00105).
- Local harness: `scripts/local-db/bootstrap-native.sh` re-revokes `sync_staff_trip_invoice_line` after its 00052 re-apply (that re-apply grants every SECURITY DEFINER function to authenticated; hosted Supabase does not do this).
- Client check: no direct `invoices` / `invoice_lines` UPDATE/INSERT/DELETE by a signed-in user anywhere in `services/`, `features/`, `app/api/`, `lib/`; invoice mutations go through `set_invoice_status`, `update_draft_invoice_line`, `update_invoice_line_area` and the generator RPCs. Nothing to reroute for 00099.
