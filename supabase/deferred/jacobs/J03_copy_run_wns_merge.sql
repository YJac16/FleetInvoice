-- =============================================================================
-- J03: Jacobs Org 3-owner copy run + one-off WNS company merge (NO alias table).
--      DEFERRED, NOT A MIGRATION. One transaction: any failure rolls it all back.
--
--   1. copy_orgs_to_jacobs_org(ARRAY[Yaseen src, Fadia src], 'Jacobs Org',
--      'jacobs-org', batch)                                  (needs J01)
--   2. In the TARGET org only, repoint every FK to companies from Fadia's WNS
--      target row to Yaseen's WNS target row:
--        trips.company_id, invoice_lines.trip_company_id, invoices.company_id,
--        rate_cards, route_prices, vehicles, routes, pay_rates, sites,
--        employees, member_scopes, fuel_fillups (all .company_id)
--      plus settings.invoice_bill_to_company_id when it names the duplicate.
--   3. org_copy_map: every companies row that pointed at the duplicate target
--      now points at the survivor (so the Fadia WNS source id maps to it).
--   4. Delete the duplicate target company (hard delete, after proving that no
--      FK anywhere still references it).
--   Source orgs / source rows are never written (every UPDATE is filtered to the
--   target organisation_id; counts of source references are re-checked).
--
--   Collisions are resolved, never silently dropped:
--     * member_scopes (membership_id, company_id) unique: the duplicate's scope
--       is deleted when the survivor already has one for that membership;
--     * route_prices active-label unique index: a duplicate-side price whose
--       label already exists on the survivor is renamed '<label> (from <name>)'
--       and set inactive (history keeps its snapshot);
--     * invoices one-active-company-invoice-per-period index: if both WNS rows
--       have an open company-level invoice for the same period the script
--       RAISES (merge by hand; nothing is changed).
--
--   PARAMETERS (psql: PGOPTIONS="-c app.jacobs_mode=demo" ... or SET before \i)
--     app.jacobs_mode            'demo' | 'live'                      (required)
--     demo defaults (00090 orgs, guarded like 00090: goops-demo / workops_audit):
--        sources 5eed...0001 (Yaseen) + 5eed...0002 (Fadia), batch 5eed...b003,
--        WNS names 'Demo WNS Global Services SA (Pty) Ltd' / 'Demo WNS'
--     live (all required, no defaults):
--        app.jacobs_src_yaseen, app.jacobs_src_fadia   source org uuids
--        app.jacobs_batch_id                            fresh batch uuid
--        app.jacobs_confirm_live = 'copy-into-live'     explicit go-ahead
--        WNS names default 'WNS Global Services SA (Pty) Ltd' / 'WNS'
--     optional either mode: app.jacobs_target_name ('Jacobs Org'),
--        app.jacobs_target_slug ('jacobs-org'), app.jacobs_wns_yaseen_name,
--        app.jacobs_wns_fadia_name
--   Prep only: nothing here has been run against any remote database.
-- Undo: rollback-jacobs-org-copy.sql (deletes the whole target org + batch)
-- =============================================================================

begin;

do $run$
declare
  v_mode text := lower(coalesce(nullif(current_setting('app.jacobs_mode', true), ''), ''));
  v_src_y uuid;
  v_src_f uuid;
  v_batch uuid;
  v_name text := coalesce(nullif(current_setting('app.jacobs_target_name', true), ''), 'Jacobs Org');
  v_slug text := coalesce(nullif(current_setting('app.jacobs_target_slug', true), ''), 'jacobs-org');
  v_wns_y_name text;
  v_wns_f_name text;
  v_target uuid;
  v_src_wns_y uuid;
  v_src_wns_f uuid;
  v_surv uuid;
  v_dup uuid;
  v_dup_name text;
  v_ref record;
  v_n bigint;
  v_expected bigint;
  v_total_before numeric;
  v_total_after numeric;
  v_src_refs_before bigint;
  v_src_refs_after bigint;
  v_fk_tables constant text[][] := array[
    ['trips', 'company_id'], ['invoice_lines', 'trip_company_id'], ['invoices', 'company_id'],
    ['rate_cards', 'company_id'], ['route_prices', 'company_id'], ['vehicles', 'company_id'],
    ['routes', 'company_id'], ['pay_rates', 'company_id'], ['sites', 'company_id'],
    ['employees', 'company_id'], ['member_scopes', 'company_id'], ['fuel_fillups', 'company_id']
  ];
  v_ix int;
begin
  if v_mode = 'demo' then
    if not (
      exists (select 1 from public.organisations where id = 'a1000000-0000-4000-8000-000000000001')
      or current_database() = 'workops_audit'
    ) then
      raise notice 'J03: demo mode but not the goops-demo / local test database; skipped';
      return;
    end if;
    v_src_y := '5eed0000-0000-4000-8000-000000000001';
    v_src_f := '5eed0000-0000-4000-8000-000000000002';
    v_batch := coalesce(nullif(current_setting('app.jacobs_batch_id', true), '')::uuid,
                        '5eed0000-0000-4000-8000-00000000b003'::uuid);
    v_wns_y_name := coalesce(nullif(current_setting('app.jacobs_wns_yaseen_name', true), ''),
                             'Demo WNS Global Services SA (Pty) Ltd');
    v_wns_f_name := coalesce(nullif(current_setting('app.jacobs_wns_fadia_name', true), ''), 'Demo WNS');
  elsif v_mode = 'live' then
    if coalesce(current_setting('app.jacobs_confirm_live', true), '') <> 'copy-into-live' then
      raise exception 'J03: live mode needs app.jacobs_confirm_live = ''copy-into-live''';
    end if;
    v_src_y := nullif(current_setting('app.jacobs_src_yaseen', true), '')::uuid;
    v_src_f := nullif(current_setting('app.jacobs_src_fadia', true), '')::uuid;
    v_batch := nullif(current_setting('app.jacobs_batch_id', true), '')::uuid;
    if v_src_y is null or v_src_f is null or v_batch is null then
      raise exception 'J03: live mode needs app.jacobs_src_yaseen, app.jacobs_src_fadia and app.jacobs_batch_id';
    end if;
    v_wns_y_name := coalesce(nullif(current_setting('app.jacobs_wns_yaseen_name', true), ''),
                             'WNS Global Services SA (Pty) Ltd');
    v_wns_f_name := coalesce(nullif(current_setting('app.jacobs_wns_fadia_name', true), ''), 'WNS');
  else
    raise exception 'J03: set app.jacobs_mode to demo or live (got %)', nullif(v_mode, '');
  end if;
  if v_src_y = v_src_f then
    raise exception 'J03: Yaseen and Fadia source orgs must differ';
  end if;
  if v_src_y = 'a1000000-0000-4000-8000-000000000001' or v_src_f = 'a1000000-0000-4000-8000-000000000001' then
    raise exception 'J03: refusing Cape Shuttle Ops as a source';
  end if;
  if to_regprocedure('public.copy_orgs_to_jacobs_org(uuid[], text, text, uuid)') is null then
    raise exception 'J03: copy_orgs_to_jacobs_org missing; apply J01 first';
  end if;
  if exists (select 1 from public.organisations where slug = v_slug) then
    raise notice 'J03: % already exists; copy + merge skipped', v_slug;
    return;
  end if;

  -- Source WNS companies (exactly one live row each, by exact name).
  select c.id into v_src_wns_y from public.companies c
   where c.organisation_id = v_src_y and c.name = v_wns_y_name and c.deleted_at is null;
  select c.id into v_src_wns_f from public.companies c
   where c.organisation_id = v_src_f and c.name = v_wns_f_name and c.deleted_at is null;
  if v_src_wns_y is null or v_src_wns_f is null then
    raise exception 'J03: source WNS company not found (Yaseen % -> %, Fadia % -> %)',
      v_wns_y_name, v_src_wns_y, v_wns_f_name, v_src_wns_f;
  end if;
  if (select count(*) from public.companies c where c.organisation_id = v_src_y and c.name = v_wns_y_name and c.deleted_at is null) <> 1
     or (select count(*) from public.companies c where c.organisation_id = v_src_f and c.name = v_wns_f_name and c.deleted_at is null) <> 1 then
    raise exception 'J03: WNS company name is not unique in a source org';
  end if;

  -- Source references to the two WNS rows, to prove they are untouched later.
  v_src_refs_before := 0;
  for v_ix in 1 .. array_length(v_fk_tables, 1) loop
    execute format('select count(*) from public.%I where organisation_id = any ($1) and %I = any ($2)',
                   v_fk_tables[v_ix][1], v_fk_tables[v_ix][2])
      into v_n using array[v_src_y, v_src_f], array[v_src_wns_y, v_src_wns_f];
    v_src_refs_before := v_src_refs_before + v_n;
  end loop;

  -- 1. Copy ------------------------------------------------------------------
  v_target := public.copy_orgs_to_jacobs_org(array[v_src_y, v_src_f], v_name, v_slug, v_batch);
  raise notice 'J03: % created: % (batch %)', v_name, v_target, v_batch;

  -- 2. WNS merge, target org only ---------------------------------------------
  perform set_config('app.preserve_audit_actor', 'true', true);

  v_surv := public.org_copy_remap(v_batch, 'companies', v_src_wns_y);
  v_dup  := public.org_copy_remap(v_batch, 'companies', v_src_wns_f);
  if v_surv = v_dup then
    raise notice 'J03: WNS rows were already deduped by the copy; nothing to merge';
  else
    if (select count(*) from public.companies c where c.id in (v_surv, v_dup) and c.organisation_id = v_target) <> 2 then
      raise exception 'J03: WNS survivor / duplicate are not both in the target org';
    end if;
    select c.name into v_dup_name from public.companies c where c.id = v_dup;

    select coalesce(sum(i.total), 0) into v_total_before from public.invoices i where i.organisation_id = v_target;

    -- invoices: refuse a unique-index collision (open company-level invoice, same period)
    if exists (
      select 1
      from public.invoices d
      join public.invoices k
        on k.organisation_id = v_target and k.company_id = v_surv
       and k.period_start = d.period_start and k.period_end = d.period_end
       and k.id <> d.id
      where d.organisation_id = v_target and d.company_id = v_dup
        and d.deleted_at is null and k.deleted_at is null
        and d.status <> 'void' and k.status <> 'void'
        and d.driver_id is null and k.driver_id is null
    ) then
      raise exception 'J03: both WNS rows have an open company-level invoice for the same period; merge those by hand';
    end if;

    -- member_scopes: drop the duplicate's scope where the survivor is already scoped
    -- (org_copy_map first follows the dropped scope to the survivor's scope, so
    -- Freeze v2 still finds every mapped target row)
    update public.org_copy_map mp
       set new_id = k.id
      from public.member_scopes d
      join public.member_scopes k
        on k.membership_id = d.membership_id and k.company_id = v_surv
     where d.organisation_id = v_target and d.company_id = v_dup
       and mp.batch_id = v_batch and mp.source_table = 'member_scopes' and mp.new_id = d.id;
    delete from public.member_scopes d
     where d.organisation_id = v_target and d.company_id = v_dup
       and exists (select 1 from public.member_scopes k
                    where k.membership_id = d.membership_id and k.company_id = v_surv);

    -- route_prices: rename + deactivate colliding labels
    update public.route_prices d
       set label = d.label || ' (from ' || v_dup_name || ')', active = false
     where d.organisation_id = v_target and d.company_id = v_dup and d.deleted_at is null
       and exists (select 1 from public.route_prices k
                    where k.organisation_id = v_target and k.company_id = v_surv
                      and k.deleted_at is null and lower(k.label) = lower(d.label));

    -- repoint all 12 FKs, target org only; every row must move
    for v_ix in 1 .. array_length(v_fk_tables, 1) loop
      execute format('select count(*) from public.%I where organisation_id = $1 and %I = $2',
                     v_fk_tables[v_ix][1], v_fk_tables[v_ix][2])
        into v_expected using v_target, v_dup;
      execute format('update public.%I set %I = $1 where organisation_id = $2 and %I = $3',
                     v_fk_tables[v_ix][1], v_fk_tables[v_ix][2], v_fk_tables[v_ix][2])
        using v_surv, v_target, v_dup;
      get diagnostics v_n = row_count;
      if v_n <> v_expected then
        raise exception 'J03: % repointed % of % rows', v_fk_tables[v_ix][1], v_n, v_expected;
      end if;
      raise notice 'J03: repointed % % row(s) in %.%', v_n, 'WNS', v_fk_tables[v_ix][1], v_fk_tables[v_ix][2];
    end loop;

    -- org_copy_map: the duplicate's source row(s) now map to the survivor
    update public.org_copy_map
       set new_id = v_surv
     where batch_id = v_batch and source_table = 'companies' and new_id = v_dup;

    update public.organisations o
       set settings = o.settings || jsonb_build_object('invoice_bill_to_company_id', v_surv::text)
     where o.id = v_target and o.settings ->> 'invoice_bill_to_company_id' = v_dup::text;

    -- nothing anywhere may still reference the duplicate (catches future FK tables too)
    for v_ref in
      select c.conrelid::regclass::text as tbl, a.attname::text as col
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
      where c.contype = 'f' and c.confrelid = 'public.companies'::regclass
    loop
      execute format('select count(*) from %s where %I = $1', v_ref.tbl, v_ref.col) into v_n using v_dup;
      if v_n > 0 then
        raise exception 'J03: % row(s) in %.% still reference the duplicate company', v_n, v_ref.tbl, v_ref.col;
      end if;
    end loop;

    delete from public.companies where id = v_dup and organisation_id = v_target;

    select coalesce(sum(i.total), 0) into v_total_after from public.invoices i where i.organisation_id = v_target;
    if v_total_after is distinct from v_total_before then
      raise exception 'J03: target invoice total changed during merge (% -> %)', v_total_before, v_total_after;
    end if;
    raise notice 'J03: WNS merged: % -> % (duplicate deleted)', v_dup, v_surv;
  end if;

  -- Source rows untouched: references to the source WNS rows are unchanged.
  v_src_refs_after := 0;
  for v_ix in 1 .. array_length(v_fk_tables, 1) loop
    execute format('select count(*) from public.%I where organisation_id = any ($1) and %I = any ($2)',
                   v_fk_tables[v_ix][1], v_fk_tables[v_ix][2])
      into v_n using array[v_src_y, v_src_f], array[v_src_wns_y, v_src_wns_f];
    v_src_refs_after := v_src_refs_after + v_n;
  end loop;
  if v_src_refs_after <> v_src_refs_before then
    raise exception 'J03: source WNS references changed (% -> %)', v_src_refs_before, v_src_refs_after;
  end if;
  if not exists (select 1 from public.companies where id in (v_src_wns_y) and organisation_id = v_src_y)
     or not exists (select 1 from public.companies where id in (v_src_wns_f) and organisation_id = v_src_f) then
    raise exception 'J03: a source WNS company disappeared';
  end if;

  perform set_config('app.preserve_audit_actor', 'false', true);
end;
$run$;

commit;
