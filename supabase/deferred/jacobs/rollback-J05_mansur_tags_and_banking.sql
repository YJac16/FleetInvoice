-- =============================================================================
-- rollback-J05: restore exactly what J05 changed in the target org, from
-- public.jacobs_j05_snapshot (the PRIOR state J05 saved before its first write):
--   * each driver / vehicle owner_tag back to its prior value
--   * driver_invoice_print_overrides rows J05 created are deleted, rows it changed
--     are restored
--   * Yaseen-source company invoices J05 stamped owner_tag 'yaseen' go back to their prior tag;
--     org_invoice_banking(target,'yaseen') is restored / deleted
--   * organisations.settings.invoice_print (incl. owners.yaseen) and the org default banking ('' row)
--     back to their prior values
-- Then the snapshot rows of the target are deleted; the table is dropped only when
-- no snapshot rows remain (inside the guarded block: a demo-mode skip keeps everything).
--
-- PARAMETERS
--   app.jacobs_mode 'demo' | 'live'   (required)
--   app.jacobs_target_slug (default jacobs-org)
--   live: app.jacobs_confirm_live = 'untag-live'
--   Provenance guard: the target must have been created by copy_orgs_to_jacobs_org
--   (org_copy_map) and must not be Cape Shuttle Ops.
-- Refuses while invoices in the target carry owner_tag 'mansur' (re-tag first), and
-- when there is no snapshot (J05 never ran, or already rolled back).
-- =============================================================================

begin;

do $rb$
declare
  v_mode text := lower(coalesce(nullif(current_setting('app.jacobs_mode', true), ''), ''));
  v_slug text := coalesce(nullif(current_setting('app.jacobs_target_slug', true), ''), 'jacobs-org');
  v_target uuid;
  v_n int;
  v_row record;
begin
  if v_mode = 'live' then
    if coalesce(current_setting('app.jacobs_confirm_live', true), '') <> 'untag-live' then
      raise exception 'rollback-J05: live mode needs app.jacobs_confirm_live = ''untag-live''';
    end if;
  elsif v_mode = 'demo' then
    if not (
      exists (select 1 from public.organisations where id = 'a1000000-0000-4000-8000-000000000001')
      or current_database() = 'workops_audit'
    ) then
      raise notice 'rollback-J05: demo mode but not the goops-demo / local test database; skipped';
      return;
    end if;
  else
    raise exception 'rollback-J05: set app.jacobs_mode to demo or live (got %)', nullif(v_mode, '');
  end if;

  select o.id into v_target from public.organisations o where o.slug = v_slug and o.deleted_at is null;
  if v_target is null then
    raise exception 'rollback-J05: no active org with slug %', v_slug;
  end if;
  if v_target = 'a1000000-0000-4000-8000-000000000001' then
    raise exception 'rollback-J05: refusing Cape Shuttle Ops';
  end if;
  if not exists (select 1 from public.org_copy_map m where m.source_table = 'organisations' and m.new_id = v_target) then
    raise exception 'rollback-J05: % was not created by copy_orgs_to_jacobs_org; refusing', v_slug;
  end if;
  if to_regclass('public.jacobs_j05_snapshot') is null then
    raise exception 'rollback-J05: no J05 snapshot for % (never run, or already rolled back)', v_slug;
  end if;
  perform 1 from public.jacobs_j05_snapshot s0 where s0.target_org_id = v_target limit 1;
  if not found then
    raise exception 'rollback-J05: no J05 snapshot for % (never run, or already rolled back)', v_slug;
  end if;
  if exists (select 1 from public.invoices i where i.organisation_id = v_target and i.owner_tag = 'mansur') then
    raise exception 'rollback-J05: invoices in % are tagged mansur; re-tag them first', v_slug;
  end if;

  perform set_config('app.preserve_audit_actor', 'true', true);

  for v_row in select * from public.jacobs_j05_snapshot sn where sn.target_org_id = v_target order by sn.kind, sn.row_key loop
    if v_row.kind = 'driver_tag' then
      update public.drivers set owner_tag = nullif(v_row.prior ->> 'owner_tag', '')
       where id = v_row.row_key::uuid and organisation_id = v_target;
    elsif v_row.kind = 'vehicle_tag' then
      update public.vehicles set owner_tag = nullif(v_row.prior ->> 'owner_tag', '')
       where id = v_row.row_key::uuid and organisation_id = v_target;
    elsif v_row.kind = 'override' then
      if (v_row.prior ->> 'exists')::boolean then
        update public.driver_invoice_print_overrides set settings = v_row.prior -> 'settings'
         where driver_id = v_row.row_key::uuid and organisation_id = v_target;
      else
        delete from public.driver_invoice_print_overrides
         where driver_id = v_row.row_key::uuid and organisation_id = v_target;
      end if;
    elsif v_row.kind = 'org_settings' then
      update public.organisations
         set settings = case when v_row.prior -> 'invoice_print' is null or v_row.prior -> 'invoice_print' = 'null'::jsonb
                             then coalesce(settings, '{}'::jsonb) - 'invoice_print'
                             else coalesce(settings, '{}'::jsonb) || jsonb_build_object('invoice_print', v_row.prior -> 'invoice_print') end
       where id = v_target;
    elsif v_row.kind = 'invoice_tag' then
      update public.invoices set owner_tag = nullif(v_row.prior ->> 'owner_tag', '')
       where id = v_row.row_key::uuid and organisation_id = v_target;
    elsif v_row.kind = 'org_banking_owner' and to_regclass('public.org_invoice_banking') is not null then
      if (v_row.prior ->> 'exists')::boolean then
        update public.org_invoice_banking set banking = v_row.prior -> 'banking', updated_at = timezone('utc', now())
         where organisation_id = v_target and owner_tag = v_row.row_key;
      else
        delete from public.org_invoice_banking where organisation_id = v_target and owner_tag = v_row.row_key;
      end if;
    elsif v_row.kind = 'org_banking' and to_regclass('public.org_invoice_banking') is not null then
      if (v_row.prior ->> 'exists')::boolean then
        update public.org_invoice_banking set banking = v_row.prior -> 'banking', updated_at = timezone('utc', now())
         where organisation_id = v_target and owner_tag = '';
      else
        delete from public.org_invoice_banking where organisation_id = v_target and owner_tag = '';
      end if;
    end if;
  end loop;
  get diagnostics v_n = row_count;
  delete from public.jacobs_j05_snapshot where target_org_id = v_target;
  raise notice 'rollback-J05: restored prior state of the target from the snapshot';
  -- drop the snapshot table only when no snapshot rows remain (another target may still use it)
  perform 1 from public.jacobs_j05_snapshot s1 limit 1;
  if not found then
    execute 'drop table public.jacobs_j05_snapshot';
    raise notice 'rollback-J05: snapshot table dropped (no snapshot rows remain)';
  end if;
  perform set_config('app.preserve_audit_actor', 'false', true);
end;
$rb$;

commit;
