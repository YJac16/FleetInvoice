-- =============================================================================
-- rollback-J02: delete exactly the fixed-ID demo WNS rows seeded by J02.
-- =============================================================================
-- Only ids in the 5eed0000-0000-4000-8000-0000000040xx..46xx range (and the
-- demo WNS login ...0106) are touched. Same guard as J02: no-op outside the
-- goops-demo / local test database. Refuses to run while a Jacobs Org copy of
-- these rows exists (run rollback-jacobs-org-copy.sql first), since the copy
-- would still reference nothing here but its source rows must not vanish
-- under a live batch.
-- =============================================================================

begin;

do $rb$
declare
  c_ids constant uuid[] := array['5eed0000-0000-4000-8000-000000004001', '5eed0000-0000-4000-8000-000000004002']::uuid[];
  v_users constant uuid[] := array['5eed0000-0000-4000-8000-000000000106']::uuid[];
begin
  if not (
    exists (select 1 from public.organisations where id = 'a1000000-0000-4000-8000-000000000001')
    or current_database() = 'workops_audit'
  ) then
    raise notice 'rollback-J02: not the goops-demo / local test database; nothing done';
    return;
  end if;
  if to_regclass('public.org_copy_map') is not null and exists (
    select 1 from public.org_copy_map m where m.source_table = 'companies' and m.source_id = any (c_ids)
  ) then
    raise exception 'rollback-J02: demo WNS rows are in an org_copy_map batch; roll back that copy first';
  end if;

  delete from public.invoice_lines  where invoice_id = '5eed0000-0000-4000-8000-000000004501';
  delete from public.invoices       where id = '5eed0000-0000-4000-8000-000000004501';
  delete from public.trip_assignments where trip_id in ('5eed0000-0000-4000-8000-000000004401', '5eed0000-0000-4000-8000-000000004402');
  delete from public.trips          where id in ('5eed0000-0000-4000-8000-000000004401', '5eed0000-0000-4000-8000-000000004402');
  -- fuel_fillup_price_events is append-only (trigger blocks the cascade delete);
  -- lift the guard for this one transaction, as rollback-jacobs-org-copy.sql does.
  if to_regclass('public.fuel_fillup_price_events') is not null then
    alter table public.fuel_fillup_price_events disable trigger user;
  end if;
  delete from public.fuel_fillups   where id = '5eed0000-0000-4000-8000-000000004306';
  if to_regclass('public.fuel_fillup_price_events') is not null then
    alter table public.fuel_fillup_price_events enable trigger user;
  end if;
  delete from public.pay_rates      where id = '5eed0000-0000-4000-8000-000000004305';
  delete from public.employees      where id = '5eed0000-0000-4000-8000-000000004304';
  delete from public.sites          where id = '5eed0000-0000-4000-8000-000000004303';
  delete from public.vehicles       where id = '5eed0000-0000-4000-8000-000000004302';
  delete from public.routes         where id = '5eed0000-0000-4000-8000-000000004301';
  delete from public.route_prices   where id in ('5eed0000-0000-4000-8000-000000004201', '5eed0000-0000-4000-8000-000000004202');
  delete from public.rate_cards     where id in ('5eed0000-0000-4000-8000-000000004101', '5eed0000-0000-4000-8000-000000004102');
  delete from public.member_scopes  where id in ('5eed0000-0000-4000-8000-000000004603', '5eed0000-0000-4000-8000-000000004604', '5eed0000-0000-4000-8000-000000004605');
  delete from public.organisation_members where id = '5eed0000-0000-4000-8000-000000004602';
  delete from public.companies      where id = any (c_ids);
  delete from public.profiles       where id = any (v_users);
  if to_regclass('auth.identities') is not null then
    delete from auth.identities where user_id = any (v_users);
  end if;
  delete from auth.users            where id = any (v_users);
end;
$rb$;

commit;
