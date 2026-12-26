-- 00117_notification_preferences.sql
-- PROPOSED ONLY. Not applied anywhere. Needs Yaseen's approval before any apply,
-- and would go to the demo (afeeqbcwwpquqjeowksa) first, never live without a separate go.
-- Adds per-user alert preferences, per-user delivery settings, org-admin defaults,
-- and cross-device read state for derived alerts. No existing table is changed.

begin;

-- 1. Per-user delivery settings (one row per user per organisation).
create table if not exists public.notification_user_settings (
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  email_frequency text not null default 'daily'
    check (email_frequency in ('instant', 'daily', 'weekly', 'off')),
  digest_time time not null default '07:00',          -- local time, SAST
  digest_weekday smallint not null default 1 check (digest_weekday between 1 and 7), -- 1 = Monday
  quiet_start time,
  quiet_end time,
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (organisation_id, user_id),
  check ((quiet_start is null) = (quiet_end is null))
);

-- 2. Per-user, per-alert-type channel switches. Missing row = inherit org default, then app default.
create table if not exists public.notification_user_prefs (
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  alert_type text not null check (char_length(alert_type) between 1 and 64),
  in_app boolean not null default true,
  email boolean not null default false,
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (organisation_id, user_id, alert_type)
);

-- 3. Org-admin defaults (users may override).
create table if not exists public.notification_org_defaults (
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  alert_type text not null check (char_length(alert_type) between 1 and 64),
  in_app boolean not null default true,
  email boolean not null default false,
  email_frequency text check (email_frequency in ('instant', 'daily', 'weekly', 'off')),
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (organisation_id, alert_type)
);

-- 4. Read state for derived alerts (stable key, e.g. 'compliance:driver_pdp:<driver_id>:<expires_on>').
create table if not exists public.notification_reads (
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  alert_key text not null check (char_length(alert_key) between 1 and 200),
  read_at timestamptz not null default timezone('utc', now()),
  primary key (organisation_id, user_id, alert_key)
);

alter table public.notification_user_settings enable row level security;
alter table public.notification_user_prefs enable row level security;
alter table public.notification_org_defaults enable row level security;
alter table public.notification_reads enable row level security;

-- Own rows only, and only inside an organisation the user belongs to.
drop policy if exists notification_user_settings_own on public.notification_user_settings;
create policy notification_user_settings_own on public.notification_user_settings
  for all to authenticated
  using (user_id = (select auth.uid()) and organisation_id in (select public.user_organisation_ids()))
  with check (user_id = (select auth.uid()) and organisation_id in (select public.user_organisation_ids()));

drop policy if exists notification_user_prefs_own on public.notification_user_prefs;
create policy notification_user_prefs_own on public.notification_user_prefs
  for all to authenticated
  using (user_id = (select auth.uid()) and organisation_id in (select public.user_organisation_ids()))
  with check (user_id = (select auth.uid()) and organisation_id in (select public.user_organisation_ids()));

drop policy if exists notification_reads_own on public.notification_reads;
create policy notification_reads_own on public.notification_reads
  for all to authenticated
  using (user_id = (select auth.uid()) and organisation_id in (select public.user_organisation_ids()))
  with check (user_id = (select auth.uid()) and organisation_id in (select public.user_organisation_ids()));

-- Org defaults: members read; organisation_admin writes.
drop policy if exists notification_org_defaults_read on public.notification_org_defaults;
create policy notification_org_defaults_read on public.notification_org_defaults
  for select to authenticated
  using (organisation_id in (select public.user_organisation_ids()));

drop policy if exists notification_org_defaults_admin_write on public.notification_org_defaults;
create policy notification_org_defaults_admin_write on public.notification_org_defaults
  for all to authenticated
  using (public.has_org_role_names(organisation_id, array['organisation_admin']))
  with check (public.has_org_role_names(organisation_id, array['organisation_admin']));

revoke all on public.notification_user_settings, public.notification_user_prefs,
  public.notification_org_defaults, public.notification_reads from anon;
grant select, insert, update, delete on public.notification_user_settings,
  public.notification_user_prefs, public.notification_reads to authenticated;
grant select, insert, update, delete on public.notification_org_defaults to authenticated;

commit;

-- Rollback (manual):
-- drop table if exists public.notification_reads, public.notification_user_prefs,
--   public.notification_user_settings, public.notification_org_defaults;
