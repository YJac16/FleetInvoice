-- Not applied to any remote database.
-- ROLLBACK: 00114_maintenance_interval_guard_search_path.sql
-- Manual script. Restores the 00098 definition (search_path = public).
begin;

create or replace function public.guard_maintenance_interval_same_org()
returns trigger
language plpgsql
security definer
set search_path = public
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
