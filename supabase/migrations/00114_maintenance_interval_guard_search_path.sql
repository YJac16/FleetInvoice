-- Not applied to any remote database.
-- =============================================================================
-- 00114: harden guard_maintenance_interval_same_org search_path
--
-- 00098 defined this SECURITY DEFINER trigger function with
-- `set search_path = public`, so a role able to create objects in public could
-- shadow pg_catalog names. Redefine it with an empty search_path; the body
-- already schema-qualifies every relation. Same behaviour, same grants.
-- Rollback: supabase/rollback-00114.sql
-- =============================================================================

begin;

create or replace function public.guard_maintenance_interval_same_org()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.maintenance_categories c
    where c.id = new.category_id
      and c.organisation_id = new.organisation_id
  ) then
    raise exception 'category_org_mismatch';
  end if;
  return new;
end;
$$;

revoke all on function public.guard_maintenance_interval_same_org() from public, anon, authenticated;

commit;
