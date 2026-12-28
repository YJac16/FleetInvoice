-- =============================================================================
-- 00125: owner tag 'mansur' (third owner) for the Jacobs Org 3-owner merge.
--
--   1. drivers / vehicles / invoices owner_tag CHECK constraints are dropped
--      and re-added to allow ('yaseen', 'fadia', 'mansur') (or null).
--   2. save_driver_capture / save_vehicle_capture (00088 bodies): the ONLY
--      change is v_owner not in ('yaseen', 'fadia') -> ... 'mansur'.
--   3. generate_period_invoice (00101 / 00108) and generate_driver_weekly_invoice
--      are NOT touched: they copy owner_tag verbatim, so a 'mansur' driver
--      yields a 'mansur' invoice with no change to either generator.
--
--   No data is written. Existing rows keep their tag. Not applied anywhere by
--   this branch: prep only (local throwaway Postgres dry-run).
--   Not widened on purpose: org_invoice_banking.owner_tag (00118) and
--   settings_update_invoice_banking (per-owner banking BLOCKS stay
--   yaseen/fadia; Freddy's bank details are a per-DRIVER print override).
-- Rollback: supabase/rollback-00125.sql (refuses while any 'mansur' row exists)
-- =============================================================================

begin;

alter table public.drivers drop constraint if exists drivers_owner_tag_check;
alter table public.drivers add constraint drivers_owner_tag_check
  check (owner_tag is null or owner_tag in ('yaseen', 'fadia', 'mansur'));

alter table public.vehicles drop constraint if exists vehicles_owner_tag_check;
alter table public.vehicles add constraint vehicles_owner_tag_check
  check (owner_tag is null or owner_tag in ('yaseen', 'fadia', 'mansur'));

alter table public.invoices drop constraint if exists invoices_owner_tag_check;
alter table public.invoices add constraint invoices_owner_tag_check
  check (owner_tag is null or owner_tag in ('yaseen', 'fadia', 'mansur'));

-- ---------------------------------------------------------------------------
-- save_driver_capture / save_vehicle_capture: 00088 bodies, owner check only.
-- ---------------------------------------------------------------------------
create or replace function public.save_driver_capture(
  p_actor uuid,
  p_org uuid,
  p_driver_id uuid,
  p_fields jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_action text;
  v_owner text := nullif(btrim(coalesce(p_fields->>'owner_tag', '')), '');
begin
  if not exists (
    select 1 from public.organisation_members om
    where om.organisation_id = p_org and om.user_id = p_actor and om.status = 'active'
      and om.role::text = any (array['organisation_admin','manager','dispatcher','supervisor'])
  ) then
    raise exception 'not_authorised';
  end if;

  if v_owner is not null and v_owner not in ('yaseen', 'fadia', 'mansur') then
    raise exception 'invalid_owner_tag';
  end if;

  if p_driver_id is null then
    insert into public.drivers (
      organisation_id, full_name, email, phone, license_number, license_code, license_code_other,
      license_expires_on, pdp_number, pdp_categories, pdp_expires_on, profile_id, status,
      owner_tag, created_by, updated_by
    ) values (
      p_org,
      p_fields->>'full_name',
      nullif(p_fields->>'email',''),
      nullif(p_fields->>'phone',''),
      nullif(p_fields->>'license_number',''),
      nullif(p_fields->>'license_code',''),
      nullif(p_fields->>'license_code_other',''),
      nullif(p_fields->>'license_expires_on','')::date,
      nullif(p_fields->>'pdp_number',''),
      nullif(p_fields->>'pdp_categories',''),
      nullif(p_fields->>'pdp_expires_on','')::date,
      nullif(p_fields->>'profile_id','')::uuid,
      coalesce(p_fields->>'status','active')::public.entity_status,
      v_owner,
      p_actor,
      p_actor
    ) returning id into v_id;
    v_action := 'driver.created';
  else
    update public.drivers set
      full_name = coalesce(p_fields->>'full_name', full_name),
      email = nullif(p_fields->>'email',''),
      phone = nullif(p_fields->>'phone',''),
      license_number = nullif(p_fields->>'license_number',''),
      license_code = nullif(p_fields->>'license_code',''),
      license_code_other = nullif(p_fields->>'license_code_other',''),
      license_expires_on = nullif(p_fields->>'license_expires_on','')::date,
      pdp_number = nullif(p_fields->>'pdp_number',''),
      pdp_categories = nullif(p_fields->>'pdp_categories',''),
      pdp_expires_on = nullif(p_fields->>'pdp_expires_on','')::date,
      profile_id = nullif(p_fields->>'profile_id','')::uuid,
      status = coalesce(p_fields->>'status', status::text)::public.entity_status,
      owner_tag = case when p_fields ? 'owner_tag' then v_owner else owner_tag end,
      updated_by = p_actor,
      updated_at = timezone('utc', now())
    where id = p_driver_id and organisation_id = p_org and deleted_at is null
    returning id into v_id;
    if v_id is null then raise exception 'not_found'; end if;
    v_action := 'driver.updated';
  end if;

  perform public.write_audit_log(p_org, v_action, 'driver', v_id, jsonb_build_object('full_name', p_fields->>'full_name'), p_actor);
  return v_id;
end;
$$;

create or replace function public.save_vehicle_capture(
  p_actor uuid,
  p_org uuid,
  p_vehicle_id uuid,
  p_fields jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_action text;
  v_owner text := nullif(btrim(coalesce(p_fields->>'owner_tag', '')), '');
begin
  if not exists (
    select 1 from public.organisation_members om
    where om.organisation_id = p_org and om.user_id = p_actor and om.status = 'active'
      and om.role::text = any (array['organisation_admin','manager','dispatcher','supervisor'])
  ) then
    raise exception 'not_authorised';
  end if;

  if v_owner is not null and v_owner not in ('yaseen', 'fadia', 'mansur') then
    raise exception 'invalid_owner_tag';
  end if;

  if p_vehicle_id is null then
    insert into public.vehicles (
      organisation_id, name, registration_number, vin, engine_number, make, model, model_year,
      colour, classification, operating_permit_number, operating_permit_expires_on,
      license_disc_expires_on, vehicle_type, capacity, company_id, status,
      owner_tag, created_by, updated_by
    ) values (
      p_org,
      p_fields->>'name',
      nullif(p_fields->>'registration_number',''),
      nullif(p_fields->>'vin',''),
      nullif(p_fields->>'engine_number',''),
      nullif(p_fields->>'make',''),
      nullif(p_fields->>'model',''),
      nullif(p_fields->>'model_year','')::integer,
      nullif(p_fields->>'colour',''),
      nullif(p_fields->>'classification',''),
      nullif(p_fields->>'operating_permit_number',''),
      nullif(p_fields->>'operating_permit_expires_on','')::date,
      nullif(p_fields->>'license_disc_expires_on','')::date,
      coalesce(p_fields->>'vehicle_type','other')::public.vehicle_type,
      nullif(p_fields->>'capacity','')::integer,
      nullif(p_fields->>'company_id','')::uuid,
      coalesce(p_fields->>'status','active')::public.entity_status,
      v_owner,
      p_actor,
      p_actor
    ) returning id into v_id;
    v_action := 'vehicle.created';
  else
    update public.vehicles set
      name = coalesce(p_fields->>'name', name),
      registration_number = nullif(p_fields->>'registration_number',''),
      vin = nullif(p_fields->>'vin',''),
      engine_number = nullif(p_fields->>'engine_number',''),
      make = nullif(p_fields->>'make',''),
      model = nullif(p_fields->>'model',''),
      model_year = nullif(p_fields->>'model_year','')::integer,
      colour = nullif(p_fields->>'colour',''),
      classification = nullif(p_fields->>'classification',''),
      operating_permit_number = nullif(p_fields->>'operating_permit_number',''),
      operating_permit_expires_on = nullif(p_fields->>'operating_permit_expires_on','')::date,
      license_disc_expires_on = nullif(p_fields->>'license_disc_expires_on','')::date,
      vehicle_type = coalesce(p_fields->>'vehicle_type', vehicle_type::text)::public.vehicle_type,
      capacity = nullif(p_fields->>'capacity','')::integer,
      company_id = nullif(p_fields->>'company_id','')::uuid,
      status = coalesce(p_fields->>'status', status::text)::public.entity_status,
      owner_tag = case when p_fields ? 'owner_tag' then v_owner else owner_tag end,
      updated_by = p_actor,
      updated_at = timezone('utc', now())
    where id = p_vehicle_id and organisation_id = p_org and deleted_at is null
    returning id into v_id;
    if v_id is null then raise exception 'not_found'; end if;
    v_action := 'vehicle.updated';
  end if;

  perform public.write_audit_log(p_org, v_action, 'vehicle', v_id, jsonb_build_object('name', p_fields->>'name'), p_actor);
  return v_id;
end;
$$;


revoke execute on function public.save_driver_capture(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.save_vehicle_capture(uuid, uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_driver_capture(uuid, uuid, uuid, jsonb) to service_role;
grant execute on function public.save_vehicle_capture(uuid, uuid, uuid, jsonb) to service_role;

commit;
