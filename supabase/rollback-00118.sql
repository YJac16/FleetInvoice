-- =============================================================================
-- ROLLBACK: 00118_settings_and_bank_details.sql (revised 00118). NOT RUN.
-- Manual script. First puts the bank details back into organisations.settings
-- (invoice_print.banking and invoice_print.owners.<tag>.banking), exactly where
-- they were before 00118, then removes only what 00118 adds.
--
-- WARNING: dropping the new tables and invoice snapshot columns loses any
-- settings, per-vehicle intervals and assigned invoice numbers saved after
-- 00118. Export them first if they matter. After rollback, bank details are
-- again readable by every member of the org (the pre-00118 state).
-- =============================================================================

begin;

-- 1. Drop the guard that strips banking from organisations.settings.
drop trigger if exists organisations_capture_banking on public.organisations;
drop function if exists public.org_settings_capture_banking();

-- 2. Restore bank details into organisations.settings.
do $$
declare
  r record;
begin
  if to_regclass('public.org_invoice_banking') is null then
    return;
  end if;
  for r in select organisation_id, owner_tag, banking from public.org_invoice_banking loop
    if r.owner_tag = '' then
      update public.organisations
         set settings = jsonb_set(
               jsonb_set(coalesce(settings, '{}'::jsonb), '{invoice_print}',
                         coalesce(settings -> 'invoice_print', '{}'::jsonb), true),
               '{invoice_print,banking}', r.banking, true)
       where id = r.organisation_id;
    else
      update public.organisations
         set settings = jsonb_set(
               jsonb_set(
                 jsonb_set(coalesce(settings, '{}'::jsonb), '{invoice_print}',
                           coalesce(settings -> 'invoice_print', '{}'::jsonb), true),
                 '{invoice_print,owners}',
                 coalesce(settings -> 'invoice_print' -> 'owners', '{}'::jsonb), true),
               array['invoice_print', 'owners', r.owner_tag],
               coalesce(settings -> 'invoice_print' -> 'owners' -> r.owner_tag, '{}'::jsonb) || jsonb_build_object('banking', r.banking),
               true)
       where id = r.organisation_id;
    end if;
  end loop;
end $$;

-- 3. Drop the issue trigger.
drop trigger if exists invoices_settings_on_issue on public.invoices;
drop function if exists public.settings_on_invoice_issue();

-- 4. Drop functions added by 00118.
drop function if exists public.settings_get_org_settings(uuid);
drop function if exists public.settings_update_org_logo(uuid, text);
drop function if exists public.settings_update_invoice_print(uuid, jsonb, jsonb);
drop function if exists public.settings_assign_invoice_number(uuid);
drop function if exists public.settings_update_invoice_banking(uuid, jsonb, text);
drop function if exists public.settings_patch_org_settings(uuid, jsonb);
drop function if exists public.settings_update_org_profile(uuid, text);

drop table if exists public.org_invoice_banking;

drop index if exists public.invoices_org_invoice_number_uidx;
drop index if exists public.invoices_org_invoice_seq_uidx;
alter table public.invoices
  drop column if exists settings_snapshot,
  drop column if exists due_date,
  drop column if exists payment_terms_days,
  drop column if exists total_incl_vat,
  drop column if exists vat_amount,
  drop column if exists vat_rate,
  drop column if exists vat_inclusive,
  drop column if exists vat_enabled,
  drop column if exists invoice_seq,
  drop column if exists invoice_number;

drop table if exists public.maintenance_vehicle_intervals;
drop function if exists public.guard_mvi_same_org();
drop table if exists public.org_settings;

-- NICE
drop table if exists public.custom_field_values;
drop table if exists public.org_custom_field_defs;
alter table public.vehicles drop column if exists category_id;
drop table if exists public.org_vehicle_categories;
drop table if exists public.org_required_driver_docs;
drop table if exists public.user_preferences;
drop table if exists public.org_role_modules;
drop table if exists public.maintenance_service_types;
alter table public.suppliers drop column if exists preferred;

commit;
