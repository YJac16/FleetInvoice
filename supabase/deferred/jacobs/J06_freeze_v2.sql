-- =============================================================================
-- J06: FREEZE v2 - lock the Jacobs source orgs once the copy is verified.
--      DEFERRED, NOT A MIGRATION. One transaction; any failed check rolls back
--      everything (including the snapshot).
--
--   Parameterised by TARGET SLUG and SNAPSHOT name:
--     app.jacobs_target_slug     default jacobs-org
--     app.jacobs_snapshot        snapshot name (default 'freeze-<slug>'); refused
--                                if it already exists
--     app.jacobs_confirm_freeze  must equal 'freeze:<slug>'
--     app.jacobs_freeze_lenient_tables  optional, comma list of tables whose
--                                UNMAPPED source rows only warn (e.g. audit_logs)
--
--   Order of work:
--    1. Resolve the target org, its copy batch and its source orgs
--       (org_copy_map). The target needs an active growth subscription.
--    2. Take the SNAPSHOT (public.org_freeze_snapshot): per source org its
--       status / deleted_at, per source membership its status / deleted_at, and
--       per-table SOURCE row counts as at this moment. Unfreeze (J07) reads it.
--    3. Checks (raise on failure):
--       a. every source row of every copied table is in org_copy_map
--          (rows created in a source org after the copy fail the freeze);
--       b. invoice map is 1:1: source invoices = map rows = distinct targets,
--          each target is an invoice of the target org with the same total,
--          subtotal and status;
--       c. mapped target rows match: per table, 1:1 tables map to as many
--          distinct target rows as the snapshot counted; de-duplicated tables
--          (companies, drivers, vehicles, ...) map every source row to an
--          existing target row; invoice / line amounts of the mapped rows equal
--          the source sums. Target rows created AFTER the copy (not mapped) are
--          counted and REPORTED, never a failure.
--    4. Source orgs -> status 'inactive'; source memberships -> status
--       'suspended'. deleted_at is left NULL everywhere (nothing is archived
--       or hidden; Unfreeze is an exact status restore).
--    5. Re-count the source rows and compare with the snapshot.
-- Undo: J07_unfreeze_v2.sql with the same slug and snapshot.
-- =============================================================================

begin;

create table if not exists public.org_freeze_snapshot (
  snapshot text not null,
  kind text not null check (kind in ('meta', 'org', 'membership', 'counts')),
  row_id uuid not null,
  source_org_id uuid,
  target_org_id uuid,
  batch_id uuid,
  prior_status text,
  prior_deleted_at timestamptz,
  counts jsonb,
  taken_at timestamptz not null default timezone('utc', now()),
  restored_at timestamptz,
  primary key (snapshot, kind, row_id)
);
alter table public.org_freeze_snapshot enable row level security;
revoke all on table public.org_freeze_snapshot from public, anon, authenticated;
grant select, insert, update, delete on table public.org_freeze_snapshot to service_role;

-- pg_temp helper: the key column a table is mapped by in org_copy_map, and the
-- map's source_table for it (own name for id tables, the parent for keyless ones).
create or replace function pg_temp.jacobs_freeze_key(p_tbl text)
returns table (key_col text, map_tbl text)
language plpgsql
as $fn$
declare
  v_rel regclass := ('public.' || quote_ident(p_tbl))::regclass;
  v_pk text[];
begin
  if exists (select 1 from pg_attribute a where a.attrelid = v_rel and a.attname = 'id' and not a.attisdropped) then
    return query select 'id'::text, p_tbl;
    return;
  end if;
  select array_agg(a.attname::text) into v_pk
    from pg_index ix join pg_attribute a on a.attrelid = ix.indrelid and a.attnum = any (ix.indkey)
   where ix.indrelid = v_rel and ix.indisprimary;
  if v_pk is null or cardinality(v_pk) <> 1 then
    raise exception 'freeze: % has no id and no single-column primary key', p_tbl;
  end if;
  return query
    select v_pk[1], (select r.relname::text from pg_class r where r.oid = c.confrelid)
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.conrelid = v_rel and c.contype = 'f' and cardinality(c.conkey) = 1 and a.attname = v_pk[1]
     limit 1;
  if not found then
    raise exception 'freeze: % key % has no parent foreign key', p_tbl, v_pk[1];
  end if;
end;
$fn$;

do $freeze$
declare
  v_slug text := coalesce(nullif(current_setting('app.jacobs_target_slug', true), ''), 'jacobs-org');
  v_snap text;
  v_target uuid;
  v_batch uuid;
  v_sources uuid[];
  v_lenient text[] := coalesce(string_to_array(replace(nullif(current_setting('app.jacobs_freeze_lenient_tables', true), ''), ' ', ''), ','), '{}');
  v_now timestamptz := timezone('utc', now());
  v_nil constant uuid := '00000000-0000-0000-0000-000000000000';
  v_tables constant text[] := array[
    'companies', 'areas', 'sites', 'pickup_points', 'locations', 'routes', 'route_stops', 'schedules',
    'employees', 'drivers', 'vehicles', 'driver_vehicle_assignments', 'driver_invoice_print_overrides',
    'driver_presence', 'driver_no_trip_days', 'driver_documents', 'vehicle_documents', 'member_scopes',
    'rate_cards', 'route_prices', 'pay_rates', 'trips', 'trip_assignments', 'trip_events', 'trip_passengers',
    'trip_audit', 'trip_billing_overrides', 'trip_driver_submission_snapshots', 'attendance_events',
    'fuel_fillups', 'payroll_runs', 'payroll_lines', 'driver_inbox_notifications',
    'admin_inbox_notifications', 'invoices', 'invoice_lines', 'maintenance_categories', 'suppliers',
    'workshop_bills', 'workshop_bill_lines', 'audit_logs',
    -- 00098-00121 (id / parent keyed; mapped through org_copy_map)
    'org_vehicle_categories', 'maintenance_service_types', 'maintenance_intervals',
    'maintenance_vehicle_intervals', 'org_custom_field_defs', 'incidents', 'incident_parties',
    'incident_injuries', 'incident_photos', 'incident_quotes', 'incident_events', 'incident_financials',
    'geofences', 'geofence_events', 'gps_points'];
  -- 00098-00121 config-style tables (composite keys; verified by key, see 3d)
  v_cfg constant text[] := array[
    'org_settings', 'org_invoice_banking', 'org_role_modules', 'org_required_driver_docs',
    'dashboard_role_defaults', 'notification_org_defaults', 'custom_field_values', 'gps_last_positions'];
  -- org-scoped tables the copy deliberately does not carry (operational / per-user / generated)
  v_skip constant text[] := array[
    'organisation_members', 'invitations', 'notification_outbox', 'qr_tokens', 'compliance_alerts_sent',
    'compliance_scan_events', 'compliance_scan_quota', 'compliance_scan_temp_objects',
    'compliance_storage_purge_queue', 'push_deliveries', 'push_subscriptions', 'notification_reads',
    'notification_user_prefs', 'notification_user_settings', 'dashboard_user_prefs', 'white_label_configs',
    'subscriptions', 'org_copy_map', 'fuel_fillup_price_events'];
  -- tables whose source rows may legitimately collapse onto one target row
  v_dedupe constant text[] := array[
    'companies', 'drivers', 'vehicles', 'suppliers', 'maintenance_categories', 'locations', 'employees',
    'route_prices', 'member_scopes', 'org_vehicle_categories', 'maintenance_service_types',
    'maintenance_intervals', 'maintenance_vehicle_intervals'];
  v_all text[];
  v_tbl text;
  v_key text;
  v_ptbl text;
  v_counts jsonb := '{}'::jsonb;
  v_recount jsonb := '{}'::jsonb;
  v_n bigint;
  v_m bigint;
  v_unmapped bigint;
  v_total_unmapped bigint := 0;
  v_bad bigint;
  v_post bigint;
  v_post_total bigint := 0;
  v_src_sum numeric;
  v_tgt_sum numeric;
  v_agg text;
  v_ref record;
  v_unh record;
  v_cols text;
  v_cond text;
begin
  v_all := v_tables || v_cfg;
  -- 1. resolve -----------------------------------------------------------------
  select o.id into v_target from public.organisations o
   where o.slug = v_slug and o.deleted_at is null and o.status = 'active';
  if v_target is null then
    raise exception 'freeze: no active org with slug %', v_slug;
  end if;
  if coalesce(current_setting('app.jacobs_confirm_freeze', true), '') <> 'freeze:' || v_slug then
    raise exception 'freeze: set app.jacobs_confirm_freeze = ''freeze:%''', v_slug;
  end if;
  v_snap := coalesce(nullif(current_setting('app.jacobs_snapshot', true), ''), 'freeze-' || v_slug);
  if exists (select 1 from public.org_freeze_snapshot z where z.snapshot = v_snap) then
    raise exception 'freeze: snapshot % already exists (unfreeze it or pick another name)', v_snap;
  end if;
  select m.batch_id into v_batch from public.org_copy_map m
   where m.source_table = 'organisations' and m.new_id = v_target
   order by m.created_at desc limit 1;
  if v_batch is null then
    raise exception 'freeze: % has no org_copy_map batch', v_slug;
  end if;
  select array_agg(m.source_org_id order by m.created_at, m.source_org_id) into v_sources
    from public.org_copy_map m where m.batch_id = v_batch and m.source_table = 'organisations';
  if 'a1000000-0000-4000-8000-000000000001' = any (v_sources) or v_target = any (v_sources) then
    raise exception 'freeze: refusing (Cape Shuttle Ops or the target itself is a source)';
  end if;
  if exists (select 1 from public.organisations o where o.id = any (v_sources) and (o.status <> 'active' or o.deleted_at is not null)) then
    raise exception 'freeze: a source org is not active (already frozen or archived?)';
  end if;
  if not exists (
    select 1 from public.subscriptions sub join public.plans pl on pl.id = sub.plan_id
     where sub.organisation_id = v_target and sub.status = 'active' and pl.code = 'growth'
  ) then
    raise exception 'freeze: target has no active growth subscription';
  end if;

  -- 2. snapshot (taken now, before any change) ------------------------------------
  foreach v_tbl in array v_all loop
    if to_regclass('public.' || v_tbl) is not null then
      execute format('select count(*) from public.%I where organisation_id = any ($1)', v_tbl) into v_n using v_sources;
      v_counts := v_counts || jsonb_build_object(v_tbl, v_n);
    end if;
  end loop;
  insert into public.org_freeze_snapshot (snapshot, kind, row_id, target_org_id, batch_id, counts, taken_at)
  values (v_snap, 'meta', v_nil, v_target, v_batch, jsonb_build_object('slug', v_slug, 'sources', to_jsonb(v_sources)), v_now);
  insert into public.org_freeze_snapshot (snapshot, kind, row_id, target_org_id, batch_id, counts, taken_at)
  values (v_snap, 'counts', v_nil, v_target, v_batch, v_counts, v_now);
  insert into public.org_freeze_snapshot (snapshot, kind, row_id, source_org_id, target_org_id, batch_id, prior_status, prior_deleted_at, taken_at)
  select v_snap, 'org', o.id, o.id, v_target, v_batch, o.status::text, o.deleted_at, v_now
    from public.organisations o where o.id = any (v_sources);
  insert into public.org_freeze_snapshot (snapshot, kind, row_id, source_org_id, target_org_id, batch_id, prior_status, prior_deleted_at, taken_at)
  select v_snap, 'membership', m.id, m.organisation_id, v_target, v_batch, m.status::text, m.deleted_at, v_now
    from public.organisation_members m where m.organisation_id = any (v_sources);

  -- 3a. every source row mapped ------------------------------------------------------
  --     Tables with an id key are mapped row by row. The four keyless tables
  --     (driver_invoice_print_overrides, driver_presence, trip_billing_overrides,
  --     trip_driver_submission_snapshots) are keyed by their parent (driver_id /
  --     trip_id): their key must be mapped through that parent table.
  foreach v_tbl in array v_tables loop
    continue when to_regclass('public.' || v_tbl) is null;
    select k.key_col, k.map_tbl into v_key, v_ptbl from pg_temp.jacobs_freeze_key(v_tbl) k;
    execute format(
      'select count(*) from public.%I x where x.organisation_id = any ($1)
         and not exists (select 1 from public.org_copy_map m
                          where m.batch_id = $2 and m.source_table = %L and m.source_id = x.%I)',
      v_tbl, v_ptbl, v_key) into v_unmapped using v_sources, v_batch;
    if v_unmapped > 0 then
      if v_tbl = any (v_lenient) then
        raise notice 'freeze: WARNING % unmapped source row(s) in % (lenient)', v_unmapped, v_tbl;
      else
        raise exception 'freeze: % source row(s) in % are not mapped (created after the copy?)', v_unmapped, v_tbl;
      end if;
    end if;
  end loop;
  -- memberships: every live source membership has a mapped target membership
  select count(*) into v_unmapped
    from public.organisation_members m
   where m.organisation_id = any (v_sources) and m.deleted_at is null
     and not exists (select 1 from public.org_copy_map mp
                      join public.organisation_members tm on tm.id = mp.new_id and tm.organisation_id = v_target
                     where mp.batch_id = v_batch and mp.source_table = 'organisation_members' and mp.source_id = m.id);
  if v_unmapped > 0 then
    raise exception 'freeze: % source membership(s) have no target membership', v_unmapped;
  end if;

  -- 3b. invoice map is 1:1 -----------------------------------------------------------
  select count(*) into v_n from public.invoices where organisation_id = any (v_sources);
  select count(*), count(distinct new_id) into v_m, v_bad
    from public.org_copy_map where batch_id = v_batch and source_table = 'invoices';
  if v_n <> v_m or v_n <> v_bad then
    raise exception 'freeze: invoice map is not 1:1 (source %, map rows %, distinct targets %)', v_n, v_m, v_bad;
  end if;
  select count(*) into v_bad
    from public.invoices src
    left join public.org_copy_map mp on mp.batch_id = v_batch and mp.source_table = 'invoices' and mp.source_id = src.id
    left join public.invoices tgt on tgt.id = mp.new_id and tgt.organisation_id = v_target
   where src.organisation_id = any (v_sources)
     and (tgt.id is null or tgt.total <> src.total or tgt.subtotal <> src.subtotal
          or tgt.status <> src.status or tgt.deleted_at is distinct from src.deleted_at);
  if v_bad > 0 then
    raise exception 'freeze: % invoice(s) differ between source and mapped target (total / subtotal / status / deleted_at)', v_bad;
  end if;

  -- 3c. mapped target rows match -----------------------------------------------------
  foreach v_tbl in array v_tables loop
    continue when to_regclass('public.' || v_tbl) is null;
    select k.key_col, k.map_tbl into v_key, v_ptbl from pg_temp.jacobs_freeze_key(v_tbl) k;
    v_n := (v_counts ->> v_tbl)::bigint;
    -- distinct target keys the source rows of this table map to
    execute format(
      'select count(distinct mp.new_id) from public.%I x
         join public.org_copy_map mp on mp.batch_id = $1 and mp.source_table = %L and mp.source_id = x.%I
        where x.organisation_id = any ($2)', v_tbl, v_ptbl, v_key)
      into v_m using v_batch, v_sources;
    -- ... and how many of those exist in the target org
    execute format(
      'select count(*) from (select distinct mp.new_id from public.%I x
                               join public.org_copy_map mp on mp.batch_id = $1 and mp.source_table = %L and mp.source_id = x.%I
                              where x.organisation_id = any ($2)) q
         join public.%I y on y.%I = q.new_id and y.organisation_id = $3', v_tbl, v_ptbl, v_key, v_tbl, v_key)
      into v_bad using v_batch, v_sources, v_target;
    if v_bad <> v_m then
      raise exception 'freeze: % of % mapped target % row(s) are missing from the target org', v_m - v_bad, v_m, v_tbl;
    end if;
    if v_tbl = any (v_dedupe) or v_ptbl = any (v_dedupe) then
      if (v_n > 0 and v_m = 0) or v_m > v_n then
        raise exception 'freeze: % maps % distinct target rows for % source rows', v_tbl, v_m, v_n;
      end if;
    elsif v_m <> v_n then
      raise exception 'freeze: % source rows (snapshot) but % mapped target rows in %', v_n, v_m, v_tbl;
    end if;
    execute format('select count(*) from public.%I where organisation_id = $1', v_tbl) into v_post using v_target;
    v_post := v_post - v_m;
    if v_post > 0 then
      v_post_total := v_post_total + v_post;
      raise notice 'freeze: % target row(s) in % were created after the copy (reported, not a failure)', v_post, v_tbl;
    end if;
  end loop;

  -- 3d. config-style tables: every source key (or banking block) exists in the target ----
  foreach v_tbl in array v_cfg loop
    continue when to_regclass('public.' || v_tbl) is null;
    v_n := (v_counts ->> v_tbl)::bigint;
    continue when v_n = 0;
    if v_tbl = 'org_invoice_banking' then
      -- Fadia's default stays the target default; Yaseen's default moved to owner 'yaseen'.
      select count(*) into v_bad from public.org_invoice_banking sb
       where sb.organisation_id = any (v_sources)
         and not exists (select 1 from public.org_invoice_banking tb
                          where tb.organisation_id = v_target and tb.banking = sb.banking);
      if v_bad > 0 then
        raise exception 'freeze: % org_invoice_banking block(s) of the source orgs are not in the target (copied value changed or missing)', v_bad;
      end if;
    elsif v_tbl = 'custom_field_values' then
      select count(*) into v_bad from (
        select distinct fm.new_id as fid, coalesce(em.new_id, x.entity_id) as eid
          from public.custom_field_values x
          join public.org_copy_map fm on fm.batch_id = v_batch and fm.source_table = 'org_custom_field_defs' and fm.source_id = x.field_id
          left join public.org_copy_map em on em.batch_id = v_batch and em.source_table in ('drivers', 'vehicles') and em.source_id = x.entity_id
         where x.organisation_id = any (v_sources)) k
       where not exists (select 1 from public.custom_field_values t
                          where t.organisation_id = v_target and t.field_id = k.fid and t.entity_id = k.eid);
      if v_bad > 0 then
        raise exception 'freeze: % custom_field_values row(s) are missing from the target', v_bad;
      end if;
    elsif v_tbl = 'gps_last_positions' then
      select count(*) into v_bad from (
        select distinct dm.new_id as did
          from public.gps_last_positions x
          join public.org_copy_map dm on dm.batch_id = v_batch and dm.source_table = 'drivers' and dm.source_id = x.driver_id
         where x.organisation_id = any (v_sources)) k
       where not exists (select 1 from public.gps_last_positions t where t.organisation_id = v_target and t.driver_id = k.did);
      if v_bad > 0 then
        raise exception 'freeze: % gps_last_positions row(s) are missing from the target', v_bad;
      end if;
    else
      -- composite key (organisation_id + other columns): each key must exist in the target
      select string_agg(quote_ident(a.attname::text), ', ' order by a.attnum),
             string_agg(format('t.%1$I = k.%1$I', a.attname), ' and ' order by a.attnum)
        into v_cols, v_cond
        from pg_index ix join pg_attribute a on a.attrelid = ix.indrelid and a.attnum = any (ix.indkey)
       where ix.indrelid = ('public.' || quote_ident(v_tbl))::regclass and ix.indisprimary
         and a.attname <> 'organisation_id';
      execute format(
        'select count(*) from (select distinct %s from public.%I x where x.organisation_id = any ($1)) k
          where not exists (select 1 from public.%I t where t.organisation_id = $2 and %s)',
        coalesce(v_cols, '1 as _k'), v_tbl, v_tbl, coalesce(v_cond, 'true'))
        into v_bad using v_sources, v_target;
      if v_bad > 0 then
        raise exception 'freeze: % source key(s) of % are missing from the target', v_bad, v_tbl;
      end if;
    end if;
    execute format('select count(*) from public.%I where organisation_id = $1', v_tbl) into v_m using v_target;
    raise notice 'freeze: % checked (% source row(s), % target row(s))', v_tbl, v_n, v_m;
  end loop;

  -- 3e. any org-scoped table the freeze does not know about must be empty in the sources ---
  for v_unh in
    select c.relname::text as tbl
      from pg_class c
      join pg_attribute a on a.attrelid = c.oid and a.attname = 'organisation_id' and not a.attisdropped
     where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
       and c.relname::text <> all (v_all || v_skip)
     order by 1
  loop
    execute format('select count(*) from public.%I where organisation_id = any ($1)', v_unh.tbl) into v_n using v_sources;
    if v_n > 0 then
      if v_unh.tbl = any (v_lenient) then
        raise notice 'freeze: WARNING % has % source row(s) the copy does not handle (lenient)', v_unh.tbl, v_n;
      else
        raise exception 'freeze: table % has % source row(s) but is not copied / verified by the freeze; extend J01 + J06 first', v_unh.tbl, v_n;
      end if;
    end if;
  end loop;
  for v_ref in
    select * from (values
      ('invoices', 'coalesce(sum(total), 0)'),
      ('invoices', 'coalesce(sum(subtotal), 0)'),
      ('invoice_lines', 'coalesce(sum(amount), 0)'),
      ('invoice_lines', 'coalesce(sum(unit_price * quantity), 0)'),
      ('invoice_lines', 'count(*) filter (where price_overridden)'),
      ('trips', 'coalesce(sum(manual_unit_price), 0)')
    ) as c(tbl, agg)
  loop
    v_tbl := v_ref.tbl;
    v_agg := v_ref.agg;
    execute format('select %s from public.%I where organisation_id = any ($1)', v_agg, v_tbl) into v_src_sum using v_sources;
    execute format(
      'select %s from public.%I x where x.organisation_id = $1 and x.id in
         (select mp.new_id from public.org_copy_map mp where mp.batch_id = $2 and mp.source_table = %L)',
      v_agg, v_tbl, v_tbl) into v_tgt_sum using v_target, v_batch;
    if v_src_sum is distinct from v_tgt_sum then
      raise exception 'freeze: % % differs (source %, mapped target %)', v_tbl, v_agg, v_src_sum, v_tgt_sum;
    end if;
  end loop;

  -- 4. freeze ----------------------------------------------------------------------------
  update public.organisation_members set status = 'suspended'
   where organisation_id = any (v_sources) and status <> 'suspended';
  update public.organisations set status = 'inactive' where id = any (v_sources);

  -- 5. nothing moved under us ----------------------------------------------------------
  foreach v_tbl in array v_all loop
    if to_regclass('public.' || v_tbl) is not null then
      execute format('select count(*) from public.%I where organisation_id = any ($1)', v_tbl) into v_n using v_sources;
      v_recount := v_recount || jsonb_build_object(v_tbl, v_n);
    end if;
  end loop;
  if v_recount <> v_counts then
    raise exception 'freeze: source counts changed during the freeze (% vs %)', v_counts, v_recount;
  end if;

  raise notice 'freeze: % frozen; snapshot %, sources %, % post-copy target row(s) reported',
    v_slug, v_snap, v_sources, v_post_total;
end;
$freeze$;

commit;
