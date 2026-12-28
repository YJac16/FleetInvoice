-- Rollback for 00124 (platform_org_detail). Preview/demo only.
begin;
drop function if exists public.platform_org_detail(uuid);
commit;
