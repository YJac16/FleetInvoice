-- =============================================================================
-- ROLLBACK: 00088b_workshop_bills_audit.sql
-- =============================================================================
-- Not applied to any remote database. Manual script. Run before rollback-00088.

begin;

drop trigger if exists workshop_bills_set_audit_user on public.workshop_bills;
drop index if exists public.workshop_bills_updated_by_idx;
alter table public.workshop_bills drop column if exists updated_by;

commit;
