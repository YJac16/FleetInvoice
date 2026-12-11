# GoOps v2 release: rollback runbook

Applies to the release on branch `release/goops-v2`. Nothing here was run against a remote database; the reverse chain is exercised only on a local throwaway Postgres by `npm run test:release-live-shaped` (both baseline modes).

## Before you start

1. **Take a backup** of the target database. Do this before the first release migration, and again before any rollback.
2. Rollbacks run **one at a time, each in its own transaction** (every `supabase/rollback-NNNNN.sql` is wrapped in `begin;`/`commit;`). Stop at the first error and look.
3. **Roll the app deploy back to the previous build in the same window as `rollback-00107`.** 00107 replaces `log_fuel_fillup` with the 12-parameter version the new app calls; rolling the DB back restores the 10-parameter version, which the new build cannot call.

## Reverse order (newest first)

| Step | File | Undoes |
|---|---|---|
| 1 | `supabase/rollback-00112.sql` | geofence switch in the GPS ingest RPC |
| 2 | `supabase/rollback-00111.sql` | void-invoice skip in the invoice sync |
| 3 | `supabase/rollback-00110.sql` | attendance events role restriction |
| 4 | `supabase/rollback-00109.sql` | employees SELECT restriction |
| 5 | `supabase/rollback-00108.sql` | period invoice skips unpriced fuel fill-ups |
| 6 | `supabase/rollback-00107.sql` | fuel slips, review, checklist (app rollback goes with this one) |
| 7 | `supabase/rollback-00101.sql` | period invoice owner stamp |
| 8 | `supabase/rollback-00097.sql` | void releases trip ids |
| 9 | `supabase/rollback-00088.sql` | owner and audit columns |
| 10 | `supabase/rollback-00076a.sql` | entitlement keys |

Then **STOP**.

> If Pass B adds maintenance migrations, their rollbacks go at the **top** of this chain (before `rollback-00112`).

## Do NOT run these

- **`supabase/rollback-00099.sql`**: 00099 went live on 10 Dec 2026, independently of this release. Running its rollback re-opens the platform-owner self-grant hole.
- **`supabase/rollback-00106.sql`**: 00106 went live on 11 Dec 2026, also independently of this release.

Neither is part of this release's live order (when Engineering applies the release to a database that already has them, skip both).

## What "rolled back" looks like

`BASELINE_REF=c613792 npm run test:release-live-shaped` builds live-as-of-11-Dec (main `c613792`, 00099 and 00106 already applied), applies the release live order without 00099/00106, runs the chain above, and checks that the catalog fingerprint equals the baseline and that money is unchanged. The default mode (`c9d4db2`, before 00099/00106) additionally rolls those two back; that is only for the local test, never for a real database.
