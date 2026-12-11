-- =============================================================================
-- 00097: Void then regenerate (release trips on void)
-- =============================================================================
-- Voiding an invoice now frees its trips so they can be billed again.
--
-- invoice_lines_trip_id_uidx (00025) keeps one line per trip_id across all
-- invoices, and set_invoice_status (00085) voids without touching lines, so a
-- voided invoice's trip lines kept their trip_id: generate_period_invoice
-- (00085) hit the unique index and generate_driver_weekly_invoice (00091)
-- skipped those trips (`not exists (... il.trip_id = t.id)`).
--
-- Fix: when an invoice turns void, move each line's trip_id into
-- voided_trip_id and null trip_id. The unique index stays as it is, so two
-- non-void invoices still cannot bill the same trip. Line amounts and invoice
-- totals are not changed. Existing void invoices are backfilled.
--
-- GoOps v2 release rebase: the sync_staff_trip_invoice_line change that demo
-- 00097 carried (skip void invoices in the week lookup) is NOT in this file.
-- Live 00105 (service_role only, inner auth check) sorts after 00097, so in a
-- fresh numeric run 00105 would silently drop it, and demo 00097's trailing
-- `grant execute ... to authenticated` would re-open what 00105 closed. The
-- change lives in 00111_invoice_sync_skip_void.sql (00105 body + one line),
-- which runs after 00105 in both the fresh and the live order.
--
-- set_invoice_status is unchanged (auth checks, void is final).
-- Not applied to any remote database (Engineering applies after review).
-- Rollback: supabase/rollback-00097.sql
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- invoice_lines.voided_trip_id
-- ---------------------------------------------------------------------------

alter table public.invoice_lines
  add column if not exists voided_trip_id uuid
    references public.trips (id) on delete set null;

comment on column public.invoice_lines.voided_trip_id is
  'Trip this line billed before its invoice was voided (trip_id is then null so the trip can be billed again). Not unique.';

create index if not exists invoice_lines_voided_trip_id_idx
  on public.invoice_lines (voided_trip_id)
  where voided_trip_id is not null;

-- ---------------------------------------------------------------------------
-- Trigger: release trip_ids when an invoice is voided
-- ---------------------------------------------------------------------------

create or replace function public.invoices_release_trip_ids_on_void()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public.invoice_lines il
  set voided_trip_id = coalesce(il.voided_trip_id, il.trip_id),
      trip_id = null
  where il.invoice_id = new.id
    and il.trip_id is not null;
  return new;
end;
$$;

revoke all on function public.invoices_release_trip_ids_on_void() from public, anon, authenticated;

drop trigger if exists invoices_release_trip_ids_on_void on public.invoices;
create trigger invoices_release_trip_ids_on_void
  before update of status on public.invoices
  for each row
  when (new.status = 'void' and old.status is distinct from 'void')
  execute function public.invoices_release_trip_ids_on_void();

-- ---------------------------------------------------------------------------
-- Backfill: invoices already void
-- ---------------------------------------------------------------------------

update public.invoice_lines il
set voided_trip_id = coalesce(il.voided_trip_id, il.trip_id),
    trip_id = null
from public.invoices i
where i.id = il.invoice_id
  and i.status = 'void'
  and il.trip_id is not null;

commit;
