-- LACED MEMBERS CLUB — easier member experience (additive).
-- 1) public programme info for the explainer page, 2) recent cashback list for WhatsApp notifications,
-- 3) LACED Cash codes usable without logging in: the code owner's wallet is always the one charged.
-- Rollback: supabase/rollback/009_members_club_ux.down.sql

create or replace function public.loyalty_public_program() returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'tiers', (select coalesce(jsonb_agg(jsonb_build_object(
                'code', code, 'name', name, 'threshold_minor', threshold_minor, 'cashback_bps', cashback_bps,
                'free_shipping', free_shipping and coalesce((public.loyalty_setting('free_shipping_enforced'))::boolean, false))
              order by rank), '[]'::jsonb) from public.loyalty_tiers where is_active),
    'min_minor', public.loyalty_setting('redemption_min_minor'),
    'cap_bps', public.loyalty_setting('redemption_cap_bps'),
    'expiry_hours', public.loyalty_setting('redemption_expiry_hours'),
    'enabled', public.loyalty_setting('program_enabled'))
$$;

create or replace function public.loyalty_admin_recent_credits(p_days int default 14) returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(x order by x.credited_at desc), '[]'::jsonb) from (
    select o.id as order_id, o.shopify_order_name as order_name, o.cashback_credited_minor,
           (select max(l.created_at) from public.loyalty_ledger l where l.order_id = o.id and l.entry_type = 'cashback_earned') as credited_at,
           a.id as account_id, a.shopify_customer_id, a.first_name, a.last_name, a.phone, a.email,
           a.ledger_balance_minor, a.tier_code
      from public.loyalty_orders o join public.loyalty_accounts a on a.id = o.account_id
     where o.cashback_credited_minor > 0
       and exists (select 1 from public.loyalty_ledger l where l.order_id = o.id and l.entry_type = 'cashback_earned'
                    and l.created_at >= now() - make_interval(days => greatest(1, least(p_days, 90))))
     order by credited_at desc limit 200) x
$$;

create or replace function public.loyalty_apply_order_snapshot(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare
  v_id uuid;
  v_order public.loyalty_orders;
  v_account uuid;
  v_rate int;
  v_tier text;
  v_updated timestamptz := (p->>'updated_at')::timestamptz;
  v_paid boolean := p->>'financial_status' in ('paid', 'partially_refunded', 'refunded', 'partially_paid');
  v_eligible bigint := greatest(0, coalesce((p->>'eligible_minor')::bigint, 0));
  v_dm public.loyalty_dm_orders;
  v_code jsonb;
  v_red public.loyalty_redemptions;
  v_result jsonb;
  v_cap bigint := coalesce((public.loyalty_setting('redemption_cap_bps'))::bigint, 1000);
  v_stale boolean := false;
begin
  if coalesce((p->>'shopify_order_id')::bigint, 0) <= 0 then raise exception 'shopify_order_id required'; end if;

  if p->'customer' is not null and jsonb_typeof(p->'customer') = 'object' and (p->'customer'->>'id') is not null then
    v_account := public.loyalty_ensure_account((p->'customer'->>'id')::bigint, p->'customer'->>'email',
      p->'customer'->>'phone', p->'customer'->>'first_name', p->'customer'->>'last_name');
  end if;

  select * into v_order from public.loyalty_orders where shopify_order_id = (p->>'shopify_order_id')::bigint for update;

  if not found then
    if v_account is not null then
      select t.cashback_bps, t.code into v_rate, v_tier
        from public.loyalty_accounts a join public.loyalty_tiers t on t.code = a.tier_code where a.id = v_account;
    end if;
    insert into public.loyalty_orders (
      shopify_order_id, shopify_order_name, name_key, account_id, currency, payment_method, placed_at,
      shopify_updated_at, shopify_financial_status, shopify_cancelled_at, gross_merchandise_minor, discounts_minor,
      shipping_minor, tax_excluded_minor, original_eligible_minor, eligible_amount_minor, cashback_rate_bps,
      tier_at_order, payment_confirmed, payment_source, payment_confirmed_at)
    values (
      (p->>'shopify_order_id')::bigint, p->>'name', public.loyalty_name_key(p->>'name'), v_account,
      coalesce(p->>'currency', 'EGP'), coalesce(p->>'payment_method', 'unknown'), (p->>'created_at')::timestamptz,
      v_updated, p->>'financial_status', (p->>'cancelled_at')::timestamptz,
      greatest(0, coalesce((p->>'gross_minor')::bigint, 0)), greatest(0, coalesce((p->>'discounts_minor')::bigint, 0)),
      greatest(0, coalesce((p->>'shipping_minor')::bigint, 0)), greatest(0, coalesce((p->>'tax_excluded_minor')::bigint, 0)),
      v_eligible, v_eligible, coalesce(v_rate, 0), v_tier,
      v_paid, case when v_paid then 'shopify' end, case when v_paid then now() end)
    returning * into v_order;
  else
    v_stale := v_order.shopify_updated_at is not null and v_updated is not null and v_updated < v_order.shopify_updated_at;
    if not v_stale then
      update public.loyalty_orders set
        shopify_order_name = coalesce(p->>'name', shopify_order_name),
        name_key = coalesce(public.loyalty_name_key(p->>'name'), name_key),
        account_id = coalesce(account_id, v_account),
        shopify_updated_at = coalesce(v_updated, shopify_updated_at),
        shopify_financial_status = coalesce(p->>'financial_status', shopify_financial_status),
        shopify_cancelled_at = (p->>'cancelled_at')::timestamptz,
        payment_method = coalesce(p->>'payment_method', payment_method),
        gross_merchandise_minor = coalesce((p->>'gross_minor')::bigint, gross_merchandise_minor),
        discounts_minor = coalesce((p->>'discounts_minor')::bigint, discounts_minor),
        shipping_minor = coalesce((p->>'shipping_minor')::bigint, shipping_minor),
        tax_excluded_minor = coalesce((p->>'tax_excluded_minor')::bigint, tax_excluded_minor),
        -- Eligible amount can only go down after placement (refunds, removed items).
        eligible_amount_minor = case when p ? 'eligible_minor'
                                     then least(v_eligible, original_eligible_minor) else eligible_amount_minor end,
        payment_confirmed = payment_confirmed or v_paid,
        payment_source = case when payment_confirmed then payment_source when v_paid then 'shopify' else payment_source end,
        payment_confirmed_at = case when payment_confirmed then payment_confirmed_at when v_paid then now() else payment_confirmed_at end
      where id = v_order.id
      returning * into v_order;
      -- Shopify voided the payment: remove a Shopify-sourced confirmation.
      if p->>'financial_status' = 'voided' and v_order.payment_source = 'shopify' then
        update public.loyalty_orders set payment_confirmed = false, payment_source = null, payment_confirmed_at = null
         where id = v_order.id returning * into v_order;
      end if;
    end if;
  end if;

  -- Link a Delivery Manager order that arrived before this Shopify order.
  if v_order.dm_order_id is null and v_order.name_key is not null then
    select * into v_dm from public.loyalty_dm_orders
     where name_key = v_order.name_key and loyalty_order_id is null order by seq desc limit 1;
    if found then
      perform public.loyalty_link_dm(v_order.id, v_dm.dm_order_id, 'system');
      select * into v_order from public.loyalty_orders where id = v_order.id;
    end if;
  end if;

  -- LACED Cash codes used on this order: deduct the wallet now that Shopify confirms the use.
  for v_code in select * from jsonb_array_elements(coalesce(p->'discount_codes', '[]'::jsonb)) loop
    select * into v_red from public.loyalty_redemptions where code = upper(v_code->>'code') for update;
    if found and v_red.redeemed_order_id is null and v_red.status in ('active', 'pending', 'expired') then
      -- Codes are not locked to a Shopify login (so guests can use them). Whoever uses the code,
      -- it is the owner's LACED Cash that is spent; a different buyer is recorded for review.
      if v_order.account_id is distinct from v_red.account_id then
        perform public.loyalty_audit('system', 'redemption_used_by_other_customer', v_red.account_id, v_order.id,
          jsonb_build_object('code', v_red.code, 'order_account_id', v_order.account_id));
      end if;
      update public.loyalty_redemptions set status = 'redeemed', redeemed_order_id = v_order.id,
        redeemed_amount_minor = least(v_red.amount_minor, greatest(1, coalesce((v_code->>'amount_minor')::bigint, v_red.amount_minor)))
       where id = v_red.id returning * into v_red;
      insert into public.loyalty_ledger (account_id, entry_type, amount_minor, redemption_id, order_id, description, idempotency_key)
      values (v_red.account_id, 'redemption', -v_red.redeemed_amount_minor, v_red.id, v_order.id,
              'LACED Cash used on order ' || coalesce(v_order.shopify_order_name, ''), 'redemption:' || v_red.id);
      -- Safety net for the 10% cap (Shopify enforces it via the code's minimum subtotal).
      if v_red.redeemed_amount_minor * 10000
         > greatest(0, v_order.gross_merchandise_minor - v_order.discounts_minor + v_red.redeemed_amount_minor) * v_cap then
        update public.loyalty_orders set cap_violation = true where id = v_order.id;
        perform public.loyalty_audit('system', 'redemption_cap_exceeded', v_red.account_id, v_order.id,
          jsonb_build_object('code', v_red.code, 'amount_minor', v_red.redeemed_amount_minor));
      end if;
    end if;
  end loop;

  -- A cancelled order gives back any LACED Cash that was spent on it.
  if v_order.shopify_cancelled_at is not null then
    for v_red in select * from public.loyalty_redemptions
                  where redeemed_order_id = v_order.id and status = 'redeemed' and restored_at is null for update loop
      update public.loyalty_redemptions set restored_at = now() where id = v_red.id;
      insert into public.loyalty_ledger (account_id, entry_type, amount_minor, redemption_id, order_id, description, idempotency_key)
      values (v_red.account_id, 'redemption_restored', v_red.redeemed_amount_minor, v_red.id, v_order.id,
              'LACED Cash returned — order ' || coalesce(v_order.shopify_order_name, '') || ' cancelled',
              'redemption_restore:' || v_red.id);
    end loop;
  end if;

  v_result := public.loyalty_evaluate_order(v_order.id);
  return v_result || jsonb_build_object('stale', v_stale);
end $$;

do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('loyalty_public_program', 'loyalty_admin_recent_credits', 'loyalty_apply_order_snapshot') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function %s to service_role', f.sig);
    end if;
  end loop;
end $$;
