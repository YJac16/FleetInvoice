-- =============================================================================
-- J05: Mansur tagging + invoice banking, in the Jacobs target org ONLY.
--      DEFERRED, NOT A MIGRATION. Needs 00125 (owner tag 'mansur') and a copy
--      run (J01 + J03). Idempotent. Source orgs are only read.
--
--   1. Tag Freddy (driver) and vehicle 9116WP with owner_tag = 'mansur'.
--      (Existing invoices are not re-tagged: a driver-week invoice resolves
--      its owner from the driver, lib/owner-tag.ts resolveInvoiceOwner.)
--   2. target.settings.invoice_print := Fadia Org's settings.invoice_print, and the
--      target org default banking (org_invoice_banking owner '') := Fadia's
--      (Shaheed, ABSA ...0256). J01 already copies it; this re-asserts it.
--   3. Per-driver banking overrides (driver_invoice_print_overrides) in the target:
--        Freddy                       Fadia Org's override (ABSA ...0332, Mansur Jacobs)
--        EVERY live driver copied     Yaseen Org's banking block (FNB ...3170), from
--        from the Yaseen source org   org_invoice_banking('') else settings.invoice_print.
--                                     Live: Yaseen Jacobs, Paulin, Yaseen Driver (and any
--                                     other driver in that org), so none of them can fall
--                                     back to Shaheed's org default.
--      An override that already has a banking block is kept (live: must end 3170).
--      The issuer too: when an override has neither `contact` nor `supplier` (including
--      overrides that already carry banking), the Yaseen Org's
--      settings.invoice_print.contact is added as the override's `contact`, so these
--      invoices print the Yaseen issuer instead of Shaheed Jacobs (the shape the app's
--      resolveInvoicePrintSettings / parseDriverInvoicePrintOverride reads). Live
--      asserts every Yaseen-source override's contact name = the Yaseen source contact name.
--   3c. Owner tags: copied target drivers / vehicles that still have a NULL owner_tag
--      (and are not deleted) get 'yaseen' (copied from the Yaseen Org) or 'fadia' (from
--      the Fadia Org), except Freddy and the Mansur vehicle (-> 'mansur'). Rows merged
--      from BOTH source orgs are left untagged (NOTICE). Prior values are snapshotted.
--   3c. Company-level (driver_id null) invoices copied from the Yaseen source org must keep
--      printing the Yaseen issuer + FNB banking (they have no driver, so no override
--      applies and they would print the org default, Shaheed ABSA ...0256). The app
--      (companyInvoiceOwnerOverride, print page + send-email route) uses, for a
--      driver_id-null invoice with owner_tag T, settings.invoice_print.owners.T when it has
--      company_invoices = true. J05 therefore:
--        * stamps owner_tag 'yaseen' on every live, driver_id-null target invoice mapped
--          (org_copy_map) from the Yaseen source org whose owner_tag is NULL (an existing
--          'yaseen' stays; any other tag fails live). No other invoice column changes.
--        * writes owners.yaseen = {contact, supplier (if the source has one), company_invoices:true}
--          into the target settings.invoice_print (the Yaseen source's issuer), and the
--          Yaseen banking block into org_invoice_banking(target, 'yaseen').
--      invoices stay driver_id null; generate_* functions are untouched.
--   4. Before the first change J05 saves the prior state it is about to overwrite in
--      public.jacobs_j05_snapshot (first state wins, so a re-run never clobbers it);
--      rollback-J05 restores exactly that.
--   Live runs assert the account-number suffixes (0256 / 0332 / 3170); a mismatch
--   raises and rolls everything back. Demo runs (fake DEMO-ACC data) assert
--   presence only.
--
--   PARAMETERS
--     app.jacobs_mode  'demo' | 'live'                                 (required)
--     app.jacobs_target_slug  (default jacobs-org)
--     app.jacobs_src_yaseen, app.jacobs_src_fadia   source org ids
--          (demo default: 5eed...0001 / 5eed...0002; live: required)
--     app.jacobs_driver_freddy  exact full name (live default Freddy; demo 'Freddy Demo')
--     app.jacobs_yaseen_drivers comma list of names that MUST exist among the drivers
--          copied from the Yaseen Org (live default 'Yaseen Jacobs,Paulin,Yaseen Driver';
--          demo default 'Yaseen Demo,Paulin Demo'). All other Yaseen-Org drivers get the
--          override too.
--     app.jacobs_mansur_vehicle  registration (live default 9116WP,
--          demo default CA-DEMO-F2); compared with spaces/case ignored
--     app.jacobs_confirm_live = 'tag-live' (live only)
-- Undo: rollback-J05_mansur_tags_and_banking.sql (exact restore from the snapshot)
-- =============================================================================

begin;

create table if not exists public.jacobs_j05_snapshot (
  target_org_id uuid not null,
  kind text not null,
  row_key text not null,
  prior jsonb not null,
  saved_at timestamptz not null default timezone('utc', now()),
  primary key (target_org_id, kind, row_key)
);
alter table public.jacobs_j05_snapshot enable row level security;
revoke all on public.jacobs_j05_snapshot from public, anon, authenticated;
grant select, insert, update, delete on public.jacobs_j05_snapshot to service_role;

do $j05$
declare
  v_mode text := lower(coalesce(nullif(current_setting('app.jacobs_mode', true), ''), ''));
  v_slug text := coalesce(nullif(current_setting('app.jacobs_target_slug', true), ''), 'jacobs-org');
  v_target uuid;
  v_src_y uuid;
  v_src_f uuid;
  v_batch uuid;
  v_freddy text;
  v_required text[];
  v_reg text;
  v_drv uuid;
  v_src_drv uuid;
  v_ovr jsonb;
  v_ip jsonb;
  v_bank jsonb;
  v_fad_bank jsonb;
  v_veh uuid;
  v_actor uuid;
  v_has_banking_tbl boolean := to_regclass('public.org_invoice_banking') is not null;
  v_acct text;
  v_name text;
  v_row record;
  v_prior record;
  v_src_contact jsonb;
  v_new jsonb;
  v_tbl text;
  v_ix int;
  v_tag text;
  v_own uuid;
  v_oth uuid;
  v_kind text;
  v_cnt int;
  v_src_supplier jsonb;
  v_owner_blk jsonb;
  v_n int;
begin
  if v_mode = 'demo' then
    if not (
      exists (select 1 from public.organisations where id = 'a1000000-0000-4000-8000-000000000001')
      or current_database() = 'workops_audit'
    ) then
      raise notice 'J05: demo mode but not the goops-demo / local test database; skipped';
      return;
    end if;
    v_src_y := coalesce(nullif(current_setting('app.jacobs_src_yaseen', true), '')::uuid, '5eed0000-0000-4000-8000-000000000001');
    v_src_f := coalesce(nullif(current_setting('app.jacobs_src_fadia', true), '')::uuid, '5eed0000-0000-4000-8000-000000000002');
    v_freddy := coalesce(nullif(current_setting('app.jacobs_driver_freddy', true), ''), 'Freddy Demo');
    v_required := string_to_array(coalesce(nullif(current_setting('app.jacobs_yaseen_drivers', true), ''), 'Yaseen Demo,Paulin Demo'), ',');
    v_reg := coalesce(nullif(current_setting('app.jacobs_mansur_vehicle', true), ''), 'CA-DEMO-F2');
  elsif v_mode = 'live' then
    if coalesce(current_setting('app.jacobs_confirm_live', true), '') <> 'tag-live' then
      raise exception 'J05: live mode needs app.jacobs_confirm_live = ''tag-live''';
    end if;
    v_src_y := nullif(current_setting('app.jacobs_src_yaseen', true), '')::uuid;
    v_src_f := nullif(current_setting('app.jacobs_src_fadia', true), '')::uuid;
    if v_src_y is null or v_src_f is null then
      raise exception 'J05: live mode needs app.jacobs_src_yaseen and app.jacobs_src_fadia';
    end if;
    v_freddy := coalesce(nullif(current_setting('app.jacobs_driver_freddy', true), ''), 'Freddy');
    v_required := string_to_array(coalesce(nullif(current_setting('app.jacobs_yaseen_drivers', true), ''), 'Yaseen Jacobs,Paulin,Yaseen Driver'), ',');
    v_reg := coalesce(nullif(current_setting('app.jacobs_mansur_vehicle', true), ''), '9116WP');
  else
    raise exception 'J05: set app.jacobs_mode to demo or live (got %)', nullif(v_mode, '');
  end if;

  select o.id into v_target from public.organisations o where o.slug = v_slug and o.deleted_at is null;
  if v_target is null then
    raise exception 'J05: no active org with slug %', v_slug;
  end if;
  if v_target in (v_src_y, v_src_f, 'a1000000-0000-4000-8000-000000000001') then
    raise exception 'J05: target must be the copied Jacobs org, not a source org or Cape Shuttle Ops';
  end if;
  select m.batch_id into v_batch from public.org_copy_map m
   where m.source_table = 'organisations' and m.new_id = v_target and m.source_org_id = v_src_f
   order by m.created_at desc limit 1;
  if v_batch is null then
    raise exception 'J05: % was not copied from the given Fadia source org', v_slug;
  end if;
  select o.created_by into v_actor from public.organisations o where o.id = v_target;
  perform set_config('app.preserve_audit_actor', 'true', true);

  -- 1. Mansur tags --------------------------------------------------------------
  if (select count(*) from public.drivers d where d.organisation_id = v_target and d.deleted_at is null
        and lower(btrim(d.full_name)) = lower(btrim(v_freddy))) <> 1 then
    raise exception 'J05: driver "%" must match exactly one live driver in the target', v_freddy;
  end if;
  select d.id into v_drv from public.drivers d
   where d.organisation_id = v_target and d.deleted_at is null
     and lower(btrim(d.full_name)) = lower(btrim(v_freddy));
  insert into public.jacobs_j05_snapshot (target_org_id, kind, row_key, prior)
  select v_target, 'driver_tag', d.id::text, jsonb_build_object('owner_tag', d.owner_tag)
    from public.drivers d where d.id = v_drv
  on conflict do nothing;
  update public.drivers set owner_tag = 'mansur' where id = v_drv;

  if (select count(*) from public.vehicles vh where vh.organisation_id = v_target and vh.deleted_at is null
        and upper(regexp_replace(vh.registration_number, '\s', '', 'g')) = upper(regexp_replace(v_reg, '\s', '', 'g'))) <> 1 then
    raise exception 'J05: vehicle "%" must match exactly one live vehicle in the target', v_reg;
  end if;
  select vh.id into v_veh from public.vehicles vh
   where vh.organisation_id = v_target and vh.deleted_at is null
     and upper(regexp_replace(vh.registration_number, '\s', '', 'g')) = upper(regexp_replace(v_reg, '\s', '', 'g'));
  insert into public.jacobs_j05_snapshot (target_org_id, kind, row_key, prior)
  select v_target, 'vehicle_tag', vh.id::text, jsonb_build_object('owner_tag', vh.owner_tag)
    from public.vehicles vh where vh.id = v_veh
  on conflict do nothing;
  update public.vehicles set owner_tag = 'mansur' where id = v_veh;

  -- 1b. NULL owner tags on copied, live rows: by source org (never Freddy / the Mansur vehicle)
  foreach v_tbl in array array['drivers', 'vehicles'] loop
    v_kind := case when v_tbl = 'drivers' then 'driver_tag' else 'vehicle_tag' end;
    for v_ix in 1 .. 2 loop
      v_tag := case when v_ix = 1 then 'yaseen' else 'fadia' end;
      v_own := case when v_ix = 1 then v_src_y else v_src_f end;
      v_oth := case when v_ix = 1 then v_src_f else v_src_y end;
      execute format(
        'insert into public.jacobs_j05_snapshot (target_org_id, kind, row_key, prior)
         select $1, $6, x.id::text, jsonb_build_object(''owner_tag'', x.owner_tag)
           from public.%1$I x
          where x.organisation_id = $1 and x.deleted_at is null and x.owner_tag is null
            and x.id <> all (array[$4, $5])
            and exists (select 1 from public.org_copy_map m where m.batch_id = $2 and m.source_table = %2$L
                         and m.new_id = x.id and m.source_org_id = $3)
            and not exists (select 1 from public.org_copy_map m where m.batch_id = $2 and m.source_table = %2$L
                             and m.new_id = x.id and m.source_org_id = $7)
         on conflict do nothing', v_tbl, v_tbl)
        using v_target, v_batch, v_own, v_drv, v_veh, v_kind, v_oth;
      execute format(
        'update public.%1$I x set owner_tag = %3$L
          where x.organisation_id = $1 and x.deleted_at is null and x.owner_tag is null
            and x.id <> all (array[$4, $5])
            and exists (select 1 from public.org_copy_map m where m.batch_id = $2 and m.source_table = %2$L
                         and m.new_id = x.id and m.source_org_id = $3)
            and not exists (select 1 from public.org_copy_map m where m.batch_id = $2 and m.source_table = %2$L
                             and m.new_id = x.id and m.source_org_id = $6)', v_tbl, v_tbl, v_tag)
        using v_target, v_batch, v_own, v_drv, v_veh, v_oth;
      get diagnostics v_cnt = row_count;
      raise notice 'J05: % % row(s) tagged %', v_cnt, v_tbl, v_tag;
    end loop;
    execute format(
      'select count(*) from public.%I x where x.organisation_id = $1 and x.deleted_at is null and x.owner_tag is null', v_tbl)
      into v_cnt using v_target;
    if v_cnt > 0 then
      raise notice 'J05: % live % row(s) in the target still have no owner tag (merged from both source orgs, or not copied)', v_cnt, v_tbl;
    end if;
  end loop;

  -- 2. settings.invoice_print + org default banking from Fadia Org --------------------
  insert into public.jacobs_j05_snapshot (target_org_id, kind, row_key, prior)
  select v_target, 'org_settings', v_target::text,
         jsonb_build_object('invoice_print', o.settings -> 'invoice_print')
    from public.organisations o where o.id = v_target
  on conflict do nothing;
  select o.settings -> 'invoice_print' into v_ip from public.organisations o where o.id = v_src_f;
  if v_ip is not null and jsonb_typeof(v_ip) = 'object' then
    update public.organisations
       set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('invoice_print', v_ip)
     where id = v_target;
  else
    raise notice 'J05: Fadia Org has no settings.invoice_print (00118 moved banking to org_invoice_banking); target settings unchanged';
  end if;
  if v_has_banking_tbl then
    insert into public.jacobs_j05_snapshot (target_org_id, kind, row_key, prior)
    select v_target, 'org_banking', '',
           coalesce((select jsonb_build_object('exists', true, 'banking', b.banking)
                       from public.org_invoice_banking b
                      where b.organisation_id = v_target and b.owner_tag = ''),
                    jsonb_build_object('exists', false))
    on conflict do nothing;
    select b.banking into v_fad_bank from public.org_invoice_banking b
     where b.organisation_id = v_src_f and b.owner_tag = '';
    if v_fad_bank is not null then
      insert into public.org_invoice_banking (organisation_id, owner_tag, banking)
      values (v_target, '', v_fad_bank)
      on conflict (organisation_id, owner_tag) do update
        set banking = excluded.banking, updated_at = timezone('utc', now());
    end if;
  end if;

  -- 3a. Freddy's override (Fadia Org; ABSA ...0332) ----------------------------------
  --     (v_drv is still Freddy's target driver id)
  v_src_drv := (select m.source_id from public.org_copy_map m
                 where m.batch_id = v_batch and m.source_table = 'drivers' and m.new_id = v_drv
                   and m.source_org_id = v_src_f order by m.created_at limit 1);
  select p.settings into v_ovr from public.driver_invoice_print_overrides p where p.driver_id = v_drv;
  if v_ovr is null or jsonb_typeof(v_ovr -> 'banking') is distinct from 'object' then
    select p.settings into v_ovr from public.driver_invoice_print_overrides p
     where p.driver_id = v_src_drv and p.organisation_id = v_src_f;
    if v_ovr is null or jsonb_typeof(v_ovr -> 'banking') is distinct from 'object' then
      raise exception 'J05: no banking override found for % (source driver %)', v_freddy, v_src_drv;
    end if;
    insert into public.jacobs_j05_snapshot (target_org_id, kind, row_key, prior)
    select v_target, 'override', v_drv::text,
           coalesce((select jsonb_build_object('exists', true, 'settings', p.settings)
                       from public.driver_invoice_print_overrides p where p.driver_id = v_drv),
                    jsonb_build_object('exists', false))
    on conflict do nothing;
    insert into public.driver_invoice_print_overrides (driver_id, organisation_id, settings, updated_by)
    values (v_drv, v_target, v_ovr, v_actor)
    on conflict (driver_id) do update set settings = excluded.settings;
    raise notice 'J05: banking override for % filled from the source', v_freddy;
  else
    raise notice 'J05: banking override for % already present (kept)', v_freddy;
  end if;
  if v_mode = 'live' then
    v_acct := (select p.settings -> 'banking' ->> 'account_number'
                 from public.driver_invoice_print_overrides p where p.driver_id = v_drv);
    if v_acct is null or right(regexp_replace(v_acct, '\s', '', 'g'), 4) <> '0332' then
      raise exception 'J05: % account number does not end in 0332', v_freddy;
    end if;
  end if;

  -- 3b. EVERY driver copied from the Yaseen Org gets the Yaseen banking block --------
  v_bank := (select o.settings -> 'invoice_print' -> 'banking' from public.organisations o where o.id = v_src_y);
  if v_has_banking_tbl then
    v_bank := coalesce(
      (select b.banking from public.org_invoice_banking b where b.organisation_id = v_src_y and b.owner_tag = ''),
      v_bank);
  end if;
  if v_bank is null or jsonb_typeof(v_bank) <> 'object' or v_bank = '{}'::jsonb then
    raise exception 'J05: the Yaseen Org has no banking block (org_invoice_banking / settings.invoice_print)';
  end if;
  if v_mode = 'live' and right(regexp_replace(coalesce(v_bank ->> 'account_number', ''), '\s', '', 'g'), 4) <> '3170' then
    raise exception 'J05: the Yaseen Org banking account number does not end in 3170';
  end if;

  -- the Yaseen Org's issuer (letterhead / contact) for the same overrides
  v_src_contact := (select o.settings -> 'invoice_print' -> 'contact' from public.organisations o where o.id = v_src_y);
  if v_src_contact is null or jsonb_typeof(v_src_contact) <> 'object'
     or nullif(btrim(coalesce(v_src_contact ->> 'name', '')), '') is null then
    if v_mode = 'live' then
      raise exception 'J05: the Yaseen Org has no settings.invoice_print.contact.name to use as the issuer';
    end if;
    raise notice 'J05: the Yaseen Org has no invoice_print contact; overrides keep banking only';
    v_src_contact := null;
  end if;

  -- every required name must be a live target driver that came from the Yaseen Org
  foreach v_name in array v_required loop
    if not exists (
      select 1 from public.drivers d
       where d.organisation_id = v_target and d.deleted_at is null
         and lower(btrim(d.full_name)) = lower(btrim(v_name))
         and exists (select 1 from public.org_copy_map m
                      where m.batch_id = v_batch and m.source_table = 'drivers' and m.new_id = d.id
                        and m.source_org_id = v_src_y)
    ) then
      raise exception 'J05: required Yaseen-Org driver "%" not found among the drivers copied from the Yaseen Org', btrim(v_name);
    end if;
  end loop;

  for v_row in
    select d.id, d.full_name,
           exists (select 1 from public.org_copy_map m
                    where m.batch_id = v_batch and m.source_table = 'drivers' and m.new_id = d.id
                      and m.source_org_id = v_src_f) as also_fadia
      from public.drivers d
     where d.organisation_id = v_target and d.deleted_at is null
       and exists (select 1 from public.org_copy_map m
                    where m.batch_id = v_batch and m.source_table = 'drivers' and m.new_id = d.id
                      and m.source_org_id = v_src_y)
     order by d.full_name, d.id
  loop
    if v_row.also_fadia then
      raise exception 'J05: driver "%" was merged from BOTH source orgs; banking is ambiguous, resolve by hand', v_row.full_name;
    end if;
    select p.settings into v_ovr from public.driver_invoice_print_overrides p where p.driver_id = v_row.id;
    v_new := v_ovr;
    if v_new is null or jsonb_typeof(v_new -> 'banking') is distinct from 'object' then
      v_src_drv := (select m.source_id from public.org_copy_map m
                     where m.batch_id = v_batch and m.source_table = 'drivers' and m.new_id = v_row.id
                       and m.source_org_id = v_src_y order by m.created_at limit 1);
      select coalesce(p.settings, '{}'::jsonb) into v_new from public.driver_invoice_print_overrides p
       where p.driver_id = v_src_drv and p.organisation_id = v_src_y;
      v_new := coalesce(v_new, '{}'::jsonb) || jsonb_build_object('banking', v_bank);
    end if;
    -- issuer: neither contact nor supplier -> the Yaseen Org's contact
    if v_src_contact is not null
       and coalesce(nullif(v_new -> 'contact', '{}'::jsonb), 'null'::jsonb) = 'null'::jsonb
       and coalesce(nullif(v_new -> 'supplier', '{}'::jsonb), 'null'::jsonb) = 'null'::jsonb then
      v_new := v_new || jsonb_build_object('contact', v_src_contact);
    end if;
    if v_new is distinct from v_ovr then
      insert into public.jacobs_j05_snapshot (target_org_id, kind, row_key, prior)
      select v_target, 'override', v_row.id::text,
             coalesce((select jsonb_build_object('exists', true, 'settings', p.settings)
                         from public.driver_invoice_print_overrides p where p.driver_id = v_row.id),
                      jsonb_build_object('exists', false))
      on conflict do nothing;
      insert into public.driver_invoice_print_overrides (driver_id, organisation_id, settings, updated_by)
      values (v_row.id, v_target, v_new, v_actor)
      on conflict (driver_id) do update set settings = excluded.settings;
      raise notice 'J05: override for % set / completed from the Yaseen Org (banking + issuer)', v_row.full_name;
    else
      raise notice 'J05: override for % already complete (kept)', v_row.full_name;
    end if;
    if v_mode = 'live' then
      v_acct := (select p.settings -> 'banking' ->> 'account_number'
                   from public.driver_invoice_print_overrides p where p.driver_id = v_row.id);
      if v_acct is null or right(regexp_replace(v_acct, '\s', '', 'g'), 4) <> '3170' then
        raise exception 'J05: % account number does not end in 3170', v_row.full_name;
      end if;
      if (select p.settings -> 'contact' ->> 'name' from public.driver_invoice_print_overrides p where p.driver_id = v_row.id)
         is distinct from (v_src_contact ->> 'name') then
        raise exception 'J05: % override contact name is not the Yaseen source contact name (%)', v_row.full_name, v_src_contact ->> 'name';
      end if;
    end if;
  end loop;

  -- 3c. Company-level invoices copied from the Yaseen Org keep the Yaseen issuer + banking --
  --     (see the header). Needs the banking table: stripBanking removes row-level banking,
  --     so the owner block's banking can only be read from org_invoice_banking.
  if not v_has_banking_tbl then
    raise exception 'J05: org_invoice_banking is missing; cannot store the Yaseen owner banking block';
  end if;
  v_src_supplier := (select o.settings -> 'invoice' -> 'supplier' from public.organisations o where o.id = v_src_y);
  insert into public.jacobs_j05_snapshot (target_org_id, kind, row_key, prior)
  select v_target, 'org_banking_owner', 'yaseen',
         coalesce((select jsonb_build_object('exists', true, 'banking', b.banking)
                     from public.org_invoice_banking b
                    where b.organisation_id = v_target and b.owner_tag = 'yaseen'),
                  jsonb_build_object('exists', false))
  on conflict do nothing;
  insert into public.org_invoice_banking (organisation_id, owner_tag, banking)
  values (v_target, 'yaseen', v_bank)
  on conflict (organisation_id, owner_tag) do update
    set banking = excluded.banking, updated_at = timezone('utc', now());

  v_owner_blk := jsonb_build_object('company_invoices', true);
  if v_src_contact is not null then
    v_owner_blk := v_owner_blk || jsonb_build_object('contact', v_src_contact);
  end if;
  if v_src_supplier is not null and jsonb_typeof(v_src_supplier) = 'object' and v_src_supplier <> '{}'::jsonb then
    v_owner_blk := v_owner_blk || jsonb_build_object('supplier', v_src_supplier);
  end if;
  update public.organisations o
     set settings = jsonb_set(
           jsonb_set(coalesce(o.settings, '{}'::jsonb), '{invoice_print}',
                     coalesce(o.settings -> 'invoice_print', '{}'::jsonb), true),
           '{invoice_print,owners}',
           coalesce(o.settings -> 'invoice_print' -> 'owners', '{}'::jsonb)
             || jsonb_build_object('yaseen', coalesce(o.settings -> 'invoice_print' -> 'owners' -> 'yaseen', '{}'::jsonb)
                                             || v_owner_blk),
           true)
   where o.id = v_target;

  insert into public.jacobs_j05_snapshot (target_org_id, kind, row_key, prior)
  select v_target, 'invoice_tag', i.id::text, jsonb_build_object('owner_tag', i.owner_tag)
    from public.invoices i
   where i.organisation_id = v_target and i.deleted_at is null and i.driver_id is null and i.owner_tag is null
     and exists (select 1 from public.org_copy_map m
                  where m.batch_id = v_batch and m.source_table = 'invoices' and m.new_id = i.id
                    and m.source_org_id = v_src_y)
  on conflict do nothing;
  update public.invoices i set owner_tag = 'yaseen'
   where i.organisation_id = v_target and i.deleted_at is null and i.driver_id is null and i.owner_tag is null
     and exists (select 1 from public.org_copy_map m
                  where m.batch_id = v_batch and m.source_table = 'invoices' and m.new_id = i.id
                    and m.source_org_id = v_src_y);
  get diagnostics v_n = row_count;
  raise notice 'J05: % Yaseen-source company invoice(s) stamped owner_tag yaseen', v_n;
  select count(*) into v_n
    from public.invoices i
   where i.organisation_id = v_target and i.deleted_at is null and i.driver_id is null
     and i.owner_tag is distinct from 'yaseen'
     and exists (select 1 from public.org_copy_map m
                  where m.batch_id = v_batch and m.source_table = 'invoices' and m.new_id = i.id
                    and m.source_org_id = v_src_y);
  if v_n > 0 then
    if v_mode = 'live' then
      raise exception 'J05: % Yaseen-source company invoice(s) carry an owner tag other than yaseen; they would not print the Yaseen issuer/banking', v_n;
    end if;
    raise notice 'J05: % Yaseen-source company invoice(s) carry another owner tag (not covered)', v_n;
  end if;
  if v_mode = 'live' then
    if not exists (
         select 1 from public.organisations o
          where o.id = v_target
            and o.settings -> 'invoice_print' -> 'owners' -> 'yaseen' -> 'company_invoices' = 'true'::jsonb
            and o.settings -> 'invoice_print' -> 'owners' -> 'yaseen' -> 'contact' ->> 'name' is not distinct from (v_src_contact ->> 'name'))
       or right(regexp_replace(coalesce((select b.banking ->> 'account_number' from public.org_invoice_banking b
                                          where b.organisation_id = v_target and b.owner_tag = 'yaseen'), ''), '\s', '', 'g'), 4) <> '3170' then
      raise exception 'J05: the Yaseen owner issuer/banking block for company invoices is not in place (contact / 3170)';
    end if;
  end if;

  -- 4. The org default must stay Fadia's (Shaheed ABSA ...0256) -------------------------
  if v_mode = 'live' then
    v_acct := coalesce(
      case when v_has_banking_tbl
           then (select b.banking ->> 'account_number' from public.org_invoice_banking b
                  where b.organisation_id = v_target and b.owner_tag = '') end,
      (select o.settings -> 'invoice_print' -> 'banking' ->> 'account_number' from public.organisations o where o.id = v_target));
    if v_acct is null or right(regexp_replace(v_acct, '\s', '', 'g'), 4) <> '0256' then
      raise exception 'J05: org default banking account number does not end in 0256';
    end if;
  end if;

  perform set_config('app.preserve_audit_actor', 'false', true);
end;
$j05$;

commit;
