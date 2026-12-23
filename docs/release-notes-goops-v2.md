# GoOps v2 release (demo): release notes, non-UI phase + polish pass (Pass A) + Pass B

Branch `release/goops-v2` (from `demo` @ 490b8da). PR target `demo`. Nothing in this branch has been applied to any remote database.

## Release summary (read this first)

### Migrations in this release (one line each)
| File | What it does | Rollback |
|---|---|---|
| `00076a_goops_entitlements` | Entitlement key list + fail-open set; portal off all plans; Starter gets billing; maintenance plan rows are in 00076b | `rollback-00076a.sql` |
| `00088_owner_and_audit_columns` | `owner_tag` (drivers, vehicles, invoices) + `updated_by` audit stamping; workshop_bills audit is in 00088b | `rollback-00088.sql` |
| `00097_void_release_trip_ids` | Voiding an invoice moves its trip ids to `voided_trip_id` so the week can be regenerated; backfills existing voids | `rollback-00097.sql` |
| `00099_security_privilege_and_billing` | No self-granted platform owner; platform_owner not assignable; no direct invoice UPDATE; subscriptions SELECT admin/owner only (unchanged from demo) | `rollback-00099.sql` |
| `00101_period_invoice_owner_stamp` | Period invoice stamps the owner (unchanged) | `rollback-00101.sql` |
| `00106_driver_invoice_print_override` | Per-driver invoice letterhead/banking override table + RPC (unchanged from main/#112) | `rollback-00106.sql` |
| `00107_fuel_slips` | Fuel slip photo (optional at the DB, private bucket), slip amount is the record, admin review RPC, checklist, price audit; weekly fuel invoice service_role only | `rollback-00107.sql` (00103/00087 bodies) |
| `00108_period_invoice_fuel_skip_unpriced` | Period invoice skips fill-ups with no amount (no R0 line) | `rollback-00108.sql` (00101 body) |
| `00109_employees_select_restrict` | employees SELECT: ops roles, self, scoped company manager, drivers only for their passengers | `rollback-00109.sql` (00057 policy) |
| `00115_employees_admin_manager_only` | **Passengers are admin + manager only (Yaseen, 21:28):** employees SELECT/INSERT/UPDATE/DELETE drop dispatcher and supervisor (self, scoped company manager and assigned driver unchanged). Adds `staff_passenger_directory(org)` / `staff_passenger_count(org)` (SECURITY DEFINER, `search_path = ''`): id, name, company only, for admin/manager/dispatcher/supervisor, so Attendance and the trip passengers dialog keep showing names | `rollback-00115.sql` (00109 policy + 00002/00001 write policies) |
| `00110_attendance_events_restrict` | attendance_events SELECT: drivers see only rows they recorded | `rollback-00110.sql` (00057 policy) |
| `00111_invoice_sync_skip_void` | 00105 sync body + skip void weekly invoices; service_role only | `rollback-00111.sql` (00105 body) |
| `00112_gps_ingest_geofence_switch` | `ingest_gps_points(..., p_detect_geofences default true)`; app passes false while geofences are hidden | `rollback-00112.sql` (00021 body) |
| `00073_maintenance_schema` | Suppliers, categories, workshop bills + lines, RLS (admin/manager read; no client writes) | `rollback-00073.sql` |
| `00074_maintenance_rpcs` | Audited write RPCs (service role) | `rollback-00074.sql` |
| `00075_maintenance_storage` | Private `workshop-bills` bucket + attachment RPC | `rollback-00075.sql` (refuses while the bucket has files) |
| `00078_delete_workshop_bill` | Soft delete of draft bills | `rollback-00078.sql` |
| `00082_delete_workshop_bill_supplier_audit` | Supplier name in the delete audit | `rollback-00082.sql` |
| `00083_workshop_bill_final_lock` | Approved ("Final") bills are locked at the DB | `rollback-00083.sql` |
| `00098_maintenance_intervals` | Service intervals table, **no defaults seeded** | `rollback-00098.sql` |
| `00113_maintenance_intervals_entitlement` | `maintenance_intervals` policies also require the maintenance plan entitlement (new `maintenance_org_entitled()` helper); platform owner bypasses | `rollback-00113.sql` |
| `00114_maintenance_interval_guard_search_path` | `guard_maintenance_interval_same_org` redefined with `search_path = ''` | `rollback-00114.sql` |
| `00116_maintenance_org_entitled_member_gate` | `maintenance_org_entitled()` answers only for the platform owner or a member of that org (no cross-org probing); apply after 00113 | `rollback-00116.sql` (00113 body) |
| `00088b_workshop_bills_audit` | `workshop_bills.updated_by` + audit trigger (split out of 00088) | `rollback-00088b.sql` |
| `00076b_goops_entitlements_maintenance` | `maintenance` on Growth and Scale (not Starter) | `rollback-00076b.sql` |

Deferred, not in any bootstrap: `supabase/deferred/jacobs/` (00090-00092 + org copy), `supabase/deferred/fuel-rates/` (00093-00095: superseded by the slip-amount decision, GO.md 10.8).

### Live apply order (singly, backup first)
00099 -> 00106 -> 00076a -> 00088 -> 00097 -> 00101 -> 00107 -> 00108 -> 00109 -> 00110 -> 00111 -> 00112 -> 00115 -> **00073 -> 00074 -> 00075 -> 00078 -> 00082 -> 00083 -> 00098 -> 00113 -> 00114 -> 00116 -> 00088b -> 00076b** (Pass B: maintenance, after 00112; 00115 needs 00109)

Maintenance keeps its original numbers (no renumbering): both the fresh numeric order and the live order above pass with 0 catalog differences after the reverse chain, on both baselines. On live, 00073-00098 sort BEFORE 00103-00106 numerically but are applied AFTER them, so **apply by hand, singly, in the order above** (do not use `supabase db push`, which refuses out-of-order files without `--include-all`). On a database that already has 00099/00106, skip both. 00088b needs 00088 and 00073; 00076b needs 00076a and the whole maintenance schema.

This replaces the order in GO.md section 2 (00093/00094/00095 are deferred; 00110, 00111 and 00112 are new). Both this order (`scripts/local-db/run-release-live-shaped.sh`) and the fresh numeric order (`scripts/local-db/run-release-fresh.sh`) pass locally (step 8).

### Rollback runbook (new files, reverse of the apply order)
**Order with the app:** deploy: 00115 -> app. Roll back: app -> `rollback-00115`. (Deploy trap 8.)

`rollback-00076b` -> `rollback-00088b` -> **`rollback-00116` -> `rollback-00114` -> `rollback-00113`** -> `rollback-00098` -> ... -> **`rollback-00115`** (before `rollback-00109`) -> `rollback-00112` ... Each file is a manual script, not part of the migration chain. `rollback-00116` restores the 00113 helper body; `rollback-00113` restores the 00098 role-only policies and drops the helper; `rollback-00115` restores dispatcher/supervisor access to passenger rows and drops the two staff functions.

### Passengers decision (21:28): who loses what
Dispatcher and supervisor no longer have `employees:view` / `employees:manage`: no Passengers page or nav link (404), no direct read or write of the `employees` table. Still working for them, through `staff_passenger_directory` (names and company only, no phone, email or address): the Attendance event list (passenger names), the QR-issue and manual-boarding pickers, the trip passengers dialog (names and company), and the Dashboard passenger count. The Dispatch board only counts seats and is unaffected. Not available to them any more: passenger phone, email, home address and coordinates anywhere. Drivers are unchanged (only passengers on their own assigned trips) and gain nothing.

### Deploy traps
1. **00107 and the app are ONE window.** `log_fuel_fillup` has 12 parameters (no overload), so old app code must not run against 00107 and vice versa. The slip photo is optional at the DB (Product, 9 Dec): the driver and admin forms still send a null path and that saves (Open question 3).
2. **00112 and the app:** the app falls back to the 2-arg ingest call while 00112 is not applied, so either order works. Geofence events stop only once both are deployed.
3. **00106 must not be applied on goops-demo** (demo 00089 created the same objects); the demo DB history is reset by Engineering.
4. 00079 is byte-identical to main; never re-run it after 00084.
5. 00111 must run after 00105 (it does in both orders); never grant `sync_staff_trip_invoice_line` to authenticated.
6. Rollbacks restore the PRE-release live state (00103, 00105, 00057, 00021 bodies), not older versions.
7. 00099 and 00106 have no `begin;/commit;` (kept byte-identical, Open question 2): apply each in its own transaction by hand.

8. **00115 and the app (Passengers):** apply 00115 BEFORE deploying the app, and roll the app back BEFORE running `rollback-00115`. If the order is wrong the app does not break: `countPassengers` and `listPassengerDirectory` fall back to reading `employees` directly when `staff_passenger_count` / `staff_passenger_directory` are missing (PGRST202 / 42883), so the dashboard count and the QR / manual-boarding pickers keep working. But with the app ahead of 00115, dispatchers and supervisors still read passenger contact data through the table until 00115 is applied, and with `rollback-00115` run under the new app they regain it. Keep the order so the decision (admin + manager only) is never half applied.

### Not ported (demo-only, must never reach live)
The role switcher (a87b44c), the demo bar, `app/api/demo/switch`, `lib/demo/accounts.ts`, and (Pass B) the demo plan switcher (`app/api/demo/plan`, `components/demo/plan-switcher*.tsx`, `lib/demo/plans.ts`). All are behind `isDemoEnabled()` (DEMO_MODE=true AND the demo Supabase ref): on live the UI renders nothing and the API returns 404 with zero DB access (unit-tested).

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

- *(Superseded in Pass B: maintenance is back in `supabase/migrations/`.)* `git mv` to `supabase/deferred/maintenance/`: 00073, 00074, 00075, 00078, 00082, 00083, 00098 + rollbacks; tests `maintenance-rpc`, `maintenance-final-lock`, `maintenance-attachment-rpc` (db), `maintenance-isolation` + runner (rls), `migration-00082…`, `migration-00083…` (unit). npm scripts `test:maintenance-rls`, `test:maintenance-rpc`, `test:maintenance-final-lock`, `test:maintenance-attachment-rpc` removed (they need the deferred migrations; see `supabase/deferred/README.md`).
- `git mv` to `supabase/deferred/jacobs/`: 00090, 00091, 00092, rollback-00090/00091, `archive-source-orgs-jacobs.sql` + `rollback-archive-source-orgs.sql`, `rollback-jacobs-org-copy.sql`, `jacobs-org-copy.test.mjs`. npm script `test:jacobs-org-copy` removed.
- Deleted: 00100 + `rollback-00100.sql` + `migration-00100-trip-price-guard.test.ts` (superseded by live 00104/00105, same trigger body). 00089 was deleted in step 1.3.
- `tsconfig.json` and `eslint.config.mjs` exclude `supabase/deferred/`.
- `tests/unit/migration-00080-mask-trip-prices-rpc.test.ts`: file regex `^\d{5}_` -> `^\d{5}[a-z]?_` (accepts 00076a). Other runners use `^\d+.*\.sql` or `ls | sort`, which already accept it and sort 00076a between 00076 and 00077.
- Maintenance reads outside `/maintenance`: only `services/dashboard.service.ts` (`workshop_bills` monthly costs). Platform owners bypass entitlements on the client, so on live this would hit a missing table: a missing relation (42P01 / PGRST205) now returns no chart instead of breaking the dashboard (unit-tested). Odometer capture unchanged.

## Step 3: entitlements and owner columns

- `00076a_goops_entitlements.sql` (git mv from demo 00076): key check widened to include maintenance + passengers; `org_entitled_modules` fail-open excludes portal/passengers/maintenance; portal removed from Starter/Growth/Scale; Starter gets billing. Growth and Scale do NOT get maintenance. `rollback-00076a.sql` restores the pre-release LIVE state (00016 key list, 00060 fail-open body, Starter without billing, portal back) and refuses while maintenance plan rows exist.
- *(Superseded in Pass B: maintenance is back in `supabase/migrations/`.)* `deferred/maintenance/00076b_goops_entitlements_maintenance.sql` + rollback: only the Growth/Scale maintenance rows. Not applied in release 1 (needs a Yaseen-Org-only plan first).
- *(Superseded in Pass B: maintenance is back in `supabase/migrations/`.)* `00088_owner_and_audit_columns.sql`: every `workshop_bills` statement removed (column, index, audit trigger) and wrapped in `begin;/commit;`; those statements are in `deferred/maintenance/00088b_workshop_bills_audit.sql` + rollback. `rollback-00088.sql` no longer references workshop_bills. Verified: applies on a fresh DB without workshop_bills.
- Tests: `tests/db/migration-00076a-goops-entitlements.test.mjs` (renamed; npm `test:migration-00076a`): no plan has maintenance, Fadia-shaped org (no subscription) gets the fail-open set only, rollback shape. `tests/unit/maintenance-layout-guard.test.ts`: `/maintenance` -> `/app/no-access` for Starter/Growth/Scale rows. `e2e/goops-entitlements.spec.ts`: `/maintenance` -> no-access on the core-only fixture.

## Step 4: 00097 rebased onto 00105 (as 00097 + 00111)

- `00097_void_release_trip_ids.sql`: keeps `invoice_lines.voided_trip_id`, the trigger function `invoices_release_trip_ids_on_void` + trigger, and the backfill of existing void invoices. It no longer touches `sync_staff_trip_invoice_line` and no longer ends with `grant execute … to authenticated` (trap 1).
- NEW `00111_invoice_sync_skip_void.sql`: `sync_staff_trip_invoice_line` = the live 00105 body byte-for-byte (inner auth check) plus the single line `and i.status <> 'void'`, ending with 00105's revoke/grant block (service_role only). **Why a new number instead of 00097:** live 00105 sorts after 00097, so in the fresh numeric order 00105 would overwrite a 00097 body and the fresh and live end states would differ. 00111 runs after 00105 in both orders. (Open question 1.)
- `rollback-00111.sql` = the exact 00105 body + grants (pre-release live state), not the 00070 body. `rollback-00097.sql` no longer restores the sync function.
- Tests: `tests/db/void-regenerate-00097.test.mjs` (void releases trips; regenerate bills the same trips to the cent; a void invoice's week is skipped by sync; `has_function_privilege` false for authenticated/anon, true for service_role; signed-in admin gets "permission denied"; a caller with no role is rejected by the auth check). `tests/unit/void-regenerate-00097.test.ts` (00111 = 00105 + one line; rollback = 00105).
- Local harness: `scripts/local-db/bootstrap-native.sh` re-revokes `sync_staff_trip_invoice_line` after its 00052 re-apply (that re-apply grants every SECURITY DEFINER function to authenticated; hosted Supabase does not do this).
- Client check: no direct `invoices` / `invoice_lines` UPDATE/INSERT/DELETE by a signed-in user anywhere in `services/`, `features/`, `app/api/`, `lib/`; invoice mutations go through `set_invoice_status`, `update_draft_invoice_line`, `update_invoice_line_area` and the generator RPCs. Nothing to reroute for 00099.

## Step 5: fuel (slip amounts, GO.md section 10 items 6, 8 and 9)

The fuel model follows Product's last word (10.8 and 10.9), which overrides GO.md 5.1–5.6 and items 2, 3, 6 and 7 where they differ.

**Deferred (not in this release).** Demo 00093 (fuel rate table), 00094 (price lock from the rate table) and 00095 (backfill / "Price unpriced fill-ups") were moved with their rollbacks to `supabase/deferred/fuel-rates/`. The DMRE cron also moved there: the route, `lib/fuel/dmpr.ts`, the cron entry in `vercel.json` and the bearer path in `lib/auth/cron-public-paths.ts`. So did the fuel-prices service, the prices panel, the vehicle fuel history panel and their tests. `region` was removed from the fill-up columns and from `lib/fuel/fuel-types.ts`.

**`00107_fuel_slips.sql`** (new; `rollback-00107.sql` restores the live 00103 bodies, the 00087 weekly body and the 00007 grant):
- Columns: `fuel_type`, `price_source` ('slip' | 'legacy'), `priced_at`, `slip_photo_path`, `slip_litres`, `slip_price_per_litre`, `slip_total`, `slip_read_source` ('manual' | 'ai'), `slip_read_at`, `reviewed_at`, `reviewed_by`, and a generated `price_status`. Only `fuel_type` is granted to authenticated. Rows that already carried money are backfilled as `price_source = 'legacy'` and bill unchanged.
- Private bucket `fuel-slips` (10 MB, images). Path `<org>/<uploader uid>/<file>`. The uploader and admins (platform owner, organisation_admin, manager) can read. Insert is allowed into your own folder only. No update or delete through the API.
- `log_fuel_fillup` (10 → 12 params, the old signature is dropped, no overload):
  - the slip photo is OPTIONAL (Product, 9 Dec): no path saves a `needs_price` fill-up that shows on the checklist as `no_slip_photo`; a path that is given must already exist in the bucket under the caller's own uid;
  - a non-finance price gives the error "Only an admin or manager can record a fuel price";
  - a finance price is ignored and audited as `price_arg_ignored`;
  - money is masked for non-finance callers.
- `admin_review_fuel_fillup` (finance only):
  - confirms or corrects litres, fuel type and slip date; a corrected slip date keeps the SAST time of day;
  - enters the slip price per litre and/or the slip total. With the total only, price per litre = round(total / litres, 4); with the price only, total = round(litres × price, 2);
  - correcting litres on a priced row requires the amount again;
  - refused once the fill-up is on a non-void invoice.
- Audit trail `fuel_fillup_price_events` is append-only, readable by finance only, and written once per event: `logged`, `price_arg_ignored`, `priced`, `reviewed`, `corrected`.
- Guard trigger: clients cannot write money, slip or review columns. Invoiced rows are locked for money, litres, date, company and fuel type.
- Checklist `list_unpriced_fuel_fillups` (finance only, no money). Reasons: `awaiting_slip_amount`, `no_slip_photo`, `awaiting_review`. Invoiced rows are excluded.
- `count_unpriced_fuel_fillups(org, company, period_start, period_end)` (finance only, count only) feeds the period-invoice warning.
- `generate_weekly_fuel_invoice`:
  - skips fill-ups with no amount and creates nothing when no fill-up in the week has one; no R0 lines;
  - EXECUTE revoked from authenticated (service_role only, GO.md 10.9.2). Not otherwise fixed;
  - a SQL comment records that its existing-invoice check does not exclude driver invoices;
  - who and what it bills is unchanged.
- `list_fuel_fillup_amounts`: same 00103 rules, plus the slip and review fields.

**`00108_period_invoice_fuel_skip_unpriced.sql`** (new; `rollback-00108.sql` restores the exact 00101 body). The diff against 00101 has three changes and nothing else:
1. Fill-ups with no amount are skipped. The invoice is still created.
2. Line amount = `coalesce(total_amount, round(litres × unit_price, 2))`, with no `else 0`.
3. Unit price = `coalesce(unit_price, round(total / litres, 4))`, with no `coalesce(…, 0)`.

Owner stamp, auth, search_path and the `issued` status are untouched.

**App (no new screens):**
- `services/fuel-fillups.service.ts`:
  - safe column list without `region` or money;
  - `logFuelFillup` sends `p_fuel_type` and `p_slip_photo_path`;
  - new `uploadFuelSlip`, `fuelSlipPath`, `reviewFuelFillup` and `listUnpricedFuelFillups`.
- `services/invoices.service.ts`:
  - new `countUnpricedFuelFillups` (returns 0 if the RPC is missing, so generation is never blocked by it);
  - `generateWeeklyFuelInvoice` removed (service_role only; it had no callers).
- The existing period-invoice form shows the Product warning before generating: "N fill-ups this period have no slip amount and won't be on this invoice", with a link to `/fuel`, plus **Generate anyway** and **Cancel** buttons. This is the one UI change in this step; Product asked for it explicitly (10.9.1).
- The fuel page loses the rate panels and keeps the Needs-price badge and count.
- New `lib/finance/fuel-vs-income-access.ts`: `FUEL_VS_INCOME_ROLES = ["organisation_admin"]` plus the platform owner (10.9.3). Adding manager is a one-line change. No chart (10.9.5).
- New `lib/trips/open-assignment.ts`: a trip's driver comes from the open `trip_assignments` row (10.9.4).

**Allowlist and harness:**
- `scripts/db/00060-client-rpc-allowlist.mjs`:
  - removed: `list_fuel_prices`, `confirm_fuel_prices`, `upsert_org_fuel_price`, `backfill_unpriced_fuel_fillups`, `generate_weekly_fuel_invoice`;
  - added: `admin_review_fuel_fillup`, `list_unpriced_fuel_fillups`, `count_unpriced_fuel_fillups`, `fuel_slip_path_allowed`.
- `bootstrap-native.sh` re-revokes the 00107 internals and the weekly fuel invoice after its 00052 re-apply (local harness only).

**Tests:**
- `tests/db/fuel-option-b.test.mjs` (`npm run test:fuel-option-b`, 103 checks) covers:
  - the slip is required, path rules, and own-or-admin read of the private bucket;
  - non-finance price errors; finance price ignored and audited;
  - drivers get no money from the RPC return, list RPC, REST columns or the audit table;
  - checklist reasons and roles;
  - the weekly invoice: not executable by authenticated, nothing created when no amount, skips unpriced, re-run gives no duplicate;
  - total-only and price-only math to the cent; slip-date correction; audit once per event, append-only;
  - invoiced rows locked;
  - period invoice: warning count and roles, skips unpriced, still created, no R0 line, re-run gives the same invoice;
  - legacy priced rows bill unchanged;
  - rollback 00108 → 00107, re-apply, and 00107 applied twice.
- Unit tests: `period-invoice-fuel-skip-warning.test.tsx`, `count-unpriced-fuel.test.ts`, `fuel-vs-income-access.test.ts`.
- Tests changed because their rule was deliberately changed:
  - `migration-00086-fuel-cost` (00107 carries the driver rule; `region` dropped);
  - `fuel-report-cost-guard` (no rate panels);
  - `driver-fuel-no-unit-price` and `fuel-pricing` (rate table dropped);
  - `migration-00103-00105-price-blockers` (allowed demo numbers 00088/00097/00099/00101);
  - `finance-select-00081`: it replays and rolls back the live chain 00081–00105, so it now bootstraps without 00107/00108, which `fuel-option-b` covers. Its "manager can update invoices" check is now "manager updates 0 invoices directly", because demo 00099 (shipping) removed direct invoice UPDATE.

## Step 6: 00101 owner stamp

`00101_period_invoice_owner_stamp.sql` is unchanged. `tests/rls/period_invoice_owner_stamp_checks.sql` was run against a fresh full bootstrap (00101 then 00108 on top) and all 12 checks pass:
- shared owner stamped, mixed owners null, a null owner among drivers gives null, no trips gives null;
- `driver_id` stays null;
- a re-run returns the same id and tag.

The file is not wired into an npm script; run it with `psql -v ON_ERROR_STOP=1 -d workops_audit -f tests/rls/period_invoice_owner_stamp_checks.sql`.

## Step 7: hide package and RLS checks

### 7.1/7.2 Hidden routes (one config)
- `lib/hidden-routes.ts` (client-safe) is the only list. Hidden: /areas, /sites, /pickup-points, /routes, /schedules, /dispatch, /geofences, /attendance, /payroll, /pay-rates, /employees, /white-label (still visible to the platform owner), the company portal (/company), the passenger portal (/employee) and /passengers.
- Each hidden segment layout calls `guardHiddenRoute` (`lib/auth/hidden-route-guard.ts`) before any other guard: no session goes to /login, everyone else goes to /app/no-access. The existing module guards stay behind it, untouched.
- The same config filters the sidebar (`isNavItemVisible`, `app-sidebar.tsx`), the dashboard quick links and browse groups, and the report kinds (the attendance boardings report; the payroll report is hidden while /payroll is).
- Hiding is not access control: no service, RPC or entitlement key changed. Rollback = empty `HIDDEN_ROUTES` and set `HIDDEN_MODULE_JOBS_ENABLED = true`.
- Kept and reachable: dashboard, invoices, rate cards, route prices, companies, trips, staff transport, drivers, vehicles, compliance, fuel, reports, and the GPS ingest API (`tests/unit/hidden-routes.test.ts`, 57 checks).

### 7.3 RLS
- **00109 `employees_select`** (only that policy; INSERT/UPDATE/DELETE unchanged). SELECT for platform owner; organisation_admin, manager, dispatcher, supervisor (same company scoping as before); the employee themself; the company manager for companies they can see; a driver only for passengers on trips currently assigned to them (new SECURITY DEFINER helper `driver_can_see_employee`, so the policy does not read `trip_passengers` under RLS). Before, every member, drivers and passengers included, read every employee in scope. Rollback restores the exact 00057 policy and drops the helper.
- **00110 `attendance_events_select`** (addendum 10.5). Drivers see only rows they recorded (`recorded_by = auth.uid()`; the table has no driver column). Admin, manager, dispatcher, supervisor see all; company manager scoped; employee own rows: all unchanged. Rollback restores the exact 00057 policy.
- `tests/db/employees-attendance-rls.test.mjs` (79 checks): per-role matrix for both tables (admin, manager, dispatcher, supervisor, assigned driver, driver with a released assignment, employee, scoped company manager, other-org admin); the trip_passengers → employees embed used by the driver trips page, the manager passengers dialog and the dispatch board; rollback to the exact pre-release text and the pre-release visibility; double re-apply. Staff waybill billing and driver trip privacy suites re-run green with 00109/00110 applied.

### 7.4 Jobs of hidden modules off
- Notification types enqueued by hidden modules (enumerated from the migrations): `attendance.qr_issued`, `attendance.boarded` (00008/00015), `geofence.transition` (00009/00021). Dispatch (00019) enqueues none. The processor (`app/api/notifications/process/route.ts`) no longer picks up rows whose template key starts with `attendance.`, `geofence.` or `dispatch.`; they stay pending and untouched, so turning the module back on sends them.
- **00112 (new)** `ingest_gps_points` gains `p_detect_geofences boolean default true`; the geofence loop (events + alert email) runs only when it is true. Body otherwise byte-identical to 00021; the 2-arg function is dropped (no PostgREST overload). The app passes `HIDDEN_MODULE_JOBS_ENABLED` (false) through `lib/gps/ingest.ts` and falls back to the 2-arg call while 00112 is not applied. GPS points and last positions are stored as before. `tests/db/gps-ingest-00112.test.mjs` (12 checks) and `tests/unit/hidden-module-jobs.test.ts`.

### Tests changed because the rule changed
- `tests/unit/module-guard-layouts.test.ts`: mocks the hide config off to keep testing the module guards behind it; /employees now reaches no-access/404 without the hide package (its page was always 404).
- `tests/unit/finance-nav-guard.test.ts`: /pay-rates and /payroll are hidden for every role; the attendance report kind is gone; managers get `hidePayroll` true.
- `tests/unit/notification-process-resend.test.ts`, `tests/unit/compliance-cron-auth.test.ts`: the supabase mock chain gained `.or()` (the processor's new hidden-type filter). Assertions unchanged.

## Step 8: fresh-DB run and live-shaped run (local throwaway Postgres only)

Nothing was applied to goops-demo (afeeqbcwwpquqjeowksa), live or any other remote database: GO.md forbids it and this session has no database connector. The "demo gate" is these two local runs; Engineering applies to goops-demo after review.

**`scripts/local-db/run-release-fresh.sh`** (`npm run test:release-fresh`): empty DB, stubs, every file in `supabase/migrations/` in numeric order with ON_ERROR_STOP (89 of 89), then the release DB tests. Result: all PASS.

| Test | Result |
|---|---|
| fresh bootstrap, 89/89 migrations, all 12 release migrations applied | PASS |
| test:fuel-option-b (108) · test:void-regenerate-00097 (49) · test:migration-00076a (47) · test:finance-00081 (282) | PASS |
| test:driver-invoice-override-00106 (43) · test:staff-waybill-billing (12) · test:employees-attendance-rls (79) · test:gps-ingest-00112 (12) | PASS |
| test:driver-trip-privacy-rls (33) · test:company-portal-rls (110) | PASS |

**`scripts/local-db/run-release-live-shaped.sh`** (`npm run test:release-live-shaped`), 77 checks, all PASS:
- Baseline = main c9d4db2, pinned (no 00099, no 00106; see Open question 20): its 77 migration files taken with `git show`, plus the live index drift script. Default privileges mimic hosted Supabase (new tables and functions granted to anon, authenticated, service_role), so revokes behave as on live.
- Seed `tests/db/fixtures/live-shaped-seed.sql` (fake data only): 3 orgs (Starter, Growth, no subscription), 13 profiles (owner, 3 admins, manager, 5 drivers, 2 employees, company manager), a driver-week invoice (print override candidate), 4 legacy priced fill-ups, 3 unpriced driver-style fill-ups with no slip, a void invoice still holding its 15 trips, an issued and a draft invoice, 45 completed staff trips.
- Snapshot: money fingerprint (every invoice total, line amount and fuel amount), the week-C period invoice generated in a rolled-back transaction (R12,031.91: 15 trips × R450 + 4 fill-ups), catalog fingerprint (`scripts/local-db/catalog-fingerprint.sql`: function bodies and ACLs, relations, columns and column ACLs, policies, triggers, indexes, constraints, enums, buckets).
- Live order, singly. After EVERY migration: no money change, and `sync_staff_trip_invoice_line` still service_role only. Plus: 00097 releases the void invoice's 15 trips and week A then regenerates to R6,750.00 (blocked at baseline by the unique trip index); 00107 marks the 4 legacy fill-ups `legacy` with money unchanged; 00108 and the end state regenerate week C to the cent of the pre-release snapshot; 00109 leaves a driver with no assigned passengers seeing 0 employees.
- Pre-release unpriced driver fill-ups (3: no price, `driver_id`/`created_by` the driver, 2 on a vehicle with no company): after the live order they still exist unchanged, are `needs_price` with `reviewed_at` null and no photo, are on the checklist with reason `no_slip_photo`, no R0 fuel line exists anywhere (the baseline period invoice for their week bills an R0 line; after 00108 it bills none), the 4 legacy priced rows are unchanged, and a NEW `log_fuel_fillup` with no photo succeeds (also at the end state).
- Reverse chain (12 rollbacks, reverse order): all apply; the catalog fingerprint equals the baseline exactly (0 differences, so no intended-difference list is needed); no money change; week C still matches the snapshot.

## Open questions

1. **00111 instead of editing 00097.** Live 00105 sorts after demo 00097, so the void skip moved to a new migration 00111 that runs after 00105 in both the fresh and the live order (step 4).
2. **00099 and 00106 `begin;/commit;`.** Update (polish pass 4.1): 00099 is now main's live fast-lane file, which is wrapped in `begin;/commit;`. 00106 is byte-identical to main. Closed for 00099; 00106 stays as on main.
3. **Slip photo optional at the DB (Product, 9 Dec; replaces "required").** `log_fuel_fillup` accepts a fill-up with no photo for drivers and admins; no constraint or trigger requires one. It saves with `price_status = needs_price` (unless priced), no R0 price, and appears on `list_unpriced_fuel_fillups` with reason `no_slip_photo`. The driver page still sends `slipPhotoPath: null` and that works. The photo becomes required in the driver FORM only once slip upload ships (phase B). A path that is given is still checked (own folder, uploaded).
4. **Legacy rows.** Fill-ups that had money before this release are `price_source = 'legacy'` and bill unchanged. Unbilled ones with no `reviewed_at` show on the checklist as `awaiting_review`.
5. **Both amounts stored, no tolerance check.** When the admin enters both price per litre and slip total, both are stored as typed; the invoice uses the total. There is no check that litres × price ≈ total.
6. **Unreviewed but priced rows do not hold back invoices.** Only rows with no amount are skipped; `awaiting_review` is checklist-only.
7. **"Admin" for fuel slips** means platform owner, organisation_admin and manager (bucket read, review, checklist, warning count), matching who can generate invoices. Fuel vs income is stricter (organisation_admin and owner, 10.9.3).
8. **Admins can no longer type an amount directly.** The 00107 guard is stricter than live 00104: money is set only through `admin_review_fuel_fillup`.
9. **Skipped fill-ups and an existing period invoice.** A fill-up skipped by a period invoice stays on the checklist. Once it is priced, it is not added to that invoice; it bills on a later invoice only if one covers its date (for example after a void and regenerate).
10. **Weekly fuel invoice is now service_role only and unchanged otherwise** (10.9.2). Its existing-invoice check still matches a driver weekly invoice for the same company and week (SQL comment added; not fixed by instruction).
11. **No API route for invoice generation.** Generation is a client RPC. The period warning is in the existing form; there is no 409 route because nothing refuses any more (10.9.1).
12. **Employees SELECT (GO.md 10.4 vs 7.3), Product to decide.** Addendum 10.4 asks for organisation_admin and owner only. Staff-transport uses `trip_passengers`, but every passenger list embeds `employees` (`services/trip-passengers.service.ts` PASSENGER_SELECT: name, phone, home address, site), read by the manager/dispatcher passengers dialog, the dispatch board, the driver trips page, the employee self pages and the dashboard employee count. Admin-and-owner-only would blank passenger names on the manager Staff-transport screens, so after the STOP and the go-ahead, 00109 implements the GO.md 7.3 rule (managers, dispatchers, supervisors kept; drivers limited to their passengers). Narrowing to admin/owner is a one-line change in 00109 once Product accepts the manager screens losing names.
13. **00110 roles** (status: open, owner: Product to confirm "own rows" = `recorded_by`). GO.md 7.3 said "do not touch attendance_events"; the later addendum 10.5 asks for drivers' own rows, so 00110 follows the addendum. It names drivers only, so dispatcher, supervisor, company manager and employee access is unchanged. "Own rows" for a driver = rows they recorded (`recorded_by`), not every boarding on their trips.
14. **/driver/scan is not hidden** (status: open, owner: Product to confirm). It is the attendance boarding scanner, but a kept page (driver trips) links to it and GO.md 7.1 does not list it.
15. **Company manager and employee hubs land on /app/no-access** because their portals are hidden. No other landing page exists for those roles. **Update (11 Dec):** portal removal is approved (GO-polish-pass section 6; done in Pass B). After it, company manager and employee logins still land on `/app/no-access`; the admin Passengers screen, trip passenger assignment and the driver pickup view stay. Status: closed in Pass B (see below).
16. **00112 is a new migration** (status: open, owner: Engineering to accept) (not in GO.md's list): the geofence events are created inside the ingest RPC, so the app cannot skip them without a DB switch. The default `true` keeps any other 2-arg caller on the old behaviour.
17. **Payroll admin tier** (status: open, owner: Product to confirm). /pay-rates and /payroll are hidden for organisation_admin too (GO.md 7.1 lists them without exception).
18. **Pending hidden-module notifications** (status: open, owner: Engineering to decide before re-enabling modules) stay in the outbox as pending. Engineering may want to cancel them instead before re-enabling the modules.
19. **Live-shaped baseline privileges** (status: open, owner: Engineering; backup + single applies still required). The run uses hosted-style default privileges, not the local test harness's broad grants. It does not reproduce live's real data volume or any live-only manual changes beyond the known index drift. Engineering should still take a backup and apply singly.
20. **main has moved: it carries its own 00099 (#114, `2b6631e`) and 00106 (#112).** Resolved in the polish pass (4.1, 4.2): this branch now takes main's 00099 files byte for byte (migration, rollback, DB test, unit tests; `git diff origin/main` on 00099 and 00106 is empty), so the demo-port wording above no longer applies. The live-shaped run has two modes: default `c9d4db2` (old live, 00099 and 00106 in the live order) and `BASELINE_REF=c613792` (live as of 11 Dec, 00099 and 00106 already applied, not in the live order, never rolled back). Engineering: on any database that already has 00099/00106, skip both.
21. **6 of 13 live vehicles have no company, so their fill-ups save with `company_id` null.** Not a blocker: they are saved, `needs_price`, and listed on the checklist (with no company filter); the period invoice is per company, so they cannot appear on a company's invoice until the vehicle gets a company. Nothing is dropped and nothing is priced R0. Covered by `test:fuel-option-b` and the live-shaped seed (2 pre-release fill-ups on a vehicle with no company).

## Polish pass (Pass A, 11 Dec 2026)

Source: `GO-polish-pass.md`. Pass B is below.

| Section | Change | Commit |
|---|---|---|
| 1 | Driver nav Fuel tab, cherry-picked from #115 (`c613792`) with `-x`; the branch's driver fuel page is kept (tab only links to it, drivers still see no prices). 6-tab bar measured in Chromium with the shell's flex classes: widest label ("Profile", 33px) in a 45px slot at 320px and 57px at 390px, so nothing overlaps or is cut. Full-app screenshots NOT RUN (no seeded auth / Supabase here). | `ddc7d5e` |
| 4.1 | 00099 taken from main (migration, rollback, `tests/db/migration-00099-self-grant.test.mjs`, runner, the 2 extra unit tests) + `npm run test:migration-00099` | `988d1a3` |
| 4.2, 4.4 | `BASELINE_REF=c613792` mode in `run-release-live-shaped.sh`; seed gets one stored fuel invoice line (R1000.00, week B, issued invoice) and a check that it is unchanged. No R0 line added (live has none). | `0c1ddcc` |
| 2.1 | No user-visible "Unassigned" meaning no driver existed except the dashboard tile ("Need a driver", counts planned/assigned trips with no active assignment): renamed "No driver". Added `lib/no-assignee-labels.ts` (`NO_DRIVER_LABEL`, `NO_VEHICLE_LABEL`) for the on-hold report. Owner-tag "Unassigned" untouched. | see git log |
| 2.2 | `StatusBadge`: Active green (light and dark), Inactive, Suspended, Archived, Cancelled red; trip statuses and neutral "pending/invited" unchanged; new `success` badge variant; unit test `tests/unit/status-badge.test.tsx`. Screenshots at 390 and 1440 NOT RUN. | see git log |
| 4.3 | `docs/runbooks/goops-v2-release-rollback.md` | see git log |
| 4.5 | Cosmetic test name: nothing clearly stale among test labels, so no rename. Candidates left alone: file name `fuel-option-b.test.mjs` (renaming it would also change the npm script and run-release-fresh) and a comment in `finance-select-00081.test.mjs` that still says "slip-required". | none |

Open question for Product: the dashboard tile was renamed on the reading that it means trips with no driver. Revert if not wanted. Other `StatusBadge` users (invoice, payroll, attendance, employee booking statuses) go through the same function; none of those statuses is `active/inactive/suspended/archived`, except an employee or passenger record status, which now follows the entity rule.

Live-shaped run results: default mode (`c9d4db2`) 79/79 PASS; `BASELINE_REF=c613792` 71/71 PASS (two fewer migrations applied and rolled back, plus checks for the new seed line).

## DB test status (local throwaway Postgres, after step 7)

The same suite as after step 5 plus `test:employees-attendance-rls` and `test:gps-ingest-00112`, on a fresh bootstrap with 00109, 00110 and 00112 applied: 19 green. Same pre-existing failures as at the base commit: `test:migration-00055` (`ensure_trip_assignment_vehicle` granted to authenticated), `test:compliance-phase2` (S2 storage check), `test:rollback-00061-00067` (re-runs 00070 without the 00062 column). `test:compliance-rls` NOT RUN (hard-coded `/workspace` paths).

## DB test status (local throwaway Postgres, after step 5)

Green (17): `test:migration-00052`, `test:pr-a-waybill`, `test:staff-waybill-billing`, `test:rls`, `test:admin-capture-rls`, `test:compliance-auth-boundary`, `test:company-portal-rls`, `test:driver-trip-privacy-rls`, `test:driver-self-entry`, `test:driver-invoice-override-00106`, `test:driver-trip-audit`, `test:driver-trip-admin-enforcement`, `test:rate-card-00069`, `test:void-regenerate-00097`, `test:migration-00076a`, `test:fuel-option-b`, `test:finance-00081`.

Not green, and NOT caused by this release (each fails identically at the step 4 commit, run in a separate worktree with the old 00093–00095 skip):
- `test:migration-00055`: 49/50. `ensure_trip_assignment_vehicle` is executable by authenticated in this harness mode (`WORKOPS_SKIP_MIGRATION_PREFIX=00055` skips the 00052 re-apply). The function comes from live migrations only (00059/00060/00064/00080).
- `test:compliance-phase2`: S2 "Org B admin cannot read Org A object" fails. The local storage stub never enables RLS on `storage.objects` (hosted Supabase does).
- `test:rollback-00061-00067`: its "main-at-00060" reference build fails at 00070 (`invoice_lines.price_overridden` missing). Harness issue.

NOT RUN:
- `test:compliance-rls`: `tests/rls/compliance-pr36.test.mjs` hard-codes `/workspace/...` paths, which don't exist in this container.
- e2e (Playwright): needs a running app with seeded auth; not run.

## Pass B (11 Dec 2026)

Source: `GO-pass-b.md`. Local throwaway Postgres only; nothing applied to any remote database.

### 1. Maintenance is back in Release 1
- 00073, 00074, 00075, 00078, 00082, 00083, 00098, 00088b, 00076b and their rollbacks moved from `supabase/deferred/maintenance/` back into `supabase/migrations/` and `supabase/rollback-*.sql` (`git mv`, history kept). Original numbers kept. 00073, 00074, 00075 and 00098 were wrapped in `begin;/commit;`; every restored file carries `-- Not applied to any remote database.`.
- `00076b` grants `maintenance` to `growth` and `scale` only. Starter has no maintenance key: its admins go to `/app/no-access` and the nav item is hidden (`isNavItemVisible`).
- Maintenance DB suites restored in `package.json` and `run-release-fresh.sh`: `test:maintenance-rls`, `-rpc`, `-final-lock`, `-attachment-rpc` (tests moved to `tests/db`, `tests/unit`). `test:migration-00076a` now expects Growth/Scale to hold `maintenance`.
- **Service intervals are NOT filled in.** `00098` seeds no defaults, so nothing is due until an admin sets an interval. Yaseen's real service-interval numbers will be entered once provided.
- Fresh run: 98/98 migrations applied, 36 checks PASS (incl. the four maintenance suites) (incl. the four maintenance suites). Live-shaped run (maintenance applied after 00112, then rolled back in reverse): `c9d4db2` 118/118 PASS, `BASELINE_REF=c613792` 110/110 PASS, 0 catalog differences after the reverse chain, no money change, anon has no access to the maintenance tables.

### 2. Portals and Admin Passengers
- `/company` and `/employee` (and `/passengers`) stay hidden; company manager and employee logins still land on `/app/no-access`.
- `/employees` removed from `lib/hidden-routes.ts`; its layout no longer calls `notFound()`: it uses `guardModulePage("core", undefined, "employees:view")`. Nav item **Passengers** (People group). Page title "Passengers"; the form gained pickup / home address and latitude / longitude.
- `trip-passengers-dialog.tsx` is unchanged (read-only list of seat bookings, name / company / direction / status); no code change was needed and it only reads through 00109.
- Driver pickup view (`driver-trips-page.tsx`) already shows name, pickup label and a Navigate (maps) link, with no prices; unchanged. New DB checks in `tests/db/employees-attendance-rls.test.mjs`: a driver sees no passengers (or their employee rows) on a trip that is not assigned to them.
- Tests updated: `module-guard-coverage`, `hidden-routes`, `module-guard-layouts`.

### 3. Stripe removed
Deleted `app/api/billing/{checkout,portal}`, `app/api/webhooks/stripe`, `lib/stripe.ts`, the Stripe env vars (`lib/env.ts`, `.env.example`, `scripts/check-env.mjs`), the `stripe` dependency (package.json + lockfile entry only), the public-path entry in the middleware, and `billing-api-auth.test.ts`. The plan comparison and vehicle allowance stay; plan cards show "Managed plan — contact your GoOps admin to change plan." `stripe_*` columns (00013) untouched. New `tests/unit/no-stripe.test.ts`.

### 4. Demo-only tier switcher
`POST /api/demo/plan` `{plan: starter|growth|scale}` and a compact switcher on `/subscriptions`. Same guard as the role switcher, `isDemoEnabled()` (DEMO_MODE=true and the demo project ref). Off (live): the route returns 404 before auth or any DB call, the UI renders null. On: signed-in demo account, organisation admin of the demo org or platform owner, rate-limited, only the demo org is touched (upsert on `subscriptions.organisation_id`, status active), then `revalidatePath("/", "layout")` and a client-side query invalidation + `router.refresh()`. `tests/unit/demo-plan-switcher.test.ts` (16 tests) proves 404 and zero DB access when demo is off or the ref is live.

### 5. Polish
Restrained, `motion-reduce` respected: sidebar links (150ms colour, 1px press), maintenance tabs, badges (`transition-colors`), cards (`transition-shadow`), buttons (150ms), dialog / overlay (150ms, no animation under reduced motion). Colour / shadow / transform-by-1px only: no layout properties change. Screenshots at 390px and 1440px NOT RUN (no seeded auth / Supabase here).

### Open questions (Pass B)
22. **/employees plan gate** (owner: Product). Admin Passengers is gated on `core` + `employees:view`, so it is open on every plan including Starter (the pre-demo guard was passengers OR attendance, which would have hidden it from Starter). Tighten in `app/(dashboard)/employees/layout.tsx` if Starter should not have it.
23. **Maintenance numbering on live.** Kept original numbers (see apply order). Engineering must apply by hand in the listed order.
24. **Demo plan switcher on shared demo data.** It changes the one demo org's plan for everyone using demo. Switching to Starter turns Maintenance off for the demo role switcher users too (intended).
25. **Passengers "pickup / home" copy** on the form is new wording ("Pickup / home address", "Pickup latitude/longitude"); revise if Product has house copy.
26. **Pre-existing, not touched:** 42 lint warnings (0 errors).
