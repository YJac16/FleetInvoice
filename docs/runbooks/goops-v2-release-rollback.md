# GoOps v2 release: rollback runbook

Applies to the release on branch `release/goops-v2`. Nothing here was run against a remote database; the reverse chain is exercised only on a local throwaway Postgres by `npm run test:release-live-shaped` (both baseline modes).

## Before you start

1. **Take a backup** of the target database. Do this before the first release migration, and again before any rollback.
2. Rollbacks run **one at a time, each in its own transaction** (every `supabase/rollback-NNNNN.sql` is wrapped in `begin;`/`commit;`). Stop at the first error and look.
3. **Roll the app deploy back to the previous build in the same window as `rollback-00107`.** 00107 replaces `log_fuel_fillup` with the 12-parameter version the new app calls; rolling the DB back restores the 10-parameter version, which the new build cannot call.

## Reverse order (newest first)

Live apply order was: 00099, 00106 (skip if already live), 00076a, 00088, 00097, 00101, 00107-00112, then maintenance 00073, 00074, 00075, 00078, 00082, 00083, 00098, 00088b, 00076b. Roll back in exactly the reverse:

| Step | File | Undoes |
|---|---|---|
| 1 | `supabase/rollback-00076b.sql` | maintenance plan rows (Growth, Scale) |
| 2 | `supabase/rollback-00088b.sql` | workshop_bills audit column / trigger |
| 3 | `supabase/rollback-00098.sql` | maintenance intervals |
| 4 | `supabase/rollback-00083.sql` | Final-bill lock triggers |
| 5 | `supabase/rollback-00082.sql` | supplier name in delete audit (restores 00078 body) |
| 6 | `supabase/rollback-00078.sql` | delete_workshop_bill |
| 7 | `supabase/rollback-00075.sql` | attachment RPC + `workshop-bills` bucket (**refuses while the bucket has files**: empty it first) |
| 8 | `supabase/rollback-00074.sql` | audited write RPCs |
| 9 | `supabase/rollback-00073.sql` | **drops** suppliers, categories, workshop bills and lines (data loss) |
| 10 | `supabase/rollback-00112.sql` | geofence switch in the GPS ingest RPC |
| 11 | `supabase/rollback-00111.sql` | void-invoice skip in the invoice sync |
| 12 | `supabase/rollback-00110.sql` | attendance events role restriction |
| 13 | `supabase/rollback-00109.sql` | employees SELECT restriction |
| 14 | `supabase/rollback-00108.sql` | period invoice skips unpriced fuel fill-ups |
| 15 | `supabase/rollback-00107.sql` | fuel slips, review, checklist (app rollback goes with this one) |
| 16 | `supabase/rollback-00101.sql` | period invoice owner stamp |
| 17 | `supabase/rollback-00097.sql` | void releases trip ids |
| 18 | `supabase/rollback-00088.sql` | owner and audit columns |
| 19 | `supabase/rollback-00076a.sql` | entitlement keys (refuses while maintenance rows exist, hence 00076b first) |

Then **STOP**.

## Do NOT run these

- **`supabase/rollback-00099.sql`**: 00099 went live on 10 Dec 2026, independently of this release. Running its rollback re-opens the platform-owner self-grant hole.
- **`supabase/rollback-00106.sql`**: 00106 went live on 11 Dec 2026, also independently of this release.

Neither is part of this release's live order (when Engineering applies the release to a database that already has them, skip both).

## What "rolled back" looks like

`BASELINE_REF=c613792 npm run test:release-live-shaped` builds live-as-of-11-Dec (main `c613792`, 00099 and 00106 already applied), applies the release live order without 00099/00106, runs the chain above, and checks that the catalog fingerprint equals the baseline and that money is unchanged. The default mode (`c9d4db2`, before 00099/00106) additionally rolls those two back; that is only for the local test, never for a real database.
