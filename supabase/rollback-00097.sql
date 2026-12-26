-- =============================================================================
-- ROLLBACK: 00097_void_release_trip_ids.sql
-- =============================================================================
-- Manual script, not part of the migration chain.
-- Puts voided_trip_id back into trip_id only where that cannot break
-- invoice_lines_trip_id_uidx (no other line holds the trip, one line per trip).
-- Lines that cannot be restored keep trip_id null (their trip was billed again).
-- Drops the void trigger, its function and invoice_lines.voided_trip_id.
-- Does NOT touch sync_staff_trip_invoice_line: since the release rebase the
-- void skip lives in 00111 (rollback-00111 restores the 00105 body; run it
-- first in the reverse chain). Not applied to any remote database.
-- 00085 is unchanged by 00097, nothing to restore there.
-- =============================================================================

begin;

drop trigger if exists invoices_release_trip_ids_on_void on public.invoices;
drop function if exists public.invoices_release_trip_ids_on_void();

with candidates as (
  select distinct on (il.voided_trip_id) il.id, il.voided_trip_id
  from public.invoice_lines il
  where il.trip_id is null
    and il.voided_trip_id is not null
    and not exists (
      select 1 from public.invoice_lines other
      where other.trip_id = il.voided_trip_id
    )
  order by il.voided_trip_id, il.created_at desc, il.id
)
update public.invoice_lines il
set trip_id = c.voided_trip_id
from candidates c
where il.id = c.id;

drop index if exists public.invoice_lines_voided_trip_id_idx;
alter table public.invoice_lines drop column if exists voided_trip_id;

commit;
