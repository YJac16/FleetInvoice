-- =============================================================================
-- 00123: Driver-Vehicle Profitability (Scale) + Platform Control Centre
--
-- PREVIEW / DEMO ONLY. Not applied to any remote database.
--
-- A. Profitability (plan = 'scale' AND organisation_admin / platform_owner)
--    * org_is_scale(org), profitability_access(org): the single access rule,
--      used by RLS and by every RPC below. Fails closed.
--    * driver_pay_configs: per-driver pay mode (none | per_trip |
--      percent_revenue | flat_period); driver_id NULL = organisation default.
--    * profitability_set_driver_pay(): validated upsert (+ tenant audit entry).
--    * profitability_rows(): per Driver-Vehicle aggregates. Revenue comes from
--      issued/paid invoice lines (drafts only when asked). Missing cost data is
--      returned as NULL / zero record counts, never as 0 cost.
-- B. Platform Control Centre (is_platform_owner() only)
--    * platform_audit_logs: separate from tenant audit_logs, immutable,
--      RLS select = platform owner only, no client write policy at all.
--    * platform_feature_flags (+ per-org overrides): single registry.
--    * platform_set_org_plan(), platform_set_feature_flag(): audited, reason
--      required. platform_overview(), platform_list_orgs(),
--      platform_list_feature_flags(): read RPCs.
-- Does not touch rate cards, invoice logic or prices shown to drivers.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- A0. Feature flag registry first (profitability_access consults a kill switch)
-- ---------------------------------------------------------------------------

create table if not exists public.platform_feature_flags (
  key text primary key,
  label text not null,
  description text,
  default_enabled boolean not null default false,
  updated_by uuid,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint platform_feature_flags_key_check check (key ~ '^[a-z][a-z0-9_]{2,63}$')
);

create table if not exists public.platform_feature_flag_overrides (
  flag_key text not null references public.platform_feature_flags (key) on delete cascade,
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  enabled boolean not null,
  updated_by uuid,
  updated_at timestamptz not null default timezone('utc', now()),
  primary key (flag_key, organisation_id)
);

alter table public.platform_feature_flags enable row level security;
alter table public.platform_feature_flag_overrides enable row level security;

drop policy if exists platform_feature_flags_select on public.platform_feature_flags;
create policy platform_feature_flags_select on public.platform_feature_flags
  for select using (public.is_platform_owner());

drop policy if exists platform_feature_flag_overrides_select on public.platform_feature_flag_overrides;
create policy platform_feature_flag_overrides_select on public.platform_feature_flag_overrides
  for select using (public.is_platform_owner());

-- No insert/update/delete policy: writes only through platform_set_feature_flag().
revoke all on public.platform_feature_flags from anon, authenticated;
revoke all on public.platform_feature_flag_overrides from anon, authenticated;
grant select on public.platform_feature_flags to authenticated;
grant select on public.platform_feature_flag_overrides to authenticated;

insert into public.platform_feature_flags (key, label, description, default_enabled)
values (
  'profitability_module',
  'Driver-Vehicle Profitability',
  'Kill switch for the Profitability module (Scale plan). Off hides it for everyone it is switched off for, even on Scale.',
  true
)
on conflict (key) do nothing;

-- Boolean only: safe for any signed-in user (leaks nothing but one flag state).
create or replace function public.platform_feature_enabled(p_key text, p_org uuid default null)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select o.enabled
       from public.platform_feature_flag_overrides o
      where o.flag_key = p_key and p_org is not null and o.organisation_id = p_org),
    (select f.default_enabled from public.platform_feature_flags f where f.key = p_key),
    false
  );
$$;

-- ---------------------------------------------------------------------------
-- A1. Access rule
-- ---------------------------------------------------------------------------

create or replace function public.org_is_scale(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.subscriptions s
      join public.plans p on p.id = s.plan_id
     where s.organisation_id = p_org
       and p.code = 'scale'
       and s.status in ('trialing', 'active')
  );
$$;

create or replace function public.profitability_access(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
     and p_org is not null
     and (
       public.is_platform_owner()
       or exists (
         select 1
           from public.organisation_members m
          where m.organisation_id = p_org
            and m.user_id = auth.uid()
            and m.status = 'active'
            and m.deleted_at is null
            and m.role::text = 'organisation_admin'
       )
     )
     and public.org_is_scale(p_org)
     and public.platform_feature_enabled('profitability_module', p_org);
$$;

-- ---------------------------------------------------------------------------
-- A2. Driver pay configuration
-- ---------------------------------------------------------------------------

create table if not exists public.driver_pay_configs (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  driver_id uuid references public.drivers (id) on delete cascade, -- NULL = organisation default
  pay_mode text not null default 'none',
  per_trip_amount numeric(12, 2),
  percent_revenue numeric(5, 2),
  flat_period_amount numeric(12, 2),
  created_by uuid references auth.users (id) on delete set null,
  updated_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint driver_pay_configs_mode_check
    check (pay_mode in ('none', 'per_trip', 'percent_revenue', 'flat_period')),
  constraint driver_pay_configs_amounts_check check (
    case pay_mode
      when 'none' then true
      when 'per_trip' then per_trip_amount is not null and per_trip_amount >= 0
      when 'percent_revenue' then percent_revenue is not null and percent_revenue >= 0 and percent_revenue <= 100
      when 'flat_period' then flat_period_amount is not null and flat_period_amount >= 0
    end
  )
);

create unique index if not exists driver_pay_configs_org_default_uidx
  on public.driver_pay_configs (organisation_id) where driver_id is null;
create unique index if not exists driver_pay_configs_driver_uidx
  on public.driver_pay_configs (organisation_id, driver_id) where driver_id is not null;

drop trigger if exists driver_pay_configs_set_updated_at on public.driver_pay_configs;
create trigger driver_pay_configs_set_updated_at
before update on public.driver_pay_configs
for each row execute function public.set_updated_at();

alter table public.driver_pay_configs enable row level security;

drop policy if exists driver_pay_configs_select on public.driver_pay_configs;
create policy driver_pay_configs_select on public.driver_pay_configs
  for select using (public.profitability_access(organisation_id));

drop policy if exists driver_pay_configs_insert on public.driver_pay_configs;
create policy driver_pay_configs_insert on public.driver_pay_configs
  for insert with check (public.profitability_access(organisation_id));

drop policy if exists driver_pay_configs_update on public.driver_pay_configs;
create policy driver_pay_configs_update on public.driver_pay_configs
  for update using (public.profitability_access(organisation_id))
  with check (public.profitability_access(organisation_id));

drop policy if exists driver_pay_configs_delete on public.driver_pay_configs;
create policy driver_pay_configs_delete on public.driver_pay_configs
  for delete using (public.profitability_access(organisation_id));

-- Reads under RLS; writes only through profitability_set_driver_pay().
revoke all on public.driver_pay_configs from anon, authenticated;
grant select on public.driver_pay_configs to authenticated;

-- p_mode = 'inherit' (driver rows only) removes the override.
create or replace function public.profitability_set_driver_pay(
  p_organisation_id uuid,
  p_driver_id uuid,
  p_mode text,
  p_per_trip_amount numeric default null,
  p_percent_revenue numeric default null,
  p_flat_period_amount numeric default null
)
returns public.driver_pay_configs
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.driver_pay_configs;
begin
  if not public.profitability_access(p_organisation_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_driver_id is not null and not exists (
    select 1 from public.drivers d
     where d.id = p_driver_id and d.organisation_id = p_organisation_id and d.deleted_at is null
  ) then
    raise exception 'driver_not_in_organisation' using errcode = '22023';
  end if;

  if p_mode = 'inherit' then
    if p_driver_id is null then
      raise exception 'organisation_default_cannot_inherit' using errcode = '22023';
    end if;
    delete from public.driver_pay_configs
     where organisation_id = p_organisation_id and driver_id = p_driver_id
    returning * into v_row;
    perform public.write_audit_log(
      p_organisation_id, 'driver_pay.reset', 'driver', p_driver_id, '{}'::jsonb
    );
    return v_row;
  end if;

  if p_mode is null or p_mode not in ('none', 'per_trip', 'percent_revenue', 'flat_period') then
    raise exception 'invalid_pay_mode' using errcode = '22023';
  end if;

  if p_driver_id is null then
    insert into public.driver_pay_configs as c (
      organisation_id, driver_id, pay_mode, per_trip_amount, percent_revenue,
      flat_period_amount, created_by, updated_by
    ) values (
      p_organisation_id, null, p_mode,
      case when p_mode = 'per_trip' then p_per_trip_amount end,
      case when p_mode = 'percent_revenue' then p_percent_revenue end,
      case when p_mode = 'flat_period' then p_flat_period_amount end,
      auth.uid(), auth.uid()
    )
    on conflict (organisation_id) where driver_id is null do update set
      pay_mode = excluded.pay_mode,
      per_trip_amount = excluded.per_trip_amount,
      percent_revenue = excluded.percent_revenue,
      flat_period_amount = excluded.flat_period_amount,
      updated_by = auth.uid()
    returning * into v_row;
  else
    insert into public.driver_pay_configs as c (
      organisation_id, driver_id, pay_mode, per_trip_amount, percent_revenue,
      flat_period_amount, created_by, updated_by
    ) values (
      p_organisation_id, p_driver_id, p_mode,
      case when p_mode = 'per_trip' then p_per_trip_amount end,
      case when p_mode = 'percent_revenue' then p_percent_revenue end,
      case when p_mode = 'flat_period' then p_flat_period_amount end,
      auth.uid(), auth.uid()
    )
    on conflict (organisation_id, driver_id) where driver_id is not null do update set
      pay_mode = excluded.pay_mode,
      per_trip_amount = excluded.per_trip_amount,
      percent_revenue = excluded.percent_revenue,
      flat_period_amount = excluded.flat_period_amount,
      updated_by = auth.uid()
    returning * into v_row;
  end if;

  perform public.write_audit_log(
    p_organisation_id,
    case when p_driver_id is null then 'driver_pay.default_set' else 'driver_pay.set' end,
    case when p_driver_id is null then 'organisation' else 'driver' end,
    coalesce(p_driver_id, p_organisation_id),
    jsonb_build_object('pay_mode', p_mode)
  );
  return v_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- A3. Aggregates per Driver-Vehicle combination
--
-- Revenue: invoice_lines of type 'trip' on issued/paid invoices (draft only if
-- p_include_drafts), attributed to the trip's current assignment (driver+vehicle),
-- trips dated by planned_start in SAST. Fuel: fuel_fillups with a driver, by
-- filled_at. Maintenance: approved workshop bills (excl. VAT) per vehicle, split
-- across that vehicle's combinations by trip share. NULL / 0 records = no data.
-- ---------------------------------------------------------------------------

create or replace function public.profitability_rows(
  p_organisation_id uuid,
  p_from date,
  p_to date,
  p_include_drafts boolean default false
)
returns table (
  driver_id uuid,
  driver_name text,
  vehicle_id uuid,
  vehicle_name text,
  vehicle_registration text,
  trips integer,
  revenue numeric,
  fuel_cost numeric,
  fuel_records integer,
  fuel_unpriced integer,
  maintenance_cost numeric,
  maintenance_records integer
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_t0 timestamptz;
  v_t1 timestamptz;
begin
  if not public.profitability_access(p_organisation_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'invalid_range' using errcode = '22023';
  end if;

  v_t0 := p_from::timestamp at time zone 'Africa/Johannesburg';
  v_t1 := (p_to + 1)::timestamp at time zone 'Africa/Johannesburg';

  return query
  with rev as (
    select a.driver_id, a.vehicle_id,
           count(*)::int as trips,
           sum(il.amount) as revenue
      from public.invoice_lines il
      join public.invoices i on i.id = il.invoice_id and i.deleted_at is null
      join public.trips t on t.id = il.trip_id and t.deleted_at is null
      join lateral (
        select ta.driver_id, ta.vehicle_id
          from public.trip_assignments ta
         where ta.trip_id = t.id and ta.released_at is null and ta.deleted_at is null
         order by ta.assigned_at desc
         limit 1
      ) a on true
     where il.organisation_id = p_organisation_id
       and il.line_type = 'trip'
       and (i.status in ('issued', 'paid') or (p_include_drafts and i.status = 'draft'))
       and t.planned_start >= v_t0 and t.planned_start < v_t1
       and a.vehicle_id is not null
     group by a.driver_id, a.vehicle_id
  ),
  fuel as (
    select f.driver_id, f.vehicle_id,
           count(*)::int as recs,
           count(*) filter (where f.total_amount is null)::int as unpriced,
           sum(f.total_amount) as cost
      from public.fuel_fillups f
     where f.organisation_id = p_organisation_id
       and f.deleted_at is null
       and f.driver_id is not null
       and f.filled_at >= v_t0 and f.filled_at < v_t1
     group by f.driver_id, f.vehicle_id
  ),
  combos as (
    select r.driver_id, r.vehicle_id from rev r
    union
    select f.driver_id, f.vehicle_id from fuel f
  ),
  maint as (
    select wb.vehicle_id,
           count(*)::int as recs,
           sum(wb.subtotal_excl) as cost
      from public.workshop_bills wb
     where wb.organisation_id = p_organisation_id
       and wb.deleted_at is null
       and wb.status = 'approved'
       and wb.vehicle_id is not null
       and wb.bill_date between p_from and p_to
     group by wb.vehicle_id
  ),
  shares as (
    select c.driver_id, c.vehicle_id,
           coalesce(r.trips, 0) as trips,
           case
             when sum(coalesce(r.trips, 0)) over (partition by c.vehicle_id) > 0
               then coalesce(r.trips, 0)::numeric
                    / sum(coalesce(r.trips, 0)) over (partition by c.vehicle_id)
             else 1.0 / count(*) over (partition by c.vehicle_id)
           end as share
      from combos c
      left join rev r on r.driver_id = c.driver_id and r.vehicle_id = c.vehicle_id
  )
  select c.driver_id,
         d.full_name::text,
         c.vehicle_id,
         v.name::text,
         v.registration_number::text,
         coalesce(r.trips, 0)::int,
         coalesce(r.revenue, 0)::numeric,
         f.cost::numeric,
         coalesce(f.recs, 0)::int,
         coalesce(f.unpriced, 0)::int,
         case when m.recs is null then null else round(m.cost * s.share, 2) end::numeric,
         coalesce(m.recs, 0)::int
    from combos c
    join public.drivers d on d.id = c.driver_id
    join public.vehicles v on v.id = c.vehicle_id
    join shares s on s.driver_id = c.driver_id and s.vehicle_id = c.vehicle_id
    left join rev r on r.driver_id = c.driver_id and r.vehicle_id = c.vehicle_id
    left join fuel f on f.driver_id = c.driver_id and f.vehicle_id = c.vehicle_id
    left join maint m on m.vehicle_id = c.vehicle_id
   order by coalesce(r.revenue, 0) desc, d.full_name;
end;
$$;

-- ---------------------------------------------------------------------------
-- B1. Platform-owner-only audit log (never mixed into tenant audit_logs)
-- ---------------------------------------------------------------------------

create table if not exists public.platform_audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid,
  actor_email text,
  action text not null,
  target_organisation_id uuid,
  target_organisation_name text,
  target_type text,
  target_key text,
  before_state jsonb,
  after_state jsonb,
  reason text not null,
  created_at timestamptz not null default timezone('utc', now()),
  constraint platform_audit_logs_reason_check check (char_length(btrim(reason)) >= 5)
);

create index if not exists platform_audit_logs_created_idx
  on public.platform_audit_logs (created_at desc);
create index if not exists platform_audit_logs_org_idx
  on public.platform_audit_logs (target_organisation_id, created_at desc);

alter table public.platform_audit_logs enable row level security;

drop policy if exists platform_audit_logs_select on public.platform_audit_logs;
create policy platform_audit_logs_select on public.platform_audit_logs
  for select using (public.is_platform_owner());

revoke all on public.platform_audit_logs from anon, authenticated;
grant select on public.platform_audit_logs to authenticated;

create or replace function public.platform_audit_logs_immutable()
returns trigger
language plpgsql
as $$
begin
  raise exception 'platform_audit_logs is append-only' using errcode = '42501';
end;
$$;

drop trigger if exists platform_audit_logs_no_update on public.platform_audit_logs;
create trigger platform_audit_logs_no_update
before update or delete on public.platform_audit_logs
for each row execute function public.platform_audit_logs_immutable();

-- Internal writer, not callable by clients.
create or replace function public.platform_audit_write(
  p_action text,
  p_org uuid,
  p_target_type text,
  p_target_key text,
  p_before jsonb,
  p_after jsonb,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.platform_audit_logs (
    actor_id, actor_email, action, target_organisation_id, target_organisation_name,
    target_type, target_key, before_state, after_state, reason
  ) values (
    auth.uid(),
    (select p.email from public.profiles p where p.id = auth.uid()),
    p_action,
    p_org,
    (select o.name from public.organisations o where o.id = p_org),
    p_target_type, p_target_key, p_before, p_after, btrim(p_reason)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- B2. Platform RPCs (every one starts with the platform-owner check)
-- ---------------------------------------------------------------------------

create or replace function public.platform_set_org_plan(
  p_organisation_id uuid,
  p_plan_code text,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plan public.plans;
  v_sub public.subscriptions;
  v_before jsonb;
  v_after jsonb;
begin
  if auth.uid() is null or not public.is_platform_owner() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_plan_code is null or p_plan_code not in ('starter', 'growth', 'scale') then
    raise exception 'invalid_plan' using errcode = '22023';
  end if;
  if p_reason is null or char_length(btrim(p_reason)) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  if not exists (select 1 from public.organisations o where o.id = p_organisation_id) then
    raise exception 'organisation_not_found' using errcode = '22023';
  end if;

  select * into v_plan from public.plans where code = p_plan_code;
  if v_plan.id is null then
    raise exception 'plan_not_found' using errcode = '22023';
  end if;

  select * into v_sub from public.subscriptions
   where organisation_id = p_organisation_id for update;

  if v_sub.id is null then
    v_before := jsonb_build_object('plan_code', null, 'status', null);
    insert into public.subscriptions (organisation_id, plan_id, status)
    values (p_organisation_id, v_plan.id, 'active')
    returning * into v_sub;
  else
    select jsonb_build_object('plan_code', p.code, 'status', v_sub.status)
      into v_before from public.plans p where p.id = v_sub.plan_id;
    if v_sub.plan_id = v_plan.id then
      raise exception 'plan_unchanged' using errcode = '22023';
    end if;
    update public.subscriptions set plan_id = v_plan.id
     where id = v_sub.id returning * into v_sub;
  end if;

  v_after := jsonb_build_object('plan_code', p_plan_code, 'status', v_sub.status);
  perform public.platform_audit_write(
    'org.plan_changed', p_organisation_id, 'subscription', p_organisation_id::text,
    v_before, v_after, p_reason
  );
  return v_after;
end;
$$;

-- p_enabled NULL with an organisation = clear that override. Without an
-- organisation p_enabled sets the app-wide default and must not be NULL.
create or replace function public.platform_set_feature_flag(
  p_key text,
  p_organisation_id uuid,
  p_enabled boolean,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_flag public.platform_feature_flags;
  v_before jsonb;
  v_after jsonb;
  v_prev boolean;
begin
  if auth.uid() is null or not public.is_platform_owner() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_reason is null or char_length(btrim(p_reason)) < 5 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  select * into v_flag from public.platform_feature_flags where key = p_key for update;
  if v_flag.key is null then
    raise exception 'flag_not_found' using errcode = '22023';
  end if;

  if p_organisation_id is null then
    if p_enabled is null then
      raise exception 'enabled_required' using errcode = '22023';
    end if;
    v_before := jsonb_build_object('default_enabled', v_flag.default_enabled);
    update public.platform_feature_flags
       set default_enabled = p_enabled, updated_by = auth.uid(),
           updated_at = timezone('utc', now())
     where key = p_key;
    v_after := jsonb_build_object('default_enabled', p_enabled);
  else
    if not exists (select 1 from public.organisations o where o.id = p_organisation_id) then
      raise exception 'organisation_not_found' using errcode = '22023';
    end if;
    select o.enabled into v_prev from public.platform_feature_flag_overrides o
     where o.flag_key = p_key and o.organisation_id = p_organisation_id;
    v_before := jsonb_build_object('override', v_prev);
    if p_enabled is null then
      delete from public.platform_feature_flag_overrides
       where flag_key = p_key and organisation_id = p_organisation_id;
    else
      insert into public.platform_feature_flag_overrides (flag_key, organisation_id, enabled, updated_by)
      values (p_key, p_organisation_id, p_enabled, auth.uid())
      on conflict (flag_key, organisation_id) do update
        set enabled = excluded.enabled, updated_by = auth.uid(),
            updated_at = timezone('utc', now());
    end if;
    v_after := jsonb_build_object('override', p_enabled);
  end if;

  perform public.platform_audit_write(
    'flag.changed', p_organisation_id, 'feature_flag', p_key, v_before, v_after, p_reason
  );
  return v_after;
end;
$$;

create or replace function public.platform_overview()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_plans jsonb;
begin
  if auth.uid() is null or not public.is_platform_owner() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select coalesce(jsonb_object_agg(code, n), '{}'::jsonb) into v_plans
  from (
    select coalesce(p.code, 'none') as code, count(*)::int as n
      from public.organisations o
      left join public.subscriptions s on s.organisation_id = o.id
      left join public.plans p on p.id = s.plan_id
     where o.deleted_at is null
     group by 1
  ) x;

  return jsonb_build_object(
    'organisations', (select count(*) from public.organisations o where o.deleted_at is null),
    'active_organisations', (select count(*) from public.organisations o where o.deleted_at is null and o.status::text = 'active'),
    'active_users', (select count(distinct m.user_id) from public.organisation_members m where m.status = 'active' and m.deleted_at is null),
    'vehicles', (select count(*) from public.vehicles v where v.deleted_at is null),
    'drivers', (select count(*) from public.drivers d where d.deleted_at is null),
    'trips_total', (select count(*) from public.trips t where t.deleted_at is null),
    'trips_30d', (select count(*) from public.trips t where t.deleted_at is null and t.planned_start >= now() - interval '30 days' and t.planned_start <= now()),
    'invoices_total', (select count(*) from public.invoices i where i.deleted_at is null and i.status <> 'void'),
    'invoices_30d', (select count(*) from public.invoices i where i.deleted_at is null and i.status <> 'void' and i.created_at >= now() - interval '30 days'),
    'plan_distribution', v_plans
  );
end;
$$;

create or replace function public.platform_list_orgs()
returns table (
  id uuid,
  name text,
  slug text,
  status text,
  plan_code text,
  subscription_status text,
  vehicle_count integer,
  user_count integer,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not public.is_platform_owner() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query
  select o.id, o.name::text, o.slug::text, o.status::text,
         p.code::text, s.status::text,
         (select count(*) from public.vehicles v where v.organisation_id = o.id and v.deleted_at is null)::int,
         (select count(*) from public.organisation_members m where m.organisation_id = o.id and m.status = 'active' and m.deleted_at is null)::int,
         o.created_at
    from public.organisations o
    left join public.subscriptions s on s.organisation_id = o.id
    left join public.plans p on p.id = s.plan_id
   where o.deleted_at is null
   order by o.name;
end;
$$;

create or replace function public.platform_list_feature_flags()
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not public.is_platform_owner() then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'key', f.key,
      'label', f.label,
      'description', f.description,
      'default_enabled', f.default_enabled,
      'overrides', coalesce((
        select jsonb_agg(jsonb_build_object(
          'organisation_id', o.organisation_id,
          'organisation_name', g.name,
          'enabled', o.enabled
        ) order by g.name)
          from public.platform_feature_flag_overrides o
          join public.organisations g on g.id = o.organisation_id
         where o.flag_key = f.key
      ), '[]'::jsonb)
    ) order by f.key)
    from public.platform_feature_flags f
  ), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: authenticated only; each function re-checks its own rule.
-- ---------------------------------------------------------------------------

revoke all on function public.platform_feature_enabled(text, uuid) from public, anon;
revoke all on function public.org_is_scale(uuid) from public, anon, authenticated;
revoke all on function public.profitability_access(uuid) from public, anon;
revoke all on function public.profitability_set_driver_pay(uuid, uuid, text, numeric, numeric, numeric) from public, anon;
revoke all on function public.profitability_rows(uuid, date, date, boolean) from public, anon;
revoke all on function public.platform_audit_write(text, uuid, text, text, jsonb, jsonb, text) from public, anon, authenticated;
revoke all on function public.platform_set_org_plan(uuid, text, text) from public, anon;
revoke all on function public.platform_set_feature_flag(text, uuid, boolean, text) from public, anon;
revoke all on function public.platform_overview() from public, anon;
revoke all on function public.platform_list_orgs() from public, anon;
revoke all on function public.platform_list_feature_flags() from public, anon;

grant execute on function public.platform_feature_enabled(text, uuid) to authenticated;
grant execute on function public.profitability_access(uuid) to authenticated;
grant execute on function public.profitability_set_driver_pay(uuid, uuid, text, numeric, numeric, numeric) to authenticated;
grant execute on function public.profitability_rows(uuid, date, date, boolean) to authenticated;
grant execute on function public.platform_set_org_plan(uuid, text, text) to authenticated;
grant execute on function public.platform_set_feature_flag(text, uuid, boolean, text) to authenticated;
grant execute on function public.platform_overview() to authenticated;
grant execute on function public.platform_list_orgs() to authenticated;
grant execute on function public.platform_list_feature_flags() to authenticated;

commit;
