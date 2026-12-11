-- =============================================================================
-- 00104: billed-price and fuel-amount columns are not client-writable
-- =============================================================================
-- PR #87 review blocker B2. Numbered 00104 because demo already uses
-- 00088-00102.
--
-- (a) trips: trips_update (00004) still lets organisation_admin, manager,
--     dispatcher, supervisor and platform owner UPDATE every trips column.
--     00079 only revoked SELECT on the price columns. A column-level UPDATE
--     revoke would not stick while the table-level grant remains, so a
--     BEFORE INSERT OR UPDATE trigger (ported from cursor/invoice-sync-auth-c383
--     00071_invoice_sync_auth.sql) rejects any change to manual_unit_price,
--     manual_price_area_key or reprice_on_next_sync when current_user is a
--     PostgREST client role (authenticated / anon / authenticator). There is
--     no admin/manager client exception: admin/manager set prices through the
--     SECURITY DEFINER update_staff_trip / approve_driver_trip /
--     admin_create_staff_trip RPCs, which run as the function owner and are
--     not subject to the check. service_role is not a client role either.
-- (b) fuel_fillups: fuel_fillups_insert / fuel_fillups_update (00007) let
--     dispatcher, supervisor and the self driver insert, and the staff roles
--     update, rows with unit_price / total_amount. A BEFORE INSERT OR UPDATE
--     trigger rejects a non-null unit_price / total_amount on insert, or any
--     change to them on update, unless the client caller is platform owner,
--     organisation_admin or manager. Drivers still insert fill-ups with those
--     columns null. log_fuel_fillup is SECURITY DEFINER (current_user is the
--     owner there), so it refuses p_unit_price for non-finance callers itself
--     (00103); this trigger does not cover that path.
-- Both trigger functions are SECURITY INVOKER on purpose: current_user must
-- be the caller's role. Idempotent: create or replace + drop trigger if exists.
-- Not applied to any remote database from the PR; Engineering applies it.
-- Rollback: supabase/rollback-00104.sql
-- =============================================================================

begin;

-- (a) trips billed-price columns
-- ---------------------------------------------------------------------------

create or replace function public.trips_reject_direct_billing_price()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if current_user in ('authenticated', 'anon', 'authenticator') then
    if tg_op = 'INSERT' then
      if new.manual_unit_price is not null
         or new.manual_price_area_key is not null
         or coalesce(new.reprice_on_next_sync, false)
      then
        raise exception 'Trip price columns can only be changed by staff billing actions';
      end if;
    elsif new.manual_unit_price is distinct from old.manual_unit_price
       or new.manual_price_area_key is distinct from old.manual_price_area_key
       or new.reprice_on_next_sync is distinct from old.reprice_on_next_sync
    then
      raise exception 'Trip price columns can only be changed by staff billing actions';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.trips_reject_direct_billing_price() from public, anon, authenticated;

drop trigger if exists trips_reject_direct_billing_price on public.trips;
create trigger trips_reject_direct_billing_price
  before insert or update on public.trips
  for each row
  execute function public.trips_reject_direct_billing_price();

-- (b) fuel_fillups amount columns
-- ---------------------------------------------------------------------------

create or replace function public.fuel_fillups_reject_direct_amount()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  if current_user in ('authenticated', 'anon', 'authenticator')
     and not (
       public.is_platform_owner()
       or public.has_org_role_names(
         new.organisation_id,
         array['organisation_admin', 'manager']
       )
     )
  then
    if tg_op = 'INSERT' then
      if new.unit_price is not null or new.total_amount is not null then
        raise exception 'Only an admin or manager can record a fuel price';
      end if;
    elsif new.unit_price is distinct from old.unit_price
       or new.total_amount is distinct from old.total_amount
    then
      raise exception 'Only an admin or manager can record a fuel price';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.fuel_fillups_reject_direct_amount() from public, anon, authenticated;

drop trigger if exists fuel_fillups_reject_direct_amount on public.fuel_fillups;
create trigger fuel_fillups_reject_direct_amount
  before insert or update on public.fuel_fillups
  for each row
  execute function public.fuel_fillups_reject_direct_amount();

commit;
