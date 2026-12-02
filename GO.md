# GO.md

Fix the Claude Code review blockers on PR #87, on this branch only (`fix/driver-price-leak-main`). Commit and push here. Do not open a new PR, do not merge, do not undraft, and do not run anything against a remote DB.

New migrations MUST be numbered 00103, 00104, 00105… because demo already uses 00088–00102. Each new migration needs `begin;`/`commit;`, idempotence where possible, and a matching `supabase/rollback-00103.sql` (and so on).

Do not touch rate card values, 00076, PR #83, or the Freddy override (00089). Drivers never see prices anywhere. Invoices show no flight numbers.

## Facts already verified on this branch (do not rediscover, do not fight them)

### B1 — fuel amounts
- Latest RPCs: `supabase/migrations/00086_fuel_cost_finance_only.sql`.
  - `list_fuel_fillup_amounts` still has a driver branch: the `elsif not has_org_role_names(..., ['dispatcher','supervisor'])` path returns the caller's own rows via `current_driver_id`. Remove that branch. Only `is_platform_owner()` or `has_org_role_names(p_organisation_id, ['organisation_admin','manager'])` may receive rows. Everyone else (including drivers): no rows.
  - `log_fuel_fillup` currently stores `p_unit_price`, returns the row, and only nulls money for callers who are neither finance nor the self-driver. Change it so non-admin/manager/owner callers cannot persist amounts, and the returned row never includes amounts for drivers (null `unit_price`, `total_amount`, `currency`). Admin/manager/owner may still pass and receive amounts.
- Driver UI: `features/fuel/components/driver-fuel-page.tsx`. It still has a "Unit price (optional)" field and passes `unitPrice` into `logFuelFillup`. Remove the unit price input and any amount display. Drivers log litres, odometer, station/receipt and notes only; copy should say admin/manager add the price later. Keep `unit_price` on `features/fuel/schemas/fuel-fillup.ts` for the admin page (`features/fuel/components/fuel-fillups-page.tsx`).
- Client service: `services/fuel-fillups.service.ts` (`FUEL_FILLUP_SAFE_COLUMNS`, `list_fuel_fillup_amounts`, `logFuelFillup`). Do not `select *` on `fuel_fillups`.
- Leave `generate_weekly_fuel_invoice` alone (already admin/manager since 00085).
- Update `tests/unit/migration-00086-fuel-cost.test.ts` (it currently asserts the driver branch and the self-driver return mask). Extend or add tests for the new behaviour.

### B2 — dispatcher/supervisor must not write prices
- `trips_update` was last defined in `supabase/migrations/00004_phase3_routes_scheduling.sql` and was never replaced. It still allows `organisation_admin`, `manager`, `dispatcher`, `supervisor` (and platform owner) to UPDATE every trips column, including `manual_unit_price`, `manual_price_area_key`, `reprice_on_next_sync`. 00079 only revoked SELECT on the two price columns.
- Port the trigger from `cursor/invoice-sync-auth-c383` `supabase/migrations/00071_invoice_sync_auth.sql`: `trips_reject_direct_billing_price`, BEFORE INSERT OR UPDATE, block changes to those three columns when `current_user in ('authenticated','anon','authenticator')`. Do not add an admin/manager client exception. Admin/manager set prices via SECURITY DEFINER `update_staff_trip` (`p_unit_price` / `p_apply_unit_price` in `services/staff-trips.service.ts`); those RPCs run as owner and must keep working, as must service_role.
- `fuel_fillups_insert` / `fuel_fillups_update` were last defined in `supabase/migrations/00007_phase5_fuel_and_invoices.sql` and were never replaced. Insert allows owner, admin, manager, dispatcher, supervisor, or the self-driver (so a direct insert can still set `unit_price` / `total_amount`). Update allows owner plus those four staff roles.
- Restrict fuel amount writes: add a trigger in the same spirit as 00071 so a non-admin/manager/owner authenticated caller cannot set or change `unit_price` or `total_amount`. Drivers can still insert fill-ups with those columns null. Because `log_fuel_fillup` is SECURITY DEFINER (owner bypasses a `current_user` check), the function itself must refuse or null `p_unit_price` for non-finance callers — the trigger alone is not enough.

### B3 — `sync_staff_trip_invoice_line` auth
- Latest body on this branch is 00070 (`supabase/migrations/00070_route_price_templates.sql`). 00055 revoked EXECUTE from `public, anon, authenticated` and granted `service_role` only. **00070 then re-granted it to `authenticated`** (revoke public/anon, grant authenticated). That is the live hole.
- There are no TypeScript `.rpc("sync_staff_trip_invoice_line")` callers. It is not in `scripts/db/00060-client-rpc-allowlist.mjs` `AUTHENTICATED_CLIENT_RPCS`.
- Server-side SECURITY DEFINER callers still invoke it with the end-user's `auth.uid()`. Latest on this branch:
  - `set_staff_trip_status` (00025) ← `end_staff_trip`, `cancel_staff_trip`, `start_staff_trip` (00080)
  - `update_staff_trip`, `approve_driver_trip`, `reject_driver_trip` (00080)
  - `admin_create_staff_trip` (00070)
  - `backfill_staff_waybill` (00059)
  - `set_trip_billing_override`, `clear_trip_billing_override` (00063)
- Port `00071_invoice_sync_auth.sql` from `cursor/invoice-sync-auth-c383` as a new number: keep that file's inner auth check (platform owner, org admin/manager/dispatcher/supervisor; assigned driver may sync but not `p_remove`; `auth.uid()` null covers service_role / definer owners), then `revoke all … from public, anon, authenticated` and `grant execute … to service_role`.
- **Do not tighten the inner check to admin/manager only.** That would break driver `end_staff_trip` invoice-line creation and dispatcher/supervisor cancel (`p_remove` via `set_staff_trip_status`). The fix is the revoke. Confirm the listed RPCs still compile and call it.
- Put the trips trigger in the B2 migration, not twice.

## Nits
- `supabase/migrations/00079_hide_trip_prices_from_drivers.sql`: wrap in `begin;`/`commit;`. Add a prominent do-not-rerun-after-00084 guard comment — 00079's `rate_cards_select` still includes `dispatcher`; 00084 dropped dispatcher. Re-running 00079 after 00084 would restore dispatcher SELECT on rate cards. Also `revoke select on table public.trips from anon` (today it only revokes `authenticated`). Update `supabase/rollback-00079.sql` and `tests/unit/migration-00079-hide-trip-prices.test.ts` to match.
- `lib/auth/invoice-access.ts`: `has_org_role_names` allowed list is still `organisation_admin`, `manager`, `dispatcher`. Make it admin/manager only (keep `is_platform_owner()`). Update `tests/unit/invoice-access.test.ts` to assert that list and that a dispatcher is rejected.
- `features/driver-portal/components/staff-trip-card.tsx`: remove the `showRate` prop, the `R{STAFF_TRANSPORT_FLAT_RATE_ZAR}` render, and the constant import. No caller passes `showRate`. Leave `STAFF_TRANSPORT_FLAT_RATE_ZAR` in `lib/constants.ts`.
- `features/reports/lib/report-kinds.ts`: the comment is stale. After 00081 / the permissions change, dispatcher and supervisor both lack `invoices:view`, so both lose the commercial report. Dispatcher does not "see invoices only". Rewrite the comment to match the code (`invoices:view` / `payroll:view` only; no role names that are now wrong).

## Suggested migration split
- 00103: B1 — replace `list_fuel_fillup_amounts` and `log_fuel_fillup` (00086 successors).
- 00104: B2 — trips billing-price trigger (from 00071) + fuel amount write trigger; `log_fuel_fillup` amount refusal can live here or in 00103, but not only in the trigger.
- 00105: B3 — 00071's `sync_staff_trip_invoice_line` body + revoke/grant. Do not duplicate the trips trigger.

## Verify
- `tsc --noEmit`
- `npm test`
- lint
- Add or extend tests for B1–B3 (SQL text tests in the 00086/00079/00085 style are fine; also cover invoice-access and the driver fuel page / staff-trip-card UI).
- Update the PR #87 description with the new migration files, the apply order (app first, then 00077, 79, 80, 81, 84, 85, 86, 87, then the new ones in order), and the rollback filenames. Do not merge or undraft.

## End with a summary
The commits, the new migration files, the test results, and anything you could not do.
