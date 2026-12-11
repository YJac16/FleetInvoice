-- Not applied to any remote database.
-- =============================================================================
-- 00088b — workshop_bills updated_by + audit trigger (split out of 00088)
-- =============================================================================
-- NOT applied in release 1 (maintenance is release 2). Not applied to any
-- remote database. Exactly the workshop_bills statements removed from
-- 00088_owner_and_audit_columns.sql. Requires 00073 (workshop_bills) and
-- 00088 (set_audit_user()).
-- Rollback: supabase/rollback-00088b.sql

begin;

alter table public.workshop_bills
  add column if not exists updated_by uuid references auth.users (id) on delete set null;

create index if not exists workshop_bills_updated_by_idx on public.workshop_bills (updated_by);

drop trigger if exists workshop_bills_set_audit_user on public.workshop_bills;
create trigger workshop_bills_set_audit_user
  before insert or update on public.workshop_bills
  for each row execute function public.set_audit_user();

commit;
