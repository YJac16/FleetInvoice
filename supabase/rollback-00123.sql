-- Rollback for 00123 (profitability + platform hub). Preview/demo only.
begin;

drop function if exists public.profitability_rows(uuid, date, date, boolean);
drop function if exists public.profitability_set_driver_pay(uuid, uuid, text, numeric, numeric, numeric);
drop function if exists public.platform_list_feature_flags();
drop function if exists public.platform_list_orgs();
drop function if exists public.platform_overview();
drop function if exists public.platform_set_feature_flag(text, uuid, boolean, text);
drop function if exists public.platform_set_org_plan(uuid, text, text);
drop function if exists public.platform_audit_write(text, uuid, text, text, jsonb, jsonb, text);

drop table if exists public.driver_pay_configs;
drop function if exists public.profitability_access(uuid);
drop function if exists public.org_is_scale(uuid);
drop function if exists public.platform_feature_enabled(text, uuid);

drop table if exists public.platform_feature_flag_overrides;
drop table if exists public.platform_feature_flags;
drop table if exists public.platform_audit_logs;
drop function if exists public.platform_audit_logs_immutable();

commit;
