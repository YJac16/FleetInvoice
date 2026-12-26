-- =============================================================================
-- ROLLBACK: 00104_price_columns_not_client_writable.sql
-- =============================================================================
-- Manual script, not part of the migration chain. Drops both triggers and
-- their functions; trips_update / fuel_fillups_insert / fuel_fillups_update
-- policies were not changed by 00104 and are left as they are.
-- =============================================================================

begin;

drop trigger if exists trips_reject_direct_billing_price on public.trips;
drop function if exists public.trips_reject_direct_billing_price();

drop trigger if exists fuel_fillups_reject_direct_amount on public.fuel_fillups;
drop function if exists public.fuel_fillups_reject_direct_amount();

commit;
