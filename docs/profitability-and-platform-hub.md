# Profitability + Platform Control Centre (preview branch)

Branch `feat/goops-profitability-and-dev-hub`, cut from `main`. Preview/demo only: never merge to `main`, never apply 00123 or the seed to a live database.

## Access rules (one rule each, enforced in three layers: page/action/route, RPC, RLS)

| Surface | Rule | Non-eligible result |
| --- | --- | --- |
| `/profitability`, `GET /api/profitability`, `savePayConfigAction` | plan `scale` AND `organisation_admin` (or `platform_owner`) AND flag `profitability_module` on | page 404, API 403, action "Not allowed." |
| `/platform` (own shell in `app/(platform)`, sections via `?tab=`), `GET /api/platform/overview`, platform actions | `profiles.is_platform_owner` only | page 404, API 404 (401 signed out) |

Sidebar links are drawn from a server decision (`lib/extra-nav.ts`), not from `MAIN_NAV`. The organisation always comes from the session, never from the request. Driver views are untouched and carry no price or pay data.

## Rating (lib/profitability/engine.ts)

`net = revenue - fuel - maintenance - driver pay`; the 0-100 score is the net margin % x 2 (capped), Green >= 60, Amber >= 20, else Red. Fuel and maintenance ratios are diagnostics and never change the score. Missing fuel (no records, or all unpriced) or missing maintenance (no approved bills) = Unrated / Provisional, shown as a dash, never 0. Ranges under 28 days show raw numbers only. Revenue = trip lines on issued/paid invoices (drafts only via the toggle), attributed to the trip's current driver + vehicle. Maintenance = approved workshop bills (excl. VAT) split across a vehicle's combinations by trip share. Flat pay is monthly, prorated by days, split across a driver's vehicles by trip share.

## Feature flags: single source

`platform_feature_flags` (+ per-org overrides) is edited only in `/platform`, through `platform_set_feature_flag` (audited). It does not duplicate the `org_settings.feature_*` keys (those remain org settings locked to the platform owner by 00122). First flag: `profitability_module`, a kill switch consulted by `profitability_access`.

## Files

- `supabase/migrations/00123_profitability_and_platform_hub.sql` (+ `supabase/rollback-00123.sql`)
- `supabase/seeds/demo_profitability_and_platform.sql` (idempotent, fake data, org slug `cape-shuttle-ops`; sets that org to Scale)
- `tests/db/profitability-platform-hub.test.sql` (role isolation against a local throwaway DB), `tests/unit/profitability-*.test.ts`

## Not done / for review

- 00123 and the seed are verified on a local throwaway Postgres only, not on the demo DB (`afeeqbcwwpquqjeowksa`). Apply order: migration, then seed.
- Fuel fill-ups without a driver cannot be attributed to a combination and are left out.
- "Completed trips" as a revenue source is not offered: trip prices live only on invoice lines (drivers/office price columns are locked down by 00079/00104).

## Vehicle costs and the By vehicle view (migration 00126)

`/profitability` now opens on **By vehicle**: every active vehicle (trips or not) with revenue, each cost line and the profit left. **Driver–Vehicle** and the driver pay options are unchanged apart from the points below.

- **Costs (all optional, admin-edited under "Vehicle costs"):** finance instalment with start and last-instalment dates (counts only between them, so a paid-off vehicle carries nothing), monthly insurance, named custom costs (monthly with dates, or once-off on a date). Table `vehicle_cost_items`, writes only through `profitability_save_cost_item` / `profitability_delete_cost_item`.
- **Proration:** monthly items use `flatPeriodFactor` over the overlap of the period and the item's dates (whole calendar months = whole months, otherwise days / 30.4375). Once-off items count in full when their date is in the period.
- **Accidents:** the excess once `excess_paid` is true, dated by `excess_paid_at` (else the day it happened). If the incident's linked workshop bill is approved and in the same period it is already maintenance, so the excess is not added again. Fault is set by the admin (`incident_fault`: yes / no / unknown; unset = unknown). An accident always counts against the vehicle; in Driver–Vehicle it counts only against the incident's driver when fault = yes.
- **Fuel:** every fill-up counts against the vehicle, driverless ones included. In Driver–Vehicle, driverless fuel is shared across that vehicle's combinations by trip share.
- **Maintenance:** no approved workshop bill in the period = R0 (known), so it no longer makes a row Unrated.
- **Rating:** vehicle margin = profit / revenue, same bands; a vehicle with no revenue shows "No revenue". Ranges under 28 days show raw numbers only.
- **Dashboard card:** `/dashboard` shows a compact Profitability card for the current calendar month (SAST) from the same `loadProfitability` as the page, linking to `/profitability?preset=custom&from=…&to=…`. It is gated on the server (Scale + organisation admin / platform owner), streamed inside `<Suspense>`, and renders nothing on any error.
- **Access:** `profitability_access(org)` in every new RPC and RLS policy; no client write grants; drivers and other roles read nothing.

Seed: `supabase/seeds/demo_vehicle_costs.sql` (marker `DEMO-VEHCOST-SEED`, fixed dates covering December 2026 and January 2027, rollback snippet in its header). Rollback: `supabase/rollback-00126.sql` (restores the 00123 `profitability_rows`). Tests: `tests/unit/profitability-vehicle-costs.test.ts`, `profitability-dashboard-card.test.ts`, `tests/db/vehicle-costs.test.sql` (`npm run test:vehicle-costs-db`).
