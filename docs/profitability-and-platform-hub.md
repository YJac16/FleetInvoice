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
