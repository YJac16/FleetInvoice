-- =============================================================================
-- J05: Mansur tagging + invoice banking, in the Jacobs target org ONLY.
--      DEFERRED, NOT A MIGRATION. Needs 00125 (owner tag 'mansur') and a copy
--      run (J03). Idempotent. Source orgs are only read.
--
--   1. Tag Freddy (driver) and vehicle 9116WP with owner_tag = 'mansur'.
--      (Existing invoices are not re-tagged: a driver-week invoice resolves
--      its owner from the driver, lib/owner-tag.ts resolveInvoiceOwner.)
--   2. target.settings.invoice_print := Fadia Org's settings.invoice_print
--      (org default: Shaheed, ABSA ...0256). When 00118 is applied
--      (public.org_invoice_banking), Fadia's org-default banking row ('')
--      is copied to the target too.
--   3. Per-driver banking overrides (driver_invoice_print_overrides) in the
--      target, never overwritten when one already exists:
--        Freddy           copied from Fadia Org's override  (ABSA ...0332)
--        Yaseen, Paulin   copied from Yaseen Org's override, else built from
--                         Yaseen Org's settings.invoice_print / 00118 default
--                         block                              (FNB  ...3170)
--      The copy (00091) already carries source override rows across; this step
--      verifies them and fills any gap.
--   Live runs assert the account-number suffixes (0256 / 0332 / 3170); a
--   mismatch raises and rolls everything back. Demo runs (fake DEMO-ACC data)
--   assert presence only.
--
--   PARAMETERS
--     app.jacobs_mode  'demo' | 'live'                                 (required)
--     app.jacobs_target_slug  (default jacobs-org)
--     app.jacobs_src_yaseen, app.jacobs_src_fadia   source org ids
--          (demo default: 5eed...0001 / 5eed...0002; live: required)
--     app.jacobs_driver_freddy / _yaseen / _paulin  exact driver full names
--          (live default Freddy / Yaseen / Paulin; demo 'Freddy Demo' ...)
--     app.jacobs_mansur_vehicle  registration (live default 9116WP,
--          demo default CA-DEMO-F2); compared with spaces/case ignored
--     app.jacobs_confirm_live = 'tag-live' (live only)
-- Undo: rollback-J05_mansur_tags_and_banking.sql
-- =============================================================================

begin;

do $j05$
declare
  v_mode text := lower(coalesce(nullif(current_setting('app.jacobs_mode', true), ''), ''));
  v_slug text := coalesce(nullif(current_setting('app.jacobs_target_slug', true), ''), 'jacobs-org');
  v_target uuid;
  v_src_y uuid;
  v_src_f uuid;
  v_batch uuid;
  v_names text[];
  v_reg text;
  v_labels constant text[] := array['Freddy', 'Yaseen', 'Paulin'];
  v_srcs uuid[];
  v_drv uuid;
  v_src_drv uuid;
  v_ovr jsonb;
  v_def jsonb;
  v_ip jsonb;
  v_bank jsonb;
  v_veh uuid;
  v_actor uuid;
  v_has_banking_tbl boolean := to_regclass('public.org_invoice_banking') is not null;
  v_sfx text[] := array['0332', '3170', '3170'];
  v_org_sfx constant text := '0256';
  v_acct text;
  v_ix int;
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
    v_names := array[
      coalesce(nullif(current_setting('app.jacobs_driver_freddy', true), ''), 'Freddy Demo'),
      coalesce(nullif(current_setting('app.jacobs_driver_yaseen', true), ''), 'Yaseen Demo'),
      coalesce(nullif(current_setting('app.jacobs_driver_paulin', true), ''), 'Paulin Demo')];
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
    v_names := array[
      coalesce(nullif(current_setting('app.jacobs_driver_freddy', true), ''), 'Freddy'),
      coalesce(nullif(current_setting('app.jacobs_driver_yaseen', true), ''), 'Yaseen'),
      coalesce(nullif(current_setting('app.jacobs_driver_paulin', true), ''), 'Paulin')];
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
  select d.id into v_drv from public.drivers d
   where d.organisation_id = v_target and d.deleted_at is null
     and lower(btrim(d.full_name)) = lower(btrim(v_names[1]));
  if (select count(*) from public.drivers d where d.organisation_id = v_target and d.deleted_at is null
        and lower(btrim(d.full_name)) = lower(btrim(v_names[1]))) <> 1 then
    raise exception 'J05: driver "%" must match exactly one live driver in the target', v_names[1];
  end if;
  update public.drivers set owner_tag = 'mansur' where id = v_drv;

  select vh.id into v_veh from public.vehicles vh
   where vh.organisation_id = v_target and vh.deleted_at is null
     and upper(regexp_replace(vh.registration_number, '\s', '', 'g')) = upper(regexp_replace(v_reg, '\s', '', 'g'));
  if (select count(*) from public.vehicles vh where vh.organisation_id = v_target and vh.deleted_at is null
        and upper(regexp_replace(vh.registration_number, '\s', '', 'g')) = upper(regexp_replace(v_reg, '\s', '', 'g'))) <> 1 then
    raise exception 'J05: vehicle "%" must match exactly one live vehicle in the target', v_reg;
  end if;
  update public.vehicles set owner_tag = 'mansur' where id = v_veh;

  -- 2. settings.invoice_print from Fadia Org --------------------------------------
  select o.settings -> 'invoice_print' into v_ip from public.organisations o where o.id = v_src_f;
  if v_ip is not null and jsonb_typeof(v_ip) = 'object' then
    update public.organisations
       set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('invoice_print', v_ip)
     where id = v_target;
  else
    raise notice 'J05: Fadia Org has no settings.invoice_print (00118 may have moved banking); target settings unchanged';
  end if;
  if v_has_banking_tbl then
    insert into public.org_invoice_banking (organisation_id, owner_tag, banking)
    select v_target, b.owner_tag, b.banking
      from public.org_invoice_banking b
     where b.organisation_id = v_src_f and b.owner_tag = ''
    on conflict (organisation_id, owner_tag) do update
      set banking = excluded.banking, updated_at = timezone('utc', now());
  end if;

  -- 3. Per-driver banking overrides -------------------------------------------------
  --    org default of the Yaseen Org (fallback for Yaseen / Paulin)
  select o.settings -> 'invoice_print' into v_def from public.organisations o where o.id = v_src_y;
  v_bank := v_def -> 'banking';
  if v_has_banking_tbl then
    select coalesce(b.banking, v_bank) into v_bank
      from (select 1) x left join public.org_invoice_banking b
        on b.organisation_id = v_src_y and b.owner_tag = '';
  end if;

  v_srcs := array[v_src_f, v_src_y, v_src_y];
  for v_ix in 1 .. 3 loop
    if v_ix > 1 then
      select d.id into v_drv from public.drivers d
       where d.organisation_id = v_target and d.deleted_at is null
         and lower(btrim(d.full_name)) = lower(btrim(v_names[v_ix]));
      if (select count(*) from public.drivers d where d.organisation_id = v_target and d.deleted_at is null
            and lower(btrim(d.full_name)) = lower(btrim(v_names[v_ix]))) <> 1 then
        raise exception 'J05: driver "%" must match exactly one live driver in the target', v_names[v_ix];
      end if;
    end if;
    -- the source driver is the one this target row was copied from
    select m.source_id into v_src_drv from public.org_copy_map m
     where m.batch_id = v_batch and m.source_table = 'drivers' and m.new_id = v_drv
       and m.source_org_id = v_srcs[v_ix]
     order by m.created_at limit 1;
    if v_src_drv is null then
      select m.source_id into v_src_drv from public.org_copy_map m
       where m.batch_id = v_batch and m.source_table = 'drivers' and m.new_id = v_drv
       order by m.created_at limit 1;
    end if;

    select p.settings into v_ovr from public.driver_invoice_print_overrides p where p.driver_id = v_drv;
    if v_ovr is null or jsonb_typeof(v_ovr -> 'banking') is distinct from 'object' then
      -- gap: source override first, then (Yaseen / Paulin) the Yaseen Org default block
      select p.settings into v_ovr from public.driver_invoice_print_overrides p
       where p.driver_id = v_src_drv and p.organisation_id = any (array[v_src_y, v_src_f]);
      if v_ovr is null or jsonb_typeof(v_ovr -> 'banking') is distinct from 'object' then
        if v_ix = 1 or v_bank is null or jsonb_typeof(v_bank) <> 'object' then
          raise exception 'J05: no banking override found for % (source driver %)', v_labels[v_ix], v_src_drv;
        end if;
        v_ovr := coalesce(v_ovr, '{}'::jsonb) || jsonb_build_object('banking', v_bank);
      end if;
      insert into public.driver_invoice_print_overrides (driver_id, organisation_id, settings, updated_by)
      values (v_drv, v_target, v_ovr, v_actor)
      on conflict (driver_id) do update set settings = excluded.settings;
      raise notice 'J05: banking override for % filled from the source', v_labels[v_ix];
    else
      raise notice 'J05: banking override for % already present (kept)', v_labels[v_ix];
    end if;

    if v_mode = 'live' then
      v_acct := (select p.settings -> 'banking' ->> 'account_number'
                   from public.driver_invoice_print_overrides p where p.driver_id = v_drv);
      if v_acct is null or right(regexp_replace(v_acct, '\s', '', 'g'), 4) <> v_sfx[v_ix] then
        raise exception 'J05: % account number does not end in %', v_labels[v_ix], v_sfx[v_ix];
      end if;
    end if;
  end loop;

  if v_mode = 'live' then
    v_acct := coalesce(
      (select o.settings -> 'invoice_print' -> 'banking' ->> 'account_number' from public.organisations o where o.id = v_target),
      case when v_has_banking_tbl
           then (select b.banking ->> 'account_number' from public.org_invoice_banking b
                  where b.organisation_id = v_target and b.owner_tag = '') end);
    if v_acct is null or right(regexp_replace(v_acct, '\s', '', 'g'), 4) <> v_org_sfx then
      raise exception 'J05: org default banking account number does not end in %', v_org_sfx;
    end if;
  end if;

  perform set_config('app.preserve_audit_actor', 'false', true);
end;
$j05$;

commit;
