-- =============================================================================
-- J07: UNFREEZE v2 - exact restore of what J06 froze. DEFERRED, NOT A MIGRATION.
--
--   Parameters (same two as the freeze):
--     app.jacobs_target_slug   default jacobs-org
--     app.jacobs_snapshot      snapshot name used at freeze (default 'freeze-<slug>')
--     app.jacobs_confirm_unfreeze = 'unfreeze:<slug>'
--
--   Restores, from public.org_freeze_snapshot:
--     * each source organisation's status (and deleted_at) as it was at freeze;
--     * each source membership's EXACT prior status (and deleted_at) - never a
--       blanket 'active': an invited / already-suspended member stays that way.
--   Memberships created in a source org AFTER the freeze have no snapshot row
--   and are left untouched (reported). Snapshot rows are stamped restored_at and
--   kept (set app.jacobs_drop_snapshot = 'yes' to delete them afterwards).
--   An already-restored snapshot is refused. Nothing in the target org changes.
--   NB: anything written to a source org after unfreezing makes it diverge from
--   the Jacobs copy; Freeze again only after re-copying (README).
-- =============================================================================

begin;

do $unfreeze$
declare
  v_slug text := coalesce(nullif(current_setting('app.jacobs_target_slug', true), ''), 'jacobs-org');
  v_snap text := coalesce(nullif(current_setting('app.jacobs_snapshot', true), ''), 'freeze-' || coalesce(nullif(current_setting('app.jacobs_target_slug', true), ''), 'jacobs-org'));
  v_target uuid;
  v_sources uuid[];
  v_now timestamptz := timezone('utc', now());
  v_orgs int;
  v_members int;
  v_new_members bigint;
begin
  if coalesce(current_setting('app.jacobs_confirm_unfreeze', true), '') <> 'unfreeze:' || v_slug then
    raise exception 'unfreeze: set app.jacobs_confirm_unfreeze = ''unfreeze:%''', v_slug;
  end if;
  select z.target_org_id into v_target from public.org_freeze_snapshot z
   where z.snapshot = v_snap and z.kind = 'meta';
  if v_target is null then
    raise exception 'unfreeze: snapshot % not found', v_snap;
  end if;
  if not exists (select 1 from public.organisations o where o.id = v_target and o.slug = v_slug) then
    raise exception 'unfreeze: snapshot % does not belong to slug %', v_snap, v_slug;
  end if;
  if exists (select 1 from public.org_freeze_snapshot z where z.snapshot = v_snap and z.restored_at is not null) then
    raise exception 'unfreeze: snapshot % was already restored', v_snap;
  end if;
  select array_agg(z.source_org_id) into v_sources
    from public.org_freeze_snapshot z where z.snapshot = v_snap and z.kind = 'org';

  update public.organisations o
     set status = z.prior_status::public.entity_status, deleted_at = z.prior_deleted_at
    from public.org_freeze_snapshot z
   where z.snapshot = v_snap and z.kind = 'org' and z.row_id = o.id;
  get diagnostics v_orgs = row_count;

  update public.organisation_members m
     set status = z.prior_status::public.membership_status, deleted_at = z.prior_deleted_at
    from public.org_freeze_snapshot z
   where z.snapshot = v_snap and z.kind = 'membership' and z.row_id = m.id;
  get diagnostics v_members = row_count;

  select count(*) into v_new_members
    from public.organisation_members m
   where m.organisation_id = any (v_sources)
     and not exists (select 1 from public.org_freeze_snapshot z
                      where z.snapshot = v_snap and z.kind = 'membership' and z.row_id = m.id);

  update public.org_freeze_snapshot set restored_at = v_now where snapshot = v_snap;
  if coalesce(current_setting('app.jacobs_drop_snapshot', true), '') = 'yes' then
    delete from public.org_freeze_snapshot where snapshot = v_snap;
  end if;
  raise notice 'unfreeze: restored % org(s), % membership(s) from snapshot %; % membership(s) created after the freeze left as they are',
    v_orgs, v_members, v_snap, v_new_members;
end;
$unfreeze$;

commit;
