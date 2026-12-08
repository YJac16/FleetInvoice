# GO.md

Branch: `fix/live-00099-self-grant` (cut from `main` @ `c9d4db2`). Commit and push on this branch only.

Goal: ship migration **00099** to LIVE. Today on live any signed-in user can set `profiles.is_platform_owner = true` on their own row (profiles_update allows `id = auth.uid()`, and authenticated holds table-level UPDATE), which makes `is_platform_owner()` true and opens everything. 13 profiles, 1 real owner, not exploited. This branch is a **fast lane**: the migration, its rollback, tests, and nothing else.

## HARD RULES (read first)

1. **No remote DB access of any kind.** No Supabase MCP, no `supabase link/push/db` against a hosted project, no connection string, no psql to a remote host. Local Postgres only. Never touch project `fyxyajsugvhjgukzhlkc` (live) or `tggxnvombexvxblsntsm` or any KhayrCape project.
2. **No secrets.** Do not read, print, create or commit `.env*`, keys, tokens, passwords, service-role keys. No credentials in URLs, logs or test output.
3. **No merges.** Do not merge anything to `main`, do not merge this PR, do not mark it ready for review, do not close other PRs. Open a **draft** PR only.
4. **Branch from `main` only.** Do not rebase or merge `demo`, `release/goops-v2`, or PR #112's branch into this one. Bring in only the files named below, copied from `origin/demo` read-only.
5. **Do not open or test against the `workops` Vercel preview.** It is the live project.
6. **Only these paths may change** (plus the deletion of GO.md in the last commit):
   - `supabase/migrations/00099_security_privilege_and_billing.sql` (new)
   - `supabase/rollback-00099.sql` (new)
   - `tests/db/migration-00099-self-grant.test.mjs` (new) and `tests/db/run-migration-00099-self-grant.sh` (new)
   - `tests/unit/migration-00099-security.test.ts` (new, ported)
   - `tests/db/finance-select-00081.test.mjs` (only the invoice-update assertions, see step 5)
   - `package.json` (one script line, see step 4)
   Do NOT change 00103, 00104, 00105, PR #112's 00106 files, any rate card, or any app code. The demo commit `d53cd17` also changed app routes (scan tenant binding, audit-log role gate, invoice-send print URL). **Those are NOT part of this fast lane. Do not port them.**
7. Drivers never see prices. Invoices show no flight numbers. (Nothing here should touch either; if a test of yours does, stop.)
8. If something here is wrong or a gate cannot run, **stop and report it** in the PR description. Do not fake a pass, do not skip a test silently.

## Facts already verified (do not rediscover, do not fight them)

Read-only checks against main and against live on 8 Dec 2026:

- Live `public.profiles` ACL: `authenticated=arwdDxtm/postgres` (table-level UPDATE), `service_role=arwdDxtm/postgres`, `anon` has none. No column-level ACL on profiles. RLS on.
- The live policies and ACLs that 00099 touches equal main's migrations exactly (invoices_update = 00085, subscriptions_select = 00013, profiles_update = 00055, profiles grants = Supabase default). Nothing in 00103, 00104 or 00105 touches profiles, organisation_members, invitations, invoices policies or subscriptions policies. **There is no conflict between 00099 and 00103–00105.** The demo 00099 body therefore applies to live as written. It replaces no existing function body (the two functions it adds are new), so there is nothing to rebase onto the 00103–00105 bodies; the only existing objects it touches are two policies and the profiles UPDATE grant, and those equal live.
- 00099 objects vs live today:
  | object | on live now | 00099 does |
  |---|---|---|
  | `protect_profile_platform_owner()` + trigger `profiles_protect_platform_owner` | absent | create |
  | `reject_platform_owner_membership_role()` + triggers `organisation_members_reject_platform_owner`, `invitations_reject_platform_owner` | absent | create |
  | profiles UPDATE privilege (authenticated) | table-level | revoke table-level, grant UPDATE (full_name, phone, avatar_url) |
  | policy `invoices_update` (00085 body) | present, admin/manager/owner | drop (no replacement) |
  | policy `subscriptions_select` (00013 body) | present, owner or any org member | replace: owner or organisation_admin only |
  | `profiles_update` (00055 body), `is_platform_owner()`, `has_org_role_names()` | present | **unchanged** |
- Existing triggers on these tables on live are only the `*_set_updated_at` BEFORE UPDATE ones. The new triggers only raise or return NEW and never modify columns, so ordering does not matter.
- App code on main (checked): the only client write to profiles is `services/profile.service.ts updateProfile()` (full_name, phone, avatar_url). No client code UPDATEs invoices (they go through `set_invoice_status`, `update_draft_invoice_line` and other SECURITY DEFINER RPCs). Subscriptions are read by the Membership page, which needs `subscriptions:view` (platform_owner and organisation_admin only); `listSubscriptions` is owner-only; checkout/portal/webhook use the service client. Live has 0 memberships and 0 invitations with the `platform_owner` role.
- Numbering: main has 00087 then 00103–00105; **00099 sorts before 00103 and before #112's 00106. Keep the number 00099.** Do not renumber. Live applies it singly AFTER 00103–00105 (history there is timestamped, names carry the NNNNN prefix), so out-of-order filename order is expected and fine. Never use `supabase db push`.

## Steps

### 1. Migration

Copy the demo file read-only and check it first:

```
git fetch origin demo
git show origin/demo:supabase/migrations/00099_security_privilege_and_billing.sql > supabase/migrations/00099_security_privilege_and_billing.sql
git rev-parse origin/demo:supabase/migrations/00099_security_privilege_and_billing.sql   # expect c95b5ce3182fe81fa9592644bb40973fc6bbe91d at demo 490b8da
```

If the blob SHA differs, diff it, read what changed, and report it in the PR; do not silently accept new content. If `origin/demo` is unavailable, stop.

Then edit only what live needs:
- Rewrite the header comment for live: remove "demo port of PR #49 / old 00056" and "Demo's current policy (00081)"; say it is the live fast lane, numbered 00099 so it sorts before 00106, and point to `supabase/rollback-00099.sql`.
- Wrap the body in `begin;` / `commit;` (repo convention for new migrations). Keep it idempotent (drop ... if exists, create or replace, revoke/grant are already repeatable). Applying it twice must be a no-op.
- Keep all four sections (1 platform-owner flag trigger + column grants, 2 membership/invitation role guard, 3 drop invoices_update, 4 subscriptions_select). Do not add or remove policies. Do not touch `profiles_update`.
- Keep both trigger functions `security invoker` and `set search_path = public`; do not read `request.jwt.claim*`.

### 2. Rollback that restores the exact live bodies

Start from `git show origin/demo:supabase/rollback-00099.sql`. It must restore, byte-for-byte in effect, the **live snapshot in Appendix A** (not "the latest migration text"):
- drop both triggers and both functions (use `if exists`);
- `revoke update (full_name, phone, avatar_url) on table public.profiles from authenticated; grant update on table public.profiles to authenticated;` so that relacl is back to `authenticated=arwdDxtm/postgres` and `pg_attribute.attacl` is null for all profiles columns;
- recreate `invoices_update` and `subscriptions_select` with the exact qual/with_check in Appendix A;
- wrapped in `begin;`/`commit;`, safe to run on a DB where 00099 was never applied (idempotent).

### 3. Tests

**3a. Unit** — port `git show origin/demo:tests/unit/migration-00099-security.test.ts`. Keep it passing on main's file set. The test "invoice_lines_select role gate matches invoices_select" reads migrations below 00099; confirm it still makes sense on main (00081 defines both) or drop only that one test with a note. Add asserts: file has `begin;`/`commit;`; rollback restores the Appendix A expressions.

**3b. DB tests on local Postgres** — new `tests/db/migration-00099-self-grant.test.mjs` and `tests/db/run-migration-00099-self-grant.sh`, following `tests/db/finance-select-00081.test.mjs` and `run-migration-00052-security.sh`.

Environment traps you must handle:
- Build the pre-state **without 00099**: `WORKOPS_SKIP_MIGRATION_PREFIX=00099 bash scripts/local-db/bootstrap-native.sh` (or the docker bootstrap if that is what the box has). That equals live's schema state. Then apply 00099 **alone, last** (live order), from the file.
- `bootstrap-native.sh` runs `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated` after the migrations. That re-opens table-level UPDATE on profiles and would hide 00099's column revoke. Apply 00099 **after** that grant (or re-run its grant section) and record in the test that you did. Do not "fix" it by editing bootstrap for other suites.
- Before applying 00099, assert the local pre-state matches Appendix A (policy expressions for invoices_update, subscriptions_select, profiles_update; profiles relacl). If it does not, report drift; do not paper over it.
- Use the same role/JWT impersonation helpers as the 00081 test (`audit_rls` with `set role authenticated` and `request.jwt.claims`).

Required cases (each asserts the error code or row count, and the row afterwards):
1. **Self-grant blocked.** As a normal signed-in user (once as organisation_admin, once as manager, once as driver), `update public.profiles set is_platform_owner = true where id = <self>` fails (42501) and the flag stays false; `is_platform_owner()` stays false; platform-gated reads (all organisations, other orgs' subscriptions) still return 0 rows. Also a mixed statement (`set full_name='x', is_platform_owner=true`) fails and leaves full_name unchanged.
2. **Trigger is the defence on its own.** In a transaction that you roll back, re-grant UPDATE (is_platform_owner) to authenticated (simulating the local bootstrap's broad grant), and show a non-owner still gets `is_platform_owner cannot be changed` (42501), while the platform owner can change it. This proves the trigger works even if the column ACL were open.
3. **Another user's profile.** An admin cannot flip someone else's flag either.
4. **Membership / invitation role.** As organisation_admin, `insert into organisation_members` and `insert into invitations` with role `platform_owner` fail (42501), and updating an existing row's role to `platform_owner` fails. Normal flows still work: admin invites and adds a `driver`, `manager`, `organisation_admin`.
5. **Existing platform owner still works.** The owner can update own full_name/phone/avatar_url, reads all profiles, reads all subscriptions, writes subscriptions (`subscriptions_write` unchanged), reads invoices across orgs, and `has_org_role_names` still returns true for them. Non-owners cannot read other profiles.
6. **Postgres/service role paths unaffected.** As the table owner / service_role: flip the flag and insert a `platform_owner` membership (migration and ops path) succeeds; creating an auth user still creates a profile with `is_platform_owner = false` (`handle_new_user`, SECURITY DEFINER).
7. **Admin flows still work.** organisation_admin and manager: `update_draft_invoice_line` and `set_invoice_status` RPCs still succeed on a seeded invoice (use the lifecycle fixtures in `scripts/local-db/seed-invoice-lifecycle.sql`); profile self-edit of name/phone still saves; invitations and member management still work. Direct `update public.invoices` as admin/manager now changes 0 rows (policy removed, by design). Invoices SELECT unchanged for admin/manager/owner and company_manager.
8. **Subscriptions read.** organisation_admin sees own org's row; driver, manager, dispatcher, supervisor, employee see 0; another org's admin sees 0; owner sees all.
9. **Idempotent.** Apply 00099 a second time: no error, same ACL/policies.
10. **Rollback is real.** Apply `rollback-00099.sql`; then assert: both triggers/functions gone; profiles relacl equals the pre-00099 snapshot (`authenticated=arwdDxtm/postgres`) and no column ACL; `invoices_update` and `subscriptions_select` expressions equal the pre-00099 snapshot exactly (compare `pg_policies` qual and with_check text, plus roles); the self-grant works again (proves the fix was what blocked it). Apply 00099 again afterwards: passes again. Run the rollback twice to prove it is idempotent.

Wire an npm script, `"test:migration-00099": "bash tests/db/run-migration-00099-self-grant.sh"`.

### 4. package.json

Add exactly one line, right after the `"test:migration-00055"` script. Do **not** add it near `test:driver-self-entry` or `test:driver-trip-audit`: PR #112 inserts a line there and a neighbouring edit would conflict.

### 5. Existing tests that 00099 changes on purpose

`tests/db/finance-select-00081.test.mjs` asserts "00085: manager can update invoices" (around line 373, helper `updatedInvoices`). 00099 removes `invoices_update`, so that assertion is expected to fail after 00099. Change **only** those invoice-update assertions to the new truth: direct update returns 0 rows for manager and admin, and the dispatcher/supervisor 0-rows assertions stay. Keep the 00085 write checks for rate cards, pay rates, route prices and RPCs intact. Mention the change in the PR. Also grep the other DB/RLS tests for direct invoice or subscription writes and for `update public.profiles` (`tests/db`, `tests/rls`, `scripts/local-db`) and handle the same way; `tests/db/rate-card-edit-archive.test.mjs` updates invoices as the DB admin, which is unaffected.

### 6. Gates (all must pass; paste the tail of each into the PR)

```
npx tsc --noEmit
npm run lint
npm test                              # vitest, includes the new unit test
npm run test:migration-00099          # new DB test, local Postgres
npm run test:finance-00081            # with the updated invoice-update assertions
npm run test:migration-00052
npm run test:migration-00055
npm run test:rls
npm run test:company-portal-rls
npm run test:driver-trip-privacy-rls
npm run test:driver-self-entry
```

Run the DB suites against 00099 applied in filename order too (plain bootstrap including 00099), to prove a fresh `db reset` still works. If a suite fails for a reason that also fails on a clean checkout of `main`, say so with the evidence; do not hide it. If a gate cannot run on this machine (no Postgres, no docker), say exactly which and why. Do not mark it passed.

### 7. Commits and PR

- Small commits: migration, rollback, unit test, DB test, 00081 test adjustment. Final commit: **delete `GO.md`** (PR #112 does the same; deleting it in both is a clean merge).
- Push `fix/live-00099-self-grant`. Open a **draft** PR into `main` titled `Live: 00099 platform-owner self-grant fix (security)`. Do not merge, do not undraft.
- PR description must contain: the problem (one paragraph, no exploit recipe), what 00099 does (the table above), the diff findings (no conflict with 00103–00105; 00099 sorts before 00103/00106; out-of-order apply on live is expected), the two behaviour changes beyond the self-grant (invoices_update dropped; subscriptions_select narrowed to owner and organisation_admin) with the code evidence above, gate results, and the live steps below.

PR description, live steps section (copy as written; nobody runs it until Yaseen types the go in the Engineering chat):

> **Live steps (fyx `fyxyajsugvhjgukzhlkc` only). Not run by this PR.**
> 1. **Backup first.** Save the pre-state: `pg_policies` for invoices, subscriptions, profiles; `relacl` and `attacl` for profiles, organisation_members, invitations; triggers on those three tables; the list of profiles with `is_platform_owner`. Store under `/workspace/goops-invoices/backups/` (chmod 600).
> 2. **Apply `00099_security_privilege_and_billing.sql` alone** from the merged SHA to fyx (`apply_migration`, name `00099_security_privilege_and_billing`). No other migration. Never `supabase db push`. Apply it before #112's 00106.
> 3. **Verify (read-only):** migration list shows 00099; both functions and three triggers exist; `has_column_privilege('authenticated','public.profiles','is_platform_owner','UPDATE')` is false while `full_name`, `phone`, `avatar_url` are true; `invoices_update` is gone; `subscriptions_select` names organisation_admin; exactly the same platform-owner profile(s) as before (count 1, unchanged id).
> 4. **Smoke:** owner signs in and sees Membership and Organisations; a normal user can edit own name and phone.
> 5. **Rollback** (only if needed): `supabase/rollback-00099.sql`, then re-run the verify queries.

## Appendix A: live snapshot (read-only, 8 Dec 2026, fyx)

`profiles`: `relacl = {postgres=arwdDxtm/postgres,authenticated=arwdDxtm/postgres,service_role=arwdDxtm/postgres}`; `pg_attribute.attacl` null on every column. RLS enabled, not forced. Same relacl on `organisation_members` and `invitations`.

Policies (roles `{public}`, i.e. no TO clause):

```
invoices.invoices_update   FOR UPDATE
  USING      (is_platform_owner() OR has_org_role_names(organisation_id, ARRAY['organisation_admin'::text, 'manager'::text]))
  WITH CHECK (is_platform_owner() OR has_org_role_names(organisation_id, ARRAY['organisation_admin'::text, 'manager'::text]))

subscriptions.subscriptions_select   FOR SELECT
  USING (is_platform_owner() OR (organisation_id IN ( SELECT user_organisation_ids() AS user_organisation_ids)))

subscriptions.subscriptions_write   FOR ALL   (unchanged by 00099)
  USING / WITH CHECK  is_platform_owner()

profiles.profiles_update   FOR UPDATE   (unchanged by 00099)
  USING / WITH CHECK  ((id = ( SELECT auth.uid() AS uid)) OR is_platform_owner())
profiles.profiles_select   FOR SELECT   (unchanged)
  USING  (is_platform_owner() OR (id = ( SELECT auth.uid() AS uid)))
```

Functions 00099 depends on (all unchanged, SECURITY DEFINER, owner postgres, `search_path=public`): `is_platform_owner()` (reads `profiles.is_platform_owner` for `auth.uid()`), `has_org_role_names(uuid, text[])` (is_platform_owner() or active membership with role in the list), `user_organisation_ids()`, `handle_new_user()`. Enum `app_role` already contains `platform_owner`.

Existing triggers on profiles, organisation_members, invitations: only `profiles_set_updated_at`, `organisation_members_set_updated_at`, `invitations_set_updated_at` (BEFORE UPDATE).

Live today: 13 profiles, 1 with `is_platform_owner`; 0 `platform_owner` memberships; 0 `platform_owner` invitations.
