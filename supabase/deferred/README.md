# supabase/deferred

**Not applied, not in any bootstrap.** Nothing in this folder is read by
`scripts/local-db/*.sh`, `tests/db/run-*.sh`, `scripts/local-db/run-release-*.sh`
or any migration runner. Files were moved here with `git mv` (history kept) by
the GoOps v2 release (`release/goops-v2`, GO.md section 2 + section 10).

Do not apply any file here to live (fyx...), KhayrCape or any other remote
database. A later release that wants one of these must renumber it after the
last live migration, review it against the then-current live bodies, and move
it back into `supabase/migrations/` in its own PR.

## maintenance/ (restored in Pass B)

Moved back into `supabase/migrations/` (00073-00075, 00078, 00082, 00083, 00098, 00076b, 00088b), `supabase/rollback-*.sql` and `tests/`. See `docs/release-notes-goops-v2.md` (Pass B). This folder no longer holds maintenance files.

## jacobs/ (never ship)

00090, 00091, 00092, `archive-source-orgs-jacobs.sql`, their rollbacks,
`rollback-jacobs-org-copy.sql` and `tests/jacobs-org-copy.test.mjs`. 00091
re-creates `generate_driver_weekly_invoice` and would clobber live: never
apply it. Removed npm script: `test:jacobs-org-copy`.

The 3-owner merge prep (`feat/jacobs-3-owner-merge`: `J01`-`J07`, their
rollbacks, the Gate F Monday procedure and a local dry run) is documented in
`jacobs/README.md`. Still prep only: nothing there has been applied anywhere.

## fuel-rates/ (dropped from this release by Product, 8 Dec)

Demo 00093 (fuel price table, DMRE ingest helpers), 00094 (price lock from the
rate table) and 00095 (backfill / "Price unpriced fill-ups"), their rollbacks
and tests. GO.md section 10 item 8: the slip amount the admin enters from the
photo is the record; no rate table, no backfill, no DMRE cron in this release.
Replaced by `supabase/migrations/00107_fuel_slips.sql`.
