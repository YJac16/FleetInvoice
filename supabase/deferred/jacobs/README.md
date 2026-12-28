# Jacobs Org 3-owner merge (Yaseen + Fadia + Mansur)

**Prep only.** Nothing in this folder has been run against any remote or live
database (not `fyxyajsugvhjgukzhlkc`, not the demo project, not KhayrCape).
Everything here was exercised only on a throwaway local Postgres by
`tests/dryrun-3-owner.sh` (138 checks, database dropped afterwards).

Branch `feat/jacobs-3-owner-merge` was cut from `main` (`635694e`). Numbering
continues past `00124`: the one runtime migration is **`00125`**; the deferred
scripts are **`J01`-`J07`** so they can never collide with a migration number.

## Files

| File | What it is | Rollback |
|---|---|---|
| `supabase/migrations/00125_owner_tag_mansur.sql` | **Runtime migration.** `owner_tag` CHECK on `drivers`, `vehicles`, `invoices` -> `('yaseen','fadia','mansur')`; `save_driver_capture` / `save_vehicle_capture` accept `'mansur'` (only that one condition changes). `generate_period_invoice` / `generate_driver_weekly_invoice` untouched. No data written. | `supabase/rollback-00125.sql` (refuses while any `mansur` row exists) |
| `J01_copy_machinery_reinstall.sql` | `00091` lines 50-580 verbatim: `org_copy_map`, `org_copy_remap`, `org_copy_dedupe`, `org_copy_table`, `copy_orgs_to_jacobs_org`, grants. **Not** `00091` lines 581-855 (the `generate_driver_weekly_invoice` rewrite). Idempotent. | `rollback-J01_copy_machinery.sql` (only if `org_copy_map` is empty or `app.org_copy_map_backup` names an identical backup table) |
| `J02_demo_wns_seed.sql` | Demo only. Fake WNS rows in the `00090` demo orgs. Same guard as `00090`. | `rollback-J02_demo_wns_seed.sql` (fixed ids) |
| `J03_copy_run_wns_merge.sql` | Copy run `copy_orgs_to_jacobs_org([Yaseen, Fadia], 'Jacobs Org', 'jacobs-org', batch)` + one-off WNS merge in the target org only. No alias table. | `rollback-jacobs-org-copy.sql` (deletes the whole target org + batch) |
| `J04_activate_memberships.sql` | Yaseen + Mansur `organisation_admin`, Faadiah `manager`, all `active`, immediately. | `rollback-J04_activate_memberships.sql` (suspends the three; see note) |
| `J05_mansur_tags_and_banking.sql` | Tag Freddy + vehicle `9116WP` `mansur`; `settings.invoice_print` from Fadia Org; per-driver banking overrides kept. | `rollback-J05_mansur_tags_and_banking.sql` |
| `J06_freeze_v2.sql` | Freeze v2 (verify the copy, then lock the source orgs). | `J07_unfreeze_v2.sql` |
| `J07_unfreeze_v2.sql` | Unfreeze v2 (exact restore from the snapshot). | - |
| `tests/dryrun-3-owner.sh` | Local throwaway-Postgres dry run of all of the above. | - |

Older files (`00090`, `00091`, `00092`, `archive-source-orgs-jacobs.sql`, their
rollbacks, `tests/jacobs-org-copy.test.mjs`) are unchanged **except**
`rollback-jacobs-org-copy.sql`, which now also lifts the append-only guard on
`fuel_fillup_price_events` (added by `00107`). Without it the copy rollback
fails on any org that has fuel fill-ups. **Never apply `00091` itself**: its
tail replaces `generate_driver_weekly_invoice`.

## Running a rehearsal (demo / local)

All scripts read their settings from custom GUCs, passed with `PGOPTIONS` (or
`SET app.x = '...'` before `\i`). Demo mode needs the goops-demo project or the
local `workops_audit` database; anywhere else it is a no-op.

```bash
export PGOPTIONS="-c app.jacobs_mode=demo"
psql -v ON_ERROR_STOP=1 -f supabase/migrations/00125_owner_tag_mansur.sql
psql -v ON_ERROR_STOP=1 -f supabase/deferred/jacobs/J01_copy_machinery_reinstall.sql
psql -v ON_ERROR_STOP=1 -f supabase/deferred/jacobs/00090_demo_jacobs_source_orgs_seed.sql
psql -v ON_ERROR_STOP=1 -f supabase/deferred/jacobs/J02_demo_wns_seed.sql
psql -v ON_ERROR_STOP=1 -f supabase/deferred/jacobs/J03_copy_run_wns_merge.sql
psql -v ON_ERROR_STOP=1 -f supabase/deferred/jacobs/J04_activate_memberships.sql
psql -v ON_ERROR_STOP=1 -f supabase/deferred/jacobs/J05_mansur_tags_and_banking.sql
```

The full automated rehearsal (fresh DB, every check, teardown):

```bash
bash supabase/deferred/jacobs/tests/dryrun-3-owner.sh
```

## Live parameters (when Product / Yaseen sign off; nothing here is scheduled)

Live mode has no defaults and needs an explicit confirmation GUC per script:

| Script | Required GUCs |
|---|---|
| J03 | `app.jacobs_mode=live`, `app.jacobs_src_yaseen`, `app.jacobs_src_fadia`, `app.jacobs_batch_id` (fresh uuid), `app.jacobs_confirm_live=copy-into-live` |
| J04 | `app.jacobs_mode=live`, `app.jacobs_email_yaseen`, `_mansur`, `_faadiah`, `app.jacobs_confirm_live=activate-live` |
| J05 | `app.jacobs_mode=live`, `app.jacobs_src_yaseen`, `app.jacobs_src_fadia`, `app.jacobs_confirm_live=tag-live` |
| J06 | `app.jacobs_target_slug` (default `jacobs-org`), `app.jacobs_snapshot`, `app.jacobs_confirm_freeze=freeze:<slug>` |
| J07 | same slug + snapshot, `app.jacobs_confirm_unfreeze=unfreeze:<slug>` |

Optional: `app.jacobs_target_name`, `app.jacobs_target_slug`,
`app.jacobs_wns_yaseen_name` (live default `WNS Global Services SA (Pty) Ltd`),
`app.jacobs_wns_fadia_name` (live default `WNS`), `app.jacobs_driver_freddy` /
`_yaseen` / `_paulin` (live defaults `Freddy` / `Yaseen` / `Paulin`),
`app.jacobs_mansur_vehicle` (live default `9116WP`).

J05 on live also asserts the account-number endings `0256` (org default),
`0332` (Freddy) and `3170` (Yaseen, Paulin); a mismatch rolls the script back.

Take a pre-flight dump first: `organisation_members`, `organisations`, and the
target slug's drivers / vehicles (J04 and J05 overwrite role / status / tag in
place, so the exact prior values are only recoverable from a dump).

## Decisions baked in (flag any you disagree with)

* **All three logins active immediately on live** (Yaseen's locked-in choice):
  Yaseen `organisation_admin`, Mansur `organisation_admin`, Faadiah `manager`,
  all `active` (J04). I read "activate all target memberships" as these three
  logins; every other copied membership keeps the status the copy gave it.
  J04 *sets* Faadiah to `manager` even if she is `organisation_admin` in a
  source org (the dry run showed exactly that downgrade).
* **Owner banking blocks stay `yaseen` / `fadia`.** 00118's
  `org_invoice_banking` CHECK and `settings_update_invoice_banking` are *not*
  widened; Mansur's drivers print the org default (Fadia's, ABSA `...0256`) or
  their per-driver override (Freddy ABSA `...0332`). The Settings page
  therefore shows no "Mansur bank details" block.
* **Existing invoices are not re-tagged.** A driver-week invoice's owner comes
  from the driver, so Freddy's invoices resolve to Mansur once he is tagged.
* **The maintenance list is untouched** (its own `OWNER_FILTERS` stays
  `all | yaseen | fadia`).

## Known risks found while rehearsing

1. **Company logins in both orgs.** `member_scopes` has a guard: a
   `company_manager` login can be linked to **one** company only. If the same
   user is a `company_manager` in both source orgs, the *copy itself* fails
   (the machinery merges them into one membership with two scopes). Check
   before live: any user with a `company_manager` membership in both orgs.
2. **Open WNS company invoices for the same period.** If both WNS rows have a
   non-void company-level invoice for the same week, J03 raises (unique index)
   and changes nothing; merge those by hand and re-run.
3. **Trigger `fuel_fillup_price_events` is append-only** (see the rollback note
   above).
4. **Source writes after the copy.** Any row created in a source org after the
   copy makes Freeze fail ("not mapped"). Re-copy, or accept the delta by
   listing the table in `app.jacobs_freeze_lenient_tables` (warns only).
5. `scripts/local-db/bootstrap-native.sh` exits non-zero at its
   `seed-audit-fixtures` step on this tree (an existing `org_invoice_banking`
   foreign-key problem after `00118`). The migrations themselves all apply; the
   dry run builds its own database and does not use that seed.

## Freeze v2 / Unfreeze v2

`J06` runs in one transaction. It first takes the **snapshot** in
`public.org_freeze_snapshot` (created if missing; RLS on, service_role only):
each source org's status, each source membership's status / `deleted_at`, and
per-table source row counts. Then it fails (rolling everything back, snapshot
included) unless:

1. every source row of every copied table is in `org_copy_map`;
2. the invoice map is 1:1 (source invoices = map rows = distinct targets) and
   every mapped target invoice has the same total, subtotal, status and
   `deleted_at`;
3. the mapped target rows match: row counts against the snapshot (de-duplicated
   tables only need every source row to land on an existing target row), plus
   invoice / line amounts, overrides and manual prices of the mapped rows.
   Target rows created **after** the copy (J05's extra override row, say) are
   counted and printed as `NOTICE ... reported, not a failure`.

It then sets the source orgs `inactive` and every source membership
`suspended` (`deleted_at` stays null everywhere), and re-counts the sources to
prove nothing moved. `J07` restores each org's status and **each membership's
exact prior status** from the snapshot (an `invited` member stays `invited`,
a `suspended` one stays `suspended`; never a blanket `active`). Members added
to a source org *after* the freeze have no snapshot row and are reported, not
touched. A restored snapshot cannot be restored twice.

## Gate F: the Monday run for staff-transport trips

`generate_driver_weekly_invoice` bills **route trips only** (it joins
`routes`); it does *not* bill staff-transport trips. Staff trips get their
invoice line from `sync_staff_trip_invoice_line(trip_id)` (priced: manual
price, then billing override, then route-price template, then rate card). That
function is `service_role`-only (00105: run it from the SQL editor / a service
job, not as an end user). **Order matters:**
`generate_driver_weekly_invoice` returns an existing non-void invoice for the
driver-week *untouched*, so if a staff line has already created the draft
invoice, the route trips are never added.

Monday procedure, per billing week (Monday-Sunday, SAST), inside the Jacobs
target org:

1. **Check the inputs.** Org active, bill-to company set
   (`settings.invoice_bill_to_company_id`), rate cards present. List the week's
   completed trips with no invoice line, split into route trips and staff trips.
2. **Route trips first.** For each driver who has completed *route* trips that
   week, run `generate_driver_weekly_invoice(org, driver, week_start,
   week_end)` as an `organisation_admin` / `manager` (the Generate button, or
   SQL with that user as `auth.uid()`). Do **not** run it for drivers with no
   route trips: it creates an empty `0.00` draft.
3. **Then the staff trips.** For every completed staff-transport trip in the
   week that has no invoice line, run `select
   public.sync_staff_trip_invoice_line('<trip id>')` as service_role. It adds
   the line to the driver's draft week invoice (creating it if needed). The
   app normally does this when a waybill is saved; this step is the catch-up.
   Re-running it for a trip that already has a line is not needed.
4. **Verify** per driver: line count and total against the expected figures
   for the week, no staff trip without a line, drafts only (issue later).
   Owner is not stored on a driver-week invoice; it resolves through the
   driver, so Freddy's invoice reports as Mansur.
5. **Never run step 2 after step 3 for the same driver-week** to "pick up"
   route trips; void and regenerate instead.

Dry-run proof on the demo copy (week 2026-11-23..29, plus one extra route trip
for Yaseen Demo): generate-then-sync gives Yaseen `1680.00` (4 lines = 300 +
410 + 520 staff + 450 route), Shaheed `1380.00`, Freddy `300.00`, Paulin
`900.00`; sync-then-generate gives Yaseen only `1230.00` (3 lines): the route
trip is silently dropped.
