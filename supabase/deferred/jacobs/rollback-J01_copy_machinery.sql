-- =============================================================================
-- rollback-J01: remove the Jacobs copy machinery (4 functions + org_copy_map).
-- =============================================================================
-- Refuses unless public.org_copy_map is EMPTY or BACKED UP.
--   "Backed up" = set app.org_copy_map_backup to the name of a table in schema
--   public whose rows are identical to org_copy_map, e.g.
--     create table public.org_copy_map_bak_20261228 as table public.org_copy_map;
--     select set_config('app.org_copy_map_backup', 'org_copy_map_bak_20261228', false);
--   The backup table is left in place (this script never drops it).
-- Rolling back the machinery does not undo a copy: use
-- rollback-jacobs-org-copy.sql first if a Jacobs Org exists.
-- =============================================================================

begin;

do $guard$
declare
  v_n bigint;
  v_bak text := nullif(current_setting('app.org_copy_map_backup', true), '');
  v_diff bigint;
begin
  if to_regclass('public.org_copy_map') is null then
    raise notice 'rollback-J01: org_copy_map does not exist; dropping functions only';
    return;
  end if;
  select count(*) into v_n from public.org_copy_map;
  if v_n = 0 then
    return;
  end if;
  if v_bak is null then
    raise exception 'rollback-J01: org_copy_map holds % row(s) and no backup is declared (set app.org_copy_map_backup)', v_n;
  end if;
  if to_regclass(format('public.%I', v_bak)) is null then
    raise exception 'rollback-J01: backup table public.% does not exist', v_bak;
  end if;
  execute format(
    'select count(*) from ((select * from public.org_copy_map except select * from public.%1$I)
                           union all
                           (select * from public.%1$I except select * from public.org_copy_map)) d', v_bak)
    into v_diff;
  if v_diff <> 0 then
    raise exception 'rollback-J01: backup public.% differs from org_copy_map (% differing rows)', v_bak, v_diff;
  end if;
end;
$guard$;

drop function if exists public.org_copy_dedupe_plain(uuid, uuid[], text, text);
drop function if exists public.copy_orgs_to_jacobs_org(uuid[], text, text, uuid);
drop function if exists public.org_copy_table(uuid, uuid[], uuid, text, jsonb);
drop function if exists public.org_copy_dedupe(uuid, uuid[], text, text, text);
drop function if exists public.org_copy_remap(uuid, text, uuid);
drop table if exists public.org_copy_map;

commit;
