-- rollback-00119.sql: removes only what 00119_role_dashboard_prefs.sql adds.
-- PROPOSED ONLY. Not run anywhere. Demo only if ever needed, after approval.
-- Dropping the two tables discards saved dashboard choices; every dashboard
-- returns to today's layout (the app default).

begin;

drop function if exists public.dashboard_get_my_layout(uuid);
drop function if exists public.dashboard_reset_role_default(uuid, text);
drop function if exists public.dashboard_save_role_default(uuid, text, text[]);
drop function if exists public.dashboard_reset_user_prefs(uuid);
drop function if exists public.dashboard_save_user_prefs(uuid, text[]);
drop table if exists public.dashboard_role_defaults;
drop table if exists public.dashboard_user_prefs;
drop function if exists public.dashboard_assert_cards(text, text[]);
drop function if exists public.dashboard_caller_role(uuid);
drop function if exists public.dashboard_cards_for_role(text);

commit;
