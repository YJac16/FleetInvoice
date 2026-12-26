-- =============================================================================
-- 00119: GoOps role-based dashboard preferences + org-admin role defaults.
-- PROPOSED ONLY. Not applied anywhere. Needs approval before any apply, and
-- would go to the demo DB (afeeqbcwwpquqjeowksa) only, never live.
--
-- Why a new migration: 00117 (notification prefs) and 00118 (settings) have no
-- jsonb or array column that can hold a per-user, per-organisation ordered list
-- of dashboard cards, and none that can hold a per-role default. See PLAN.md §4.
--
-- Additive only: two new tables and new functions. No existing table, policy,
-- grant or function is changed. No data is written. No rows = today's dashboard.
-- Rollback: rollback-00119.sql (drops only what this file adds).
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Card catalogue per role (single source of truth on the DB side).
--    Keep in step with the app catalogue in features/dashboard/lib/card-catalogue.ts.
--    Money cards: unpaid_invoices, invoice_totals, workshop_costs, fuel_cost.
-- -----------------------------------------------------------------------------
create or replace function public.dashboard_cards_for_role(p_role text)
returns text[]
language sql
immutable
set search_path = public
as $$
  select case p_role
    when 'platform_owner' then array[
      'unpaid_invoices','vehicle_papers','compliance_expiries','driver_trips',
      'invoice_totals','workshop_costs','maintenance_due','ops_counts',
      'trips_by_status','org_counts','fuel_litres','fuel_cost']
    when 'organisation_admin' then array[
      'unpaid_invoices','vehicle_papers','compliance_expiries','driver_trips',
      'invoice_totals','workshop_costs','maintenance_due','ops_counts',
      'trips_by_status','org_counts','fuel_litres','fuel_cost']
    -- manager: workshop rand amounts are admin-only today, so no workshop_costs.
    when 'manager' then array[
      'unpaid_invoices','vehicle_papers','compliance_expiries','driver_trips',
      'invoice_totals','maintenance_due','ops_counts',
      'trips_by_status','org_counts','fuel_litres','fuel_cost']
    -- dispatcher / supervisor: no invoices, maintenance or money.
    when 'dispatcher' then array[
      'vehicle_papers','compliance_expiries','driver_trips','ops_counts',
      'trips_by_status','org_counts','fuel_litres']
    when 'supervisor' then array[
      'vehicle_papers','compliance_expiries','driver_trips','ops_counts',
      'trips_by_status','org_counts','fuel_litres']
    -- driver: own portal only, never money.
    when 'driver' then array[
      'driver_docs_attention','driver_week_summary']
    else array[]::text[]
  end;
$$
;
revoke all on function public.dashboard_cards_for_role(text) from public, anon;
grant execute on function public.dashboard_cards_for_role(text) to authenticated, service_role;

-- The caller's dashboard role in an organisation: platform owner, else the
-- active membership role. NULL when the caller is not an active member.
create or replace function public.dashboard_caller_role(p_organisation_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when public.is_platform_owner() then 'platform_owner'
    else (
      select m.role::text
      from public.organisation_members m
      where m.organisation_id = p_organisation_id
        and m.user_id = auth.uid()
        and m.status = 'active'
        and m.deleted_at is null
      limit 1
    )
  end;
$$;
revoke all on function public.dashboard_caller_role(uuid) from public, anon;
grant execute on function public.dashboard_caller_role(uuid) to authenticated, service_role;

-- Validates an ordered list: array, at most 20 ids, no NULLs, no duplicates,
-- every id allowed for the role. An empty list is valid (= hide every card).
create or replace function public.dashboard_assert_cards(p_role text, p_cards text[])
returns void
language plpgsql
immutable
set search_path = public
as $$
declare
  v_allowed text[] := public.dashboard_cards_for_role(p_role);
  v_bad text;
begin
  if p_cards is null then
    raise exception 'dashboard_cards_required' using errcode = '22023';
  end if;
  if coalesce(array_length(p_cards, 1), 0) > 20 then
    raise exception 'dashboard_too_many_cards' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_cards) c where c is null) then
    raise exception 'dashboard_card_null' using errcode = '22023';
  end if;
  if (select count(*) from unnest(p_cards) c) <> (select count(distinct c) from unnest(p_cards) c) then
    raise exception 'dashboard_card_duplicate' using errcode = '22023';
  end if;
  select c into v_bad from unnest(p_cards) c where not (c = any (v_allowed)) limit 1;
  if v_bad is not null then
    raise exception 'dashboard_card_not_allowed_for_role: %', v_bad using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.dashboard_assert_cards(text, text[]) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
-- 2. Per-user choice: the visible cards, in display order.
--    No row = follow the role default, else the app default (= today).
-- -----------------------------------------------------------------------------
create table if not exists public.dashboard_user_prefs (
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  card_order text[] not null default '{}',
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (organisation_id, user_id),
  constraint dashboard_user_prefs_len_chk check (coalesce(array_length(card_order, 1), 0) <= 20)
);

comment on table public.dashboard_user_prefs is
  'Per-user dashboard card choice and order. No row = role default, then app default (today''s dashboard). Written only through dashboard_save_user_prefs / dashboard_reset_user_prefs.';

-- -----------------------------------------------------------------------------
-- 3. Org-admin role defaults.
-- -----------------------------------------------------------------------------
create table if not exists public.dashboard_role_defaults (
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  role text not null,
  card_order text[] not null default '{}',
  updated_by uuid references auth.users (id) on delete set null,
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (organisation_id, role),
  constraint dashboard_role_defaults_role_chk check (role in (
    'platform_owner','organisation_admin','manager','dispatcher','supervisor','driver'))
);

comment on table public.dashboard_role_defaults is
  'Org-admin default dashboard cards and order per role. Used by members of that role who have no dashboard_user_prefs row. Written only by the organisation_admin or platform owner through dashboard_save_role_default / dashboard_reset_role_default.';

alter table public.dashboard_user_prefs enable row level security;
alter table public.dashboard_role_defaults enable row level security;

revoke all on table public.dashboard_user_prefs, public.dashboard_role_defaults from public, anon, authenticated;
grant select on table public.dashboard_user_prefs, public.dashboard_role_defaults to authenticated;
grant all on table public.dashboard_user_prefs, public.dashboard_role_defaults to service_role;

-- Own row only, and only while an active member of that organisation.
drop policy if exists dashboard_user_prefs_own_read on public.dashboard_user_prefs;
create policy dashboard_user_prefs_own_read on public.dashboard_user_prefs
  for select to authenticated
  using (
    user_id = (select auth.uid())
    and (organisation_id in (select public.user_organisation_ids()) or public.is_platform_owner())
  );

-- Role defaults: a member reads only their own role's default; the
-- organisation_admin and platform owner read every role's default (to edit them).
drop policy if exists dashboard_role_defaults_read on public.dashboard_role_defaults;
create policy dashboard_role_defaults_read on public.dashboard_role_defaults
  for select to authenticated
  using (
    public.is_platform_owner()
    or public.has_org_role_names(organisation_id, array['organisation_admin'])
    or (
      organisation_id in (select public.user_organisation_ids())
      and role = public.dashboard_caller_role(organisation_id)
    )
  );

-- No INSERT/UPDATE/DELETE policies or grants for authenticated: writes go
-- through the SECURITY DEFINER functions below, which validate the cards.

-- -----------------------------------------------------------------------------
-- 4. Save / reset functions.
-- -----------------------------------------------------------------------------
create or replace function public.dashboard_save_user_prefs(
  p_organisation_id uuid,
  p_card_order text[]
)
returns text[]
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  v_role := public.dashboard_caller_role(p_organisation_id);
  if v_role is null then
    raise exception 'not_a_member' using errcode = '42501';
  end if;
  perform public.dashboard_assert_cards(v_role, p_card_order);

  insert into public.dashboard_user_prefs (organisation_id, user_id, card_order, updated_at)
  values (p_organisation_id, v_uid, p_card_order, timezone('utc', now()))
  on conflict (organisation_id, user_id)
  do update set card_order = excluded.card_order, updated_at = excluded.updated_at;

  return p_card_order;
end;
$$;

-- Reset to the role default: removes the caller's own row only.
create or replace function public.dashboard_reset_user_prefs(p_organisation_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  delete from public.dashboard_user_prefs
  where organisation_id = p_organisation_id and user_id = auth.uid();
end;
$$;

create or replace function public.dashboard_save_role_default(
  p_organisation_id uuid,
  p_role text,
  p_card_order text[]
)
returns text[]
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not (public.is_platform_owner()
          or public.has_org_role_names(p_organisation_id, array['organisation_admin'])) then
    raise exception 'organisation_admin_only' using errcode = '42501';
  end if;
  if p_role is null or p_role not in (
      'platform_owner','organisation_admin','manager','dispatcher','supervisor','driver') then
    raise exception 'dashboard_unknown_role' using errcode = '22023';
  end if;
  perform public.dashboard_assert_cards(p_role, p_card_order);

  insert into public.dashboard_role_defaults (organisation_id, role, card_order, updated_by, updated_at)
  values (p_organisation_id, p_role, p_card_order, auth.uid(), timezone('utc', now()))
  on conflict (organisation_id, role)
  do update set card_order = excluded.card_order, updated_by = excluded.updated_by,
                updated_at = excluded.updated_at;

  return p_card_order;
end;
$$;

create or replace function public.dashboard_reset_role_default(
  p_organisation_id uuid,
  p_role text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if not (public.is_platform_owner()
          or public.has_org_role_names(p_organisation_id, array['organisation_admin'])) then
    raise exception 'organisation_admin_only' using errcode = '42501';
  end if;
  delete from public.dashboard_role_defaults
  where organisation_id = p_organisation_id and role = p_role;
end;
$$;

-- Effective layout for the caller: own prefs, else own role's default, else NULL
-- (= app default = today's dashboard). Cards no longer allowed for the caller's
-- current role are dropped on read (e.g. after a role change).
create or replace function public.dashboard_get_my_layout(p_organisation_id uuid)
returns table (card_order text[], source text)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_cards text[];
  v_allowed text[];
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  v_role := public.dashboard_caller_role(p_organisation_id);
  if v_role is null then
    raise exception 'not_a_member' using errcode = '42501';
  end if;
  v_allowed := public.dashboard_cards_for_role(v_role);

  select p.card_order into v_cards from public.dashboard_user_prefs p
  where p.organisation_id = p_organisation_id and p.user_id = v_uid;
  if found then
    return query select array(select c from unnest(v_cards) with ordinality u(c, n)
                              where c = any (v_allowed) order by n), 'user'::text;
    return;
  end if;

  select d.card_order into v_cards from public.dashboard_role_defaults d
  where d.organisation_id = p_organisation_id and d.role = v_role;
  if found then
    return query select array(select c from unnest(v_cards) with ordinality u(c, n)
                              where c = any (v_allowed) order by n), 'role_default'::text;
    return;
  end if;

  return query select null::text[], 'app_default'::text;
end;
$$;

revoke all on function public.dashboard_save_user_prefs(uuid, text[]) from public, anon;
revoke all on function public.dashboard_reset_user_prefs(uuid) from public, anon;
revoke all on function public.dashboard_save_role_default(uuid, text, text[]) from public, anon;
revoke all on function public.dashboard_reset_role_default(uuid, text) from public, anon;
revoke all on function public.dashboard_get_my_layout(uuid) from public, anon;
grant execute on function public.dashboard_save_user_prefs(uuid, text[]) to authenticated, service_role;
grant execute on function public.dashboard_reset_user_prefs(uuid) to authenticated, service_role;
grant execute on function public.dashboard_save_role_default(uuid, text, text[]) to authenticated, service_role;
grant execute on function public.dashboard_reset_role_default(uuid, text) to authenticated, service_role;
grant execute on function public.dashboard_get_my_layout(uuid) to authenticated, service_role;

commit;
