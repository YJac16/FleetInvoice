# supabase/deferred

**Not applied, not in any bootstrap.** Nothing in this folder is read by
`scripts/local-db/*.sh`, `tests/db/run-*.sh`, `scripts/local-db/run-release-*.sh`
or any migration runner. Files were moved here with `git mv` (history kept) by
the GoOps v2 release (`release/goops-v2`, GO.md section 2 + section 10).

Do not apply any file here to live (fyx...), KhayrCape or any other remote
database. A later release that wants one of these must renumber it after the
last live migration, review it against the then-current live bodies, and move
it back into `supabase/migrations/` in its own PR.

## maintenance/ (release 2)

00073, 00074, 00075, 00078, 00082, 00083, 00098, 00076b (Growth/Scale
maintenance plan rows; needs a Yaseen-Org-only plan first), 00088b
(workshop_bills audit column/trigger split out of 00088), their rollbacks, and
the maintenance DB/RLS tests (`tests/`). The maintenance routes stay in the app
tree but dark: no plan carries the `maintenance` key after 00076a, so
`/maintenance` redirects to `/app/no-access`. Removed npm scripts:
`test:maintenance-rls`, `test:maintenance-rpc`, `test:maintenance-final-lock`,
`test:maintenance-attachment-rpc` (their tests need these migrations; run them
by hand against a throwaway DB that applies this folder first). The unit-only
scripts `test:maintenance-attachment` and `test:maintenance-u4` stay.

## jacobs/ (never ship)

00090, 00091, 00092, `archive-source-orgs-jacobs.sql`, their rollbacks,
`rollback-jacobs-org-copy.sql` and `tests/jacobs-org-copy.test.mjs`. 00091
re-creates `generate_driver_weekly_invoice` and would clobber live: never
apply it. The Jacobs Org move is out of scope. Removed npm script:
`test:jacobs-org-copy`.

## fuel-rates/ (dropped from this release by Product, 8 Dec)

Demo 00093 (fuel price table, DMRE ingest helpers), 00094 (price lock from the
rate table) and 00095 (backfill / "Price unpriced fill-ups"), their rollbacks
and tests. GO.md section 10 item 8: the slip amount the admin enters from the
photo is the record; no rate table, no backfill, no DMRE cron in this release.
Replaced by `supabase/migrations/00107_fuel_slips.sql`.
