-- =============================================================================
-- 00121: GoOps phone push notifications (Web Push subscriptions + push channel).
-- =============================================================================
-- PROPOSED ONLY. Not applied to any remote database. Needs Yaseen's OK before
-- apply, and targets the demo DB (afeeqbcwwpquqjeowksa) first, never live
-- (fyxyajsugvhjgukzhlkc / tggxnvombexvxblsntsm) without a separate go.
--
-- Request (Yaseen via CoS, 25 Dec 2026 12:29 SAST): phone notifications on the
-- lock screen and in the notification bar, as free standard Web Push.
--
-- Adds:
--   1. public.push_subscriptions: one row per browser/device per user per org.
--   2. public.push_deliveries: which alert keys were already pushed to a user
--      (dedupe), plus held pushes waiting for quiet hours to end.
--   3. push boolean (default false) on public.notification_user_prefs and
--      public.notification_org_defaults (00117), so push is a per-type channel
--      next to in_app and email.
--   4. RPCs push_register_device, push_remove_device, push_set_device_enabled.
--
-- Additive only. No existing column, policy, grant or function is changed.
-- Existing rows get push = false, so nothing changes until a user opts in.
-- The app code that reads 00117 selects columns by name, so the new column is
-- ignored until the push chunks ship.
--
-- Rollback: supabase/rollback-00121.sql
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Device subscriptions
-- -----------------------------------------------------------------------------
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  user_agent text,
  device_label text,
  enabled boolean not null default true,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  last_used_at timestamptz,
  last_success_at timestamptz,
  failure_count smallint not null default 0,
  constraint push_subscriptions_endpoint_unique unique (endpoint),
  constraint push_subscriptions_endpoint_https check (endpoint ~ '^https://' and char_length(endpoint) <= 2048),
  constraint push_subscriptions_p256dh_len check (char_length(p256dh) between 16 and 256),
  constraint push_subscriptions_auth_len check (char_length(auth) between 8 and 128),
  constraint push_subscriptions_user_agent_len check (user_agent is null or char_length(user_agent) <= 512),
  constraint push_subscriptions_device_label_len check (device_label is null or char_length(device_label) <= 80),
  constraint push_subscriptions_failure_count_nonneg check (failure_count >= 0)
);

create index if not exists push_subscriptions_user_idx
  on public.push_subscriptions (organisation_id, user_id) where enabled;

drop trigger if exists push_subscriptions_set_updated_at on public.push_subscriptions;
create trigger push_subscriptions_set_updated_at
before update on public.push_subscriptions
for each row execute function public.set_updated_at();

comment on table public.push_subscriptions is
  'Web Push device subscriptions (00121). Own rows only for users; the service role reads them to send.';

-- -----------------------------------------------------------------------------
-- 2. Delivery log / hold queue (service role only)
-- -----------------------------------------------------------------------------
create table if not exists public.push_deliveries (
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  alert_key text not null check (char_length(alert_key) between 1 and 200),
  alert_type text check (alert_type is null or char_length(alert_type) <= 64),
  state text not null default 'sent' check (state in ('sent', 'held', 'skipped')),
  held_payload jsonb,
  created_at timestamptz not null default timezone('utc', now()),
  sent_at timestamptz,
  primary key (organisation_id, user_id, alert_key),
  constraint push_deliveries_held_payload_only_when_held check (state = 'held' or held_payload is null)
);

create index if not exists push_deliveries_held_idx
  on public.push_deliveries (organisation_id, user_id) where state = 'held';
create index if not exists push_deliveries_created_idx
  on public.push_deliveries (created_at);

comment on table public.push_deliveries is
  'Push dedupe and quiet-hours hold queue (00121). Service role only. held_payload never contains prices or injury details.';

-- -----------------------------------------------------------------------------
-- 3. Push as a per-type channel next to in_app and email (default off)
-- -----------------------------------------------------------------------------
alter table public.notification_user_prefs
  add column if not exists push boolean not null default false;
alter table public.notification_org_defaults
  add column if not exists push boolean not null default false;

-- -----------------------------------------------------------------------------
-- 4. RLS
-- -----------------------------------------------------------------------------
alter table public.push_subscriptions enable row level security;
alter table public.push_deliveries enable row level security;

-- Users see and manage only their own device rows, inside an org they belong to.
-- No INSERT policy: new rows are created only by push_register_device, which
-- binds user_id to auth.uid().
drop policy if exists push_subscriptions_own_select on public.push_subscriptions;
create policy push_subscriptions_own_select on public.push_subscriptions
  for select to authenticated
  using (user_id = (select auth.uid()) and organisation_id in (select public.user_organisation_ids()));

drop policy if exists push_subscriptions_own_update on public.push_subscriptions;
create policy push_subscriptions_own_update on public.push_subscriptions
  for update to authenticated
  using (user_id = (select auth.uid()) and organisation_id in (select public.user_organisation_ids()))
  with check (user_id = (select auth.uid()) and organisation_id in (select public.user_organisation_ids()));

drop policy if exists push_subscriptions_own_delete on public.push_subscriptions;
create policy push_subscriptions_own_delete on public.push_subscriptions
  for delete to authenticated
  using (user_id = (select auth.uid()) and organisation_id in (select public.user_organisation_ids()));

-- push_deliveries: RLS on, no policies, no grants to anon/authenticated.

revoke all on public.push_subscriptions, public.push_deliveries from anon, authenticated;
grant select, delete on public.push_subscriptions to authenticated;
grant update (enabled, device_label) on public.push_subscriptions to authenticated;
grant select, insert, update, delete on public.push_subscriptions, public.push_deliveries to service_role;

-- -----------------------------------------------------------------------------
-- 5. RPCs (security definer, caller = auth.uid())
-- -----------------------------------------------------------------------------

-- Register or refresh this browser's subscription for the signed-in user.
-- A browser endpoint belongs to one user at a time: if the same browser was
-- registered by another user (shared phone, demo role switch), the row moves
-- to the current user, so the previous user stops receiving pushes there.
create or replace function public.push_register_device(
  p_organisation_id uuid,
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_user_agent text default null,
  p_device_label text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
  v_count integer;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  if p_organisation_id is null or not exists (
    select 1 from public.organisation_members m
    where m.organisation_id = p_organisation_id
      and m.user_id = v_uid
      and m.status = 'active'
      and m.deleted_at is null
  ) then
    raise exception 'not a member of this organisation' using errcode = '42501';
  end if;
  if p_endpoint is null or p_endpoint !~ '^https://' or char_length(p_endpoint) > 2048 then
    raise exception 'invalid push endpoint' using errcode = '22023';
  end if;

  select count(*) into v_count
  from public.push_subscriptions s
  where s.user_id = v_uid and s.organisation_id = p_organisation_id and s.endpoint <> p_endpoint;
  if v_count >= 10 then
    raise exception 'too many devices (max 10)' using errcode = '54000';
  end if;

  insert into public.push_subscriptions as s
    (organisation_id, user_id, endpoint, p256dh, auth, user_agent, device_label, enabled, last_used_at)
  values
    (p_organisation_id, v_uid, p_endpoint, p_p256dh, p_auth,
     left(p_user_agent, 512), left(nullif(btrim(p_device_label), ''), 80), true, null)
  on conflict (endpoint) do update
    set organisation_id = excluded.organisation_id,
        user_id = excluded.user_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        user_agent = coalesce(excluded.user_agent, s.user_agent),
        device_label = coalesce(excluded.device_label, s.device_label),
        enabled = case when s.user_id = excluded.user_id then s.enabled else true end,
        failure_count = 0
  returning s.id into v_id;

  return v_id;
end;
$$;

-- Remove this browser's subscription (only if it belongs to the caller).
create or replace function public.push_remove_device(p_endpoint text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_n integer;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  delete from public.push_subscriptions
  where endpoint = p_endpoint and user_id = v_uid;
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$$;

-- Turn one of the caller's devices on or off.
create or replace function public.push_set_device_enabled(p_id uuid, p_enabled boolean)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_n integer;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  update public.push_subscriptions
  set enabled = coalesce(p_enabled, enabled)
  where id = p_id and user_id = v_uid;
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$$;

revoke all on function public.push_register_device(uuid, text, text, text, text, text) from public, anon;
revoke all on function public.push_remove_device(text) from public, anon;
revoke all on function public.push_set_device_enabled(uuid, boolean) from public, anon;
grant execute on function public.push_register_device(uuid, text, text, text, text, text) to authenticated, service_role;
grant execute on function public.push_remove_device(text) to authenticated, service_role;
grant execute on function public.push_set_device_enabled(uuid, boolean) to authenticated, service_role;

commit;
