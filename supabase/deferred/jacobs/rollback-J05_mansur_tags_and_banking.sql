-- =============================================================================
-- rollback-J05: clear the 'mansur' tags J05 set in the target org.
-- =============================================================================
-- Sets owner_tag back to NULL (J05 only ever tagged rows that the copy had
-- tagged 'fadia' or left untagged; if you need the exact prior values, take the
-- pre-flight dump in README first). Does NOT revert settings.invoice_print or the
-- driver banking overrides: they are copies of source data and harmless.
-- Refuses when invoices in the target carry owner_tag 'mansur' (re-tag first).
-- =============================================================================

begin;

do $rb$
declare
  v_slug text := coalesce(nullif(current_setting('app.jacobs_target_slug', true), ''), 'jacobs-org');
  v_target uuid;
  v_n int;
begin
  select o.id into v_target from public.organisations o where o.slug = v_slug;
  if v_target is null then
    raise exception 'rollback-J05: no org with slug %', v_slug;
  end if;
  if exists (select 1 from public.invoices i where i.organisation_id = v_target and i.owner_tag = 'mansur') then
    raise exception 'rollback-J05: invoices in % are tagged mansur; re-tag them first', v_slug;
  end if;
  perform set_config('app.preserve_audit_actor', 'true', true);
  update public.drivers set owner_tag = null where organisation_id = v_target and owner_tag = 'mansur';
  get diagnostics v_n = row_count;
  raise notice 'rollback-J05: % driver(s) untagged', v_n;
  update public.vehicles set owner_tag = null where organisation_id = v_target and owner_tag = 'mansur';
  get diagnostics v_n = row_count;
  raise notice 'rollback-J05: % vehicle(s) untagged', v_n;
  perform set_config('app.preserve_audit_actor', 'false', true);
end;
$rb$;

commit;
