-- =============================================================================
-- 00122: pre-launch hardening (Route C, step 1)
--
--  1. settings_patch_org_settings: the 8 feature_* keys join the 8 pricing /
--     billing keys in v_platform_only (16 platform-only keys). An
--     organisation_admin patching any of them gets 42501 locked_pending_signoff;
--     the platform owner still can.
--  2. plans: scrub unbuilt promises (SSO, AI, portals, QR boarding, payroll,
--     geofences) from the stored copy; Starter / Growth / Scale copy matches
--     what ships. Scale is marked "Early access — contact us". CSV export is
--     never presented as a paid gate. Idempotent UPDATEs by plan code; prices,
--     vehicle allowances and module_entitlements are untouched.
--  3. org_entitled_modules: fail closed. No active/trialing subscription (or a
--     plan with no entitlement rows) now returns an empty set instead of the
--     old fail-open module list.
--
-- Does not touch rate cards or invoice logic. Not applied to any remote database.
-- =============================================================================

begin;

-- 1. Same body as 00118 section 4b; only v_platform_only changes.
create or replace function public.settings_patch_org_settings(
  p_organisation_id uuid,
  p_patch jsonb
)
returns public.org_settings
language plpgsql
security definer
set search_path = public
as $$
declare
  v_allowed constant text[] := array[
    'company_legal_name','company_registration_number','company_vat_number',
    'company_address_lines','company_phone','company_email',
    'invoice_vat_enabled','invoice_vat_rate',
    'week_starts_on','pay_run_cutoff_dow',
    'reminder_lead_days','maintenance_due_soon_days',
    'invoice_numbering_enabled','invoice_number_prefix','invoice_number_padding','invoice_next_number',
    'invoice_payment_terms_days','invoice_payment_terms_text','invoice_footer_text',
    'feature_role_modules','feature_required_driver_docs','feature_custom_fields',
    'feature_trip_rules','feature_preferred_workshops','feature_fuel_income_flag',
    'feature_brand_accent','feature_csv_export',
    'feature_pricing_settings','fuel_price_basis','fuel_income_flag_pct',
    'brand_accent_color','trip_required_fields','trip_number_format'
  ];
  v_platform_only constant text[] := array[
    'feature_pricing_settings','fuel_price_basis',
    'invoice_vat_enabled','invoice_vat_rate',
    'invoice_numbering_enabled','invoice_next_number',
    'week_starts_on','pay_run_cutoff_dow',
    'feature_role_modules','feature_required_driver_docs',
    'feature_custom_fields','feature_trip_rules',
    'feature_preferred_workshops','feature_fuel_income_flag',
    'feature_brand_accent','feature_csv_export'
  ];
  v_key text;
  v_row public.org_settings;
  v_max_seq bigint;
begin
  if not (public.is_platform_owner()
          or public.has_org_role_names(p_organisation_id, array['organisation_admin'])) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'invalid_patch';
  end if;

  for v_key in select jsonb_object_keys(p_patch) loop
    if not (v_key = any (v_allowed)) then
      raise exception 'unknown_setting: %', v_key;
    end if;
    -- Keys that change money, numbering or periods stay locked until CoS signs off.
    if v_key = any (v_platform_only) and not public.is_platform_owner() then
      raise exception 'locked_pending_signoff: %', v_key using errcode = '42501';
    end if;
  end loop;

  insert into public.org_settings (organisation_id)
  values (p_organisation_id)
  on conflict (organisation_id) do nothing;

  -- Lock the row so a next-number change cannot race an allocation.
  select * into v_row from public.org_settings
   where organisation_id = p_organisation_id for update;

  if p_patch ? 'invoice_next_number' then
    select coalesce(max(invoice_seq), 0) into v_max_seq
      from public.invoices where organisation_id = p_organisation_id;
    if (p_patch ->> 'invoice_next_number')::bigint <= v_max_seq then
      raise exception 'next_number_must_exceed_last_issued';
    end if;
  end if;

  update public.org_settings s set
    company_legal_name = case when p_patch ? 'company_legal_name' then nullif(btrim(p_patch ->> 'company_legal_name'), '') else s.company_legal_name end,
    company_registration_number = case when p_patch ? 'company_registration_number' then nullif(btrim(p_patch ->> 'company_registration_number'), '') else s.company_registration_number end,
    company_vat_number = case when p_patch ? 'company_vat_number' then nullif(btrim(p_patch ->> 'company_vat_number'), '') else s.company_vat_number end,
    company_address_lines = case when p_patch ? 'company_address_lines' then array(select jsonb_array_elements_text(p_patch -> 'company_address_lines')) else s.company_address_lines end,
    company_phone = case when p_patch ? 'company_phone' then nullif(btrim(p_patch ->> 'company_phone'), '') else s.company_phone end,
    company_email = case when p_patch ? 'company_email' then nullif(btrim(p_patch ->> 'company_email'), '') else s.company_email end,
    invoice_vat_enabled = case when p_patch ? 'invoice_vat_enabled' then (p_patch ->> 'invoice_vat_enabled')::boolean else s.invoice_vat_enabled end,
    invoice_vat_rate = case when p_patch ? 'invoice_vat_rate' then (p_patch ->> 'invoice_vat_rate')::numeric else s.invoice_vat_rate end,
    week_starts_on = case when p_patch ? 'week_starts_on' then (p_patch ->> 'week_starts_on')::smallint else s.week_starts_on end,
    pay_run_cutoff_dow = case when p_patch ? 'pay_run_cutoff_dow' then (p_patch ->> 'pay_run_cutoff_dow')::smallint else s.pay_run_cutoff_dow end,
    reminder_lead_days = case when p_patch ? 'reminder_lead_days' then (p_patch ->> 'reminder_lead_days')::integer else s.reminder_lead_days end,
    maintenance_due_soon_days = case when p_patch ? 'maintenance_due_soon_days' then (p_patch ->> 'maintenance_due_soon_days')::integer else s.maintenance_due_soon_days end,
    invoice_numbering_enabled = case when p_patch ? 'invoice_numbering_enabled' then (p_patch ->> 'invoice_numbering_enabled')::boolean else s.invoice_numbering_enabled end,
    invoice_number_prefix = case when p_patch ? 'invoice_number_prefix' then coalesce(p_patch ->> 'invoice_number_prefix', '') else s.invoice_number_prefix end,
    invoice_number_padding = case when p_patch ? 'invoice_number_padding' then (p_patch ->> 'invoice_number_padding')::smallint else s.invoice_number_padding end,
    invoice_next_number = case when p_patch ? 'invoice_next_number' then (p_patch ->> 'invoice_next_number')::bigint else s.invoice_next_number end,
    invoice_payment_terms_days = case when p_patch ? 'invoice_payment_terms_days' then (p_patch ->> 'invoice_payment_terms_days')::integer else s.invoice_payment_terms_days end,
    invoice_payment_terms_text = case when p_patch ? 'invoice_payment_terms_text' then nullif(btrim(p_patch ->> 'invoice_payment_terms_text'), '') else s.invoice_payment_terms_text end,
    invoice_footer_text = case when p_patch ? 'invoice_footer_text' then nullif(btrim(p_patch ->> 'invoice_footer_text'), '') else s.invoice_footer_text end,
    feature_role_modules = case when p_patch ? 'feature_role_modules' then (p_patch ->> 'feature_role_modules')::boolean else s.feature_role_modules end,
    feature_required_driver_docs = case when p_patch ? 'feature_required_driver_docs' then (p_patch ->> 'feature_required_driver_docs')::boolean else s.feature_required_driver_docs end,
    feature_custom_fields = case when p_patch ? 'feature_custom_fields' then (p_patch ->> 'feature_custom_fields')::boolean else s.feature_custom_fields end,
    feature_trip_rules = case when p_patch ? 'feature_trip_rules' then (p_patch ->> 'feature_trip_rules')::boolean else s.feature_trip_rules end,
    feature_preferred_workshops = case when p_patch ? 'feature_preferred_workshops' then (p_patch ->> 'feature_preferred_workshops')::boolean else s.feature_preferred_workshops end,
    feature_fuel_income_flag = case when p_patch ? 'feature_fuel_income_flag' then (p_patch ->> 'feature_fuel_income_flag')::boolean else s.feature_fuel_income_flag end,
    feature_brand_accent = case when p_patch ? 'feature_brand_accent' then (p_patch ->> 'feature_brand_accent')::boolean else s.feature_brand_accent end,
    feature_csv_export = case when p_patch ? 'feature_csv_export' then (p_patch ->> 'feature_csv_export')::boolean else s.feature_csv_export end,
    feature_pricing_settings = case when p_patch ? 'feature_pricing_settings' then (p_patch ->> 'feature_pricing_settings')::boolean else s.feature_pricing_settings end,
    fuel_price_basis = case when p_patch ? 'fuel_price_basis' then p_patch ->> 'fuel_price_basis' else s.fuel_price_basis end,
    fuel_income_flag_pct = case when p_patch ? 'fuel_income_flag_pct' then (p_patch ->> 'fuel_income_flag_pct')::numeric else s.fuel_income_flag_pct end,
    brand_accent_color = case when p_patch ? 'brand_accent_color' then nullif(p_patch ->> 'brand_accent_color', '') else s.brand_accent_color end,
    trip_required_fields = case when p_patch ? 'trip_required_fields' then array(select jsonb_array_elements_text(p_patch -> 'trip_required_fields')) else s.trip_required_fields end,
    trip_number_format = case when p_patch ? 'trip_number_format' then nullif(btrim(p_patch ->> 'trip_number_format'), '') else s.trip_number_format end,
    updated_by = auth.uid()
  where s.organisation_id = p_organisation_id
  returning * into v_row;

  -- Audit: which keys changed, never the values.
  insert into public.audit_logs (organisation_id, actor_id, action, entity_type, entity_id, metadata)
  values (p_organisation_id, auth.uid(), 'settings.updated', 'org_settings', p_organisation_id,
          jsonb_build_object('keys', (select jsonb_agg(k) from jsonb_object_keys(p_patch) k)));

  return v_row;
end;
$$;

revoke all on function public.settings_patch_org_settings(uuid, jsonb) from public, anon;
grant execute on function public.settings_patch_org_settings(uuid, jsonb) to authenticated, service_role;

-- 2. Plan copy.
update public.plans set
  tagline = 'On the road',
  description = 'Core trips, drivers, vehicles, compliance, fuel logging, a basic accident log, invoicing and CSV exports. For owner-operators and small shuttles (1–15 vehicles). R990/month includes 8 vehicles, then R99 per extra vehicle.',
  updated_at = timezone('utc', now())
where code = 'starter';

update public.plans set
  tagline = 'In control',
  description = 'Everything in Starter, plus Maintenance, Worth keeping, the Fuel receipt scanner, Accident follow-up & costs and custom required driver docs. For growing fleets (15–60 vehicles). R2,490/month includes 25 vehicles, then R79 per extra vehicle.',
  updated_at = timezone('utc', now())
where code = 'growth';

update public.plans set
  tagline = 'Early access — contact us',
  description = 'Early access — contact us. Everything in Growth, plus upcoming Driver–Vehicle Profitability and deep fleet analytics. For multi-depot fleets (60–200 vehicles). R6,990/month includes 60 vehicles, then R59 per extra vehicle.',
  updated_at = timezone('utc', now())
where code = 'scale';

-- 3. Fail closed. Same signature, security and gate as 00076a; only the
--    fallback changes (empty set instead of the old fail-open list).
create or replace function public.org_entitled_modules(p_organisation_id uuid)
returns text[]
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select case
    when public.is_platform_owner() or public.is_org_member(p_organisation_id) then
      coalesce(
        (
          select array_agg(distinct e.module_key order by e.module_key)
          from public.subscriptions s
          join public.module_entitlements e on e.plan_id = s.plan_id
          where s.organisation_id = p_organisation_id
            and s.status in ('trialing', 'active')
        ),
        array[]::text[]
      )
    else
      array[]::text[]
  end;
$$;

revoke all on function public.org_entitled_modules(uuid) from public, anon;
grant execute on function public.org_entitled_modules(uuid) to authenticated, service_role;

commit;
