-- =============================================================================
-- 00108: generate_period_invoice skips fuel fill-ups with no amount (no R0)
-- =============================================================================
-- Not applied to any remote database (Engineering applies after review).
-- Body = the 00101 body (owner stamp, search_path pin, status 'issued',
-- auth) with exactly three changes (GO.md 5.4 + section 10 items 8 and 9):
--   1. Fuel fill-ups with no amount (no slip amount entered yet) are SKIPPED:
--      no R0 line, the invoice is still created (GO.md 10.9.1, which replaces
--      the earlier "refuse" rule). The screen warns first with
--      count_unpriced_fuel_fillups (00107); the skipped rows stay on the fuel
--      checklist and are not billed later by this invoice.
--   2. Fuel line amount = total_amount, else round(litres * unit_price, 2);
--      no coalesce(..., 0) and no `else 0`.
--   3. Fuel line unit price = unit_price, else round(total / litres, 4); no
--      coalesce(unit_price, 0).
-- Who and what the period invoice bills is unchanged (same fill-ups, trips,
-- rate cards, owner stamp). Requires 00107.
-- Rollback: supabase/rollback-00108.sql (the exact 00101 body).
-- =============================================================================

begin;

create or replace function public.generate_period_invoice(
  p_organisation_id uuid,
  p_company_id uuid,
  p_period_start date,
  p_period_end date
)
returns public.invoices
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  can_generate boolean;
  existing public.invoices%rowtype;
  inv public.invoices%rowtype;
  fill public.fuel_fillups%rowtype;
  trip_row record;
  card public.rate_cards%rowtype;
  line_amount numeric;
  line_unit_price numeric;
  running_total numeric := 0;
  trip_rate numeric;
  trip_card_id uuid;
  v_owner_tag text;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if p_period_end <= p_period_start then
    raise exception 'period_end must be after period_start';
  end if;

  can_generate := public.is_platform_owner()
    or public.has_org_role_names(
      p_organisation_id,
      array['organisation_admin', 'manager']
    );

  if not can_generate then
    raise exception 'Not authorised to generate invoices';
  end if;

  if not exists (
    select 1 from public.companies c
    where c.id = p_company_id
      and c.organisation_id = p_organisation_id
      and c.deleted_at is null
  ) then
    raise exception 'Company not found';
  end if;

  perform pg_advisory_xact_lock(
    hashtext(p_organisation_id::text || ':' || p_company_id::text),
    hashtext(p_period_start::text || ':' || p_period_end::text)
  );

  select * into existing
  from public.invoices i
  where i.organisation_id = p_organisation_id
    and i.company_id = p_company_id
    and i.period_start = p_period_start
    and i.period_end = p_period_end
    and i.deleted_at is null
    and i.status <> 'void'
    and i.driver_id is null
  limit 1;

  if found then
    return existing;
  end if;

  begin
    insert into public.invoices (
      organisation_id,
      company_id,
      period_start,
      period_end,
      status,
      generated_by
    )
    values (
      p_organisation_id,
      p_company_id,
      p_period_start,
      p_period_end,
      'draft',
      auth.uid()
    )
    returning * into inv;
  exception
    when unique_violation then
      select * into inv
      from public.invoices i
      where i.organisation_id = p_organisation_id
        and i.company_id = p_company_id
        and i.period_start = p_period_start
        and i.period_end = p_period_end
        and i.deleted_at is null
        and i.status <> 'void'
        and i.driver_id is null
      limit 1;

      if not found then
        raise;
      end if;

      return inv;
  end;

  for fill in
    select f.*
    from public.fuel_fillups f
    where f.organisation_id = p_organisation_id
      and f.company_id = p_company_id
      and f.deleted_at is null
      and f.filled_at >= p_period_start::timestamptz
      and f.filled_at < p_period_end::timestamptz
      -- Skip fill-ups with no slip amount: no R0 line (they stay on the checklist).
      and (f.unit_price is not null or f.total_amount is not null)
    order by f.filled_at
  loop
    line_amount := coalesce(fill.total_amount, round(fill.litres * fill.unit_price, 2));
    line_unit_price := coalesce(fill.unit_price, round(fill.total_amount / fill.litres, 4));
    if line_amount is null then
      -- Unreachable (unpriced rows are skipped above); never bill R0.
      raise exception 'Fuel fill-up % has no amount', fill.id;
    end if;
    running_total := running_total + line_amount;

    insert into public.invoice_lines (
      organisation_id,
      invoice_id,
      line_type,
      fuel_fillup_id,
      description,
      quantity,
      unit_price,
      amount
    )
    values (
      p_organisation_id,
      inv.id,
      'fuel',
      fill.id,
      format(
        'Fuel %s L @ %s km (%s)',
        fill.litres::text,
        fill.odometer_km::text,
        to_char(fill.filled_at at time zone 'UTC', 'YYYY-MM-DD')
      ),
      fill.litres,
      line_unit_price,
      line_amount
    );
  end loop;

  select rc.unit_amount, rc.id into trip_rate, trip_card_id
  from public.rate_cards rc
  where rc.organisation_id = p_organisation_id
    and rc.deleted_at is null
    and rc.line_type = 'trip'
    and rc.unit = 'trip'
    and (rc.company_id = p_company_id or rc.company_id is null)
    and rc.effective_from <= p_period_start
    and (rc.effective_to is null or rc.effective_to >= p_period_start)
  order by rc.company_id nulls last, rc.effective_from desc
  limit 1;

  if trip_rate is not null then
    for trip_row in
      select t.id, t.planned_start
      from public.trips t
      join public.trip_assignments ta
        on ta.trip_id = t.id
       and ta.organisation_id = t.organisation_id
       and ta.deleted_at is null
       and ta.released_at is null
      join public.vehicles v
        on v.id = ta.vehicle_id
       and v.deleted_at is null
      where t.organisation_id = p_organisation_id
        and t.deleted_at is null
        and t.status = 'completed'
        and v.company_id = p_company_id
        and t.planned_start >= p_period_start::timestamptz
        and t.planned_start < p_period_end::timestamptz
      order by t.planned_start
    loop
      line_amount := round(trip_rate, 2);
      running_total := running_total + line_amount;

      insert into public.invoice_lines (
        organisation_id,
        invoice_id,
        line_type,
        rate_card_id,
        trip_id,
        description,
        quantity,
        unit_price,
        amount
      )
      values (
        p_organisation_id,
        inv.id,
        'trip',
        trip_card_id,
        trip_row.id,
        format(
          'Completed trip %s',
          to_char(trip_row.planned_start at time zone 'UTC', 'YYYY-MM-DD HH24:MI')
        ),
        1,
        trip_rate,
        line_amount
      );
    end loop;
  end if;

  for card in
    select rc.*
    from public.rate_cards rc
    where rc.organisation_id = p_organisation_id
      and rc.deleted_at is null
      and rc.line_type = 'fixed'
      and rc.unit = 'fixed'
      and (rc.company_id = p_company_id or rc.company_id is null)
      and rc.effective_from < p_period_end
      and (rc.effective_to is null or rc.effective_to >= p_period_start)
    order by rc.name
  loop
    line_amount := round(card.unit_amount, 2);
    running_total := running_total + line_amount;

    insert into public.invoice_lines (
      organisation_id,
      invoice_id,
      line_type,
      rate_card_id,
      description,
      quantity,
      unit_price,
      amount
    )
    values (
      p_organisation_id,
      inv.id,
      'fixed',
      card.id,
      card.name,
      1,
      card.unit_amount,
      line_amount
    );
  end loop;

  -- Owner stamp: only when every trip line on this invoice resolves (via the
  -- same active assignment join) to a driver with one shared non-null owner_tag.
  select case
           when count(*) = 0 then null
           when count(*) filter (where d.owner_tag is null) > 0 then null
           when count(distinct d.owner_tag) = 1 then min(d.owner_tag)
           else null
         end
  into v_owner_tag
  from public.invoice_lines il
  join public.trip_assignments ta
    on ta.trip_id = il.trip_id
   and ta.organisation_id = il.organisation_id
   and ta.deleted_at is null
   and ta.released_at is null
  join public.vehicles v
    on v.id = ta.vehicle_id
   and v.deleted_at is null
   and v.company_id = p_company_id
  left join public.drivers d
    on d.id = ta.driver_id
  where il.invoice_id = inv.id
    and il.line_type = 'trip';

  update public.invoices
  set subtotal = running_total,
      total = running_total,
      status = 'issued',
      issued_at = timezone('utc', now()),
      owner_tag = v_owner_tag
  where id = inv.id
  returning * into inv;

  return inv;
end;
$$;

commit;
