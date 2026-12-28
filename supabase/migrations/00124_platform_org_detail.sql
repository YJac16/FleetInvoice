-- =============================================================================
-- 00124: platform_org_detail(p_org_id) for the Developer Hub org drawer
--
-- PREVIEW / DEMO ONLY. Not applied to any remote database. Needs 00123.
--
-- SECURITY DEFINER, platform owner only (raises 42501 'unauthorized' for anyone
-- else, including signed-out callers). Read only. Returns one jsonb document:
--   organisation   id, name, slug, status, created_at
--   subscription   status, plan_code, plan_name, current_period_end, cancel_at_period_end
--                  (null when the organisation has no subscription row)
--   counts         total + last_30d for members, drivers, vehicles, trips, invoices
--   flags          every platform flag: key, label, default_enabled, override, effective
--   audit          the 20 latest platform_audit_logs entries targeting this organisation
-- Counts are numbers only: no prices, pay or profitability figures.
-- =============================================================================

begin;

create or replace function public.platform_org_detail(p_org_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_org public.organisations;
begin
  if auth.uid() is null or not public.is_platform_owner() then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  select * into v_org from public.organisations o
   where o.id = p_org_id and o.deleted_at is null;
  if v_org.id is null then
    raise exception 'organisation_not_found' using errcode = '22023';
  end if;

  return jsonb_build_object(
    'organisation', jsonb_build_object(
      'id', v_org.id,
      'name', v_org.name,
      'slug', v_org.slug,
      'status', v_org.status::text,
      'created_at', v_org.created_at
    ),
    'subscription', (
      select jsonb_build_object(
        'status', s.status::text,
        'plan_code', p.code,
        'plan_name', p.name,
        'current_period_end', s.current_period_end,
        'cancel_at_period_end', s.cancel_at_period_end
      )
      from public.subscriptions s
      join public.plans p on p.id = s.plan_id
      where s.organisation_id = p_org_id
    ),
    'counts', jsonb_build_object(
      'total', jsonb_build_object(
        'members', (select count(*) from public.organisation_members m
                     where m.organisation_id = p_org_id and m.status = 'active' and m.deleted_at is null),
        'drivers', (select count(*) from public.drivers d
                     where d.organisation_id = p_org_id and d.deleted_at is null),
        'vehicles', (select count(*) from public.vehicles v
                      where v.organisation_id = p_org_id and v.deleted_at is null),
        'trips', (select count(*) from public.trips t
                   where t.organisation_id = p_org_id and t.deleted_at is null),
        'invoices', (select count(*) from public.invoices i
                      where i.organisation_id = p_org_id and i.deleted_at is null and i.status <> 'void')
      ),
      'last_30d', jsonb_build_object(
        'members', (select count(*) from public.organisation_members m
                     where m.organisation_id = p_org_id and m.status = 'active' and m.deleted_at is null
                       and m.created_at >= now() - interval '30 days'),
        'drivers', (select count(*) from public.drivers d
                     where d.organisation_id = p_org_id and d.deleted_at is null
                       and d.created_at >= now() - interval '30 days'),
        'vehicles', (select count(*) from public.vehicles v
                      where v.organisation_id = p_org_id and v.deleted_at is null
                        and v.created_at >= now() - interval '30 days'),
        'trips', (select count(*) from public.trips t
                   where t.organisation_id = p_org_id and t.deleted_at is null
                     and t.planned_start >= now() - interval '30 days' and t.planned_start <= now()),
        'invoices', (select count(*) from public.invoices i
                      where i.organisation_id = p_org_id and i.deleted_at is null and i.status <> 'void'
                        and i.created_at >= now() - interval '30 days')
      )
    ),
    'flags', coalesce((
      select jsonb_agg(jsonb_build_object(
        'key', f.key,
        'label', f.label,
        'default_enabled', f.default_enabled,
        'override', o.enabled,
        'effective', coalesce(o.enabled, f.default_enabled)
      ) order by f.key)
      from public.platform_feature_flags f
      left join public.platform_feature_flag_overrides o
        on o.flag_key = f.key and o.organisation_id = p_org_id
    ), '[]'::jsonb),
    'audit', coalesce((
      select jsonb_agg(to_jsonb(a) order by a.created_at desc)
      from (
        select l.id, l.actor_email, l.action, l.target_type, l.target_key,
               l.before_state, l.after_state, l.reason, l.created_at
          from public.platform_audit_logs l
         where l.target_organisation_id = p_org_id
         order by l.created_at desc
         limit 20
      ) a
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.platform_org_detail(uuid) from public, anon;
grant execute on function public.platform_org_detail(uuid) to authenticated;

commit;
