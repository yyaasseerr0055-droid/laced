-- LACED MEMBERS CLUB — core loyalty schema (additive only).
-- Creates new loyalty_* tables and functions. Does not touch any existing table.
-- Rollback: supabase/rollback/007_members_club_core.down.sql
--
-- Money is always stored as integer piastres (minor units, 1 EGP = 100).
-- Rates are stored as basis points (500 = 5.00%).
-- The ledger is the source of truth; loyalty_accounts.ledger_balance_minor is a cache
-- maintained by a trigger and checked by loyalty_reconcile().

-- ---------------------------------------------------------------------------
-- 1) Tables
-- ---------------------------------------------------------------------------

create table public.loyalty_tiers (
  code text primary key check (code ~ '^[a-z][a-z0-9_]{1,30}$'),
  name text not null check (length(name) between 1 and 40),
  rank int not null unique check (rank >= 0),
  threshold_minor bigint not null check (threshold_minor >= 0),
  cashback_bps int not null check (cashback_bps between 0 and 5000),
  free_shipping boolean not null default false,
  is_active boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by text
);

insert into public.loyalty_tiers (code, name, rank, threshold_minor, cashback_bps, free_shipping) values
  ('silver',   'Silver',   0,       0, 500, false),
  ('gold',     'Gold',     1,  500000, 600, false),
  ('platinum', 'Platinum', 2, 1500000, 700, true),
  ('black',    'Black',    3, 3000000, 800, true);

create table public.loyalty_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by text
);

insert into public.loyalty_settings (key, value) values
  ('program_enabled',          'true'),
  ('redemption_min_minor',     '10000'),   -- EGP 100
  ('redemption_cap_bps',       '1000'),    -- max 10% of eligible merchandise
  ('redemption_expiry_hours',  '48'),
  ('cashback_hold_days',       '0'),       -- extra wait after delivered + paid (0 = credit immediately)
  ('exclude_included_tax',     'true'),    -- remove VAT from tax-inclusive prices before cashback
  ('free_shipping_enforced',   'false'),   -- set true only after the Shopify discount function is live
  ('cod_gateway_pattern',      '"(cash|cod)"');

create table public.loyalty_accounts (
  id uuid primary key default gen_random_uuid(),
  shopify_customer_id bigint not null unique check (shopify_customer_id > 0),
  email text,
  phone text,
  first_name text,
  last_name text,
  tier_code text not null default 'silver' references public.loyalty_tiers (code),
  tier_review_required boolean not null default false,
  status text not null default 'active' check (status in ('active', 'suspended')),
  ledger_balance_minor bigint not null default 0,          -- cache of sum(loyalty_ledger.amount_minor)
  lifetime_spend_minor bigint not null default 0 check (lifetime_spend_minor >= 0),
  total_earned_minor bigint not null default 0 check (total_earned_minor >= 0),
  total_reversed_minor bigint not null default 0 check (total_reversed_minor >= 0),
  total_redeemed_minor bigint not null default 0 check (total_redeemed_minor >= 0),
  tier_synced_code text,                                   -- last tier pushed to the Shopify customer metafield
  tier_synced_at timestamptz,
  redacted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index loyalty_accounts_email_idx on public.loyalty_accounts (lower(email));
create index loyalty_accounts_phone_idx on public.loyalty_accounts (phone);
create index loyalty_accounts_name_idx on public.loyalty_accounts (lower(coalesce(first_name, '') || ' ' || coalesce(last_name, '')));
create index loyalty_accounts_tier_idx on public.loyalty_accounts (tier_code);

create table public.loyalty_orders (
  id uuid primary key default gen_random_uuid(),
  shopify_order_id bigint not null unique check (shopify_order_id > 0),
  shopify_order_name text,
  name_key text,                                           -- normalised order name used to match delivery orders
  account_id uuid references public.loyalty_accounts (id) on delete restrict,
  currency text not null default 'EGP',
  payment_method text not null default 'unknown' check (payment_method in ('cod', 'prepaid', 'unknown')),
  placed_at timestamptz,
  shopify_updated_at timestamptz,
  shopify_financial_status text,
  shopify_cancelled_at timestamptz,
  gross_merchandise_minor bigint not null default 0 check (gross_merchandise_minor >= 0),
  discounts_minor bigint not null default 0 check (discounts_minor >= 0),
  shipping_minor bigint not null default 0 check (shipping_minor >= 0),
  tax_excluded_minor bigint not null default 0 check (tax_excluded_minor >= 0),
  original_eligible_minor bigint not null default 0 check (original_eligible_minor >= 0),
  eligible_amount_minor bigint not null default 0 check (eligible_amount_minor >= 0),  -- current, after refunds/edits
  cashback_rate_bps int not null check (cashback_rate_bps between 0 and 5000),         -- locked when the order is placed
  tier_at_order text,
  delivery_status text not null default 'pending'
    check (delivery_status in ('pending', 'delivered', 'failed', 'returned')),
  delivery_source text check (delivery_source in ('delivery_manager', 'admin')),
  delivery_updated_at timestamptz,
  payment_confirmed boolean not null default false,
  payment_source text check (payment_source in ('shopify', 'delivery_manager', 'admin')),
  payment_confirmed_at timestamptz,
  dm_order_id uuid unique,
  dm_order_number bigint,
  eligible_since timestamptz,
  credit_after timestamptz,
  cashback_credited_minor bigint not null default 0 check (cashback_credited_minor >= 0),
  cashback_max_credited_minor bigint not null default 0 check (cashback_max_credited_minor >= 0),
  lifetime_counted_minor bigint not null default 0 check (lifetime_counted_minor >= 0),
  cashback_status text not null default 'pending'
    check (cashback_status in ('pending', 'on_hold', 'credited', 'partially_reversed', 'reversed', 'ineligible')),
  ineligible_reason text,
  ledger_rev int not null default 0,
  cap_violation boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (eligible_amount_minor <= original_eligible_minor or original_eligible_minor = 0)
);
create index loyalty_orders_account_idx on public.loyalty_orders (account_id, placed_at desc);
create index loyalty_orders_name_key_idx on public.loyalty_orders (name_key);
create index loyalty_orders_due_idx on public.loyalty_orders (credit_after) where credit_after is not null;
create index loyalty_orders_status_idx on public.loyalty_orders (cashback_status);

create table public.loyalty_redemptions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.loyalty_accounts (id) on delete restrict,
  amount_minor bigint not null check (amount_minor > 0),
  min_subtotal_minor bigint not null check (min_subtotal_minor >= amount_minor),
  code text not null unique check (code ~ '^[A-Z0-9-]{6,40}$'),
  shopify_discount_id text unique,
  status text not null default 'pending'
    check (status in ('pending', 'active', 'redeemed', 'expired', 'cancelled', 'failed')),
  idempotency_key text not null unique,
  expires_at timestamptz not null,
  redeemed_order_id uuid references public.loyalty_orders (id),
  redeemed_amount_minor bigint check (redeemed_amount_minor > 0),
  restored_at timestamptz,
  shopify_deleted_at timestamptz,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- At most one open (reserved) redemption per member: blocks parallel double-spend attempts.
create unique index loyalty_redemptions_one_open_idx on public.loyalty_redemptions (account_id)
  where status in ('pending', 'active');
create index loyalty_redemptions_expiry_idx on public.loyalty_redemptions (expires_at) where status in ('pending', 'active');

create table public.loyalty_ledger (
  id bigint generated always as identity primary key,
  account_id uuid not null references public.loyalty_accounts (id) on delete restrict,
  entry_type text not null check (entry_type in (
    'cashback_earned', 'cashback_reversed', 'redemption', 'redemption_restored',
    'adjustment_credit', 'adjustment_debit')),
  amount_minor bigint not null check (amount_minor <> 0),
  order_id uuid references public.loyalty_orders (id) on delete restrict,
  redemption_id uuid references public.loyalty_redemptions (id) on delete restrict,
  description text not null,
  idempotency_key text not null unique,
  actor text not null default 'system',
  created_at timestamptz not null default now(),
  check (
    (entry_type in ('cashback_earned', 'redemption_restored', 'adjustment_credit') and amount_minor > 0) or
    (entry_type in ('cashback_reversed', 'redemption', 'adjustment_debit') and amount_minor < 0)
  ),
  check (entry_type not in ('cashback_earned', 'cashback_reversed') or order_id is not null),
  check (entry_type not in ('redemption', 'redemption_restored') or redemption_id is not null)
);
create index loyalty_ledger_account_idx on public.loyalty_ledger (account_id, id desc);
create index loyalty_ledger_order_idx on public.loyalty_ledger (order_id);
create index loyalty_ledger_month_idx on public.loyalty_ledger (created_at);

-- Mirror of the latest state of each Delivery Manager order (one row per delivery order).
create table public.loyalty_dm_orders (
  dm_order_id uuid primary key,
  dm_order_number bigint,
  name_key text,
  status text not null,
  payment_confirmed boolean not null default false,
  seq bigint not null,
  loyalty_order_id uuid references public.loyalty_orders (id),
  updated_at timestamptz not null default now()
);
create index loyalty_dm_orders_name_idx on public.loyalty_dm_orders (name_key);

create table public.loyalty_events (
  id bigint generated always as identity primary key,
  source text not null check (source in ('shopify', 'delivery_manager', 'admin', 'system')),
  external_event_id text not null,
  event_type text not null,
  payload jsonb,
  status text not null default 'received' check (status in ('received', 'processed', 'failed', 'ignored')),
  attempts int not null default 0,
  error_message text,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (source, external_event_id)
);
create index loyalty_events_status_idx on public.loyalty_events (status, received_at);

create table public.loyalty_tier_history (
  id bigint generated always as identity primary key,
  account_id uuid not null references public.loyalty_accounts (id) on delete restrict,
  from_tier text,
  to_tier text not null,
  source text not null check (source in ('automatic', 'admin')),
  reason text,
  order_id uuid references public.loyalty_orders (id),
  actor text not null default 'system',
  created_at timestamptz not null default now()
);
create index loyalty_tier_history_account_idx on public.loyalty_tier_history (account_id, id desc);

create table public.loyalty_audit_logs (
  id bigint generated always as identity primary key,
  actor_user_id uuid,
  actor_email text,
  action text not null,
  target_account_id uuid references public.loyalty_accounts (id),
  target_order_id uuid references public.loyalty_orders (id),
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index loyalty_audit_logs_account_idx on public.loyalty_audit_logs (target_account_id, id desc);
create index loyalty_audit_logs_time_idx on public.loyalty_audit_logs (created_at desc);

create table public.loyalty_admins (
  email text primary key check (email = lower(email)),
  role text not null check (role in ('owner', 'manager', 'viewer')),
  created_at timestamptz not null default now(),
  created_by text
);

-- ---------------------------------------------------------------------------
-- 2) Immutability + cache triggers
-- ---------------------------------------------------------------------------

create function public.loyalty_block_changes() returns trigger
language plpgsql set search_path = public as $$
begin
  raise exception '% is append-only', tg_table_name;
end $$;

create trigger loyalty_ledger_immutable before update or delete on public.loyalty_ledger
  for each row execute function public.loyalty_block_changes();
create trigger loyalty_audit_logs_immutable before update or delete on public.loyalty_audit_logs
  for each row execute function public.loyalty_block_changes();
create trigger loyalty_tier_history_immutable before update or delete on public.loyalty_tier_history
  for each row execute function public.loyalty_block_changes();

-- Keep the cached balance and totals in step with every ledger insert (same transaction).
create function public.loyalty_ledger_apply() returns trigger
language plpgsql set search_path = public as $$
begin
  update public.loyalty_accounts a set
    ledger_balance_minor = a.ledger_balance_minor + new.amount_minor,
    total_earned_minor   = a.total_earned_minor   + case when new.entry_type = 'cashback_earned'   then new.amount_minor else 0 end,
    total_reversed_minor = a.total_reversed_minor + case when new.entry_type = 'cashback_reversed' then -new.amount_minor else 0 end,
    total_redeemed_minor = greatest(0, a.total_redeemed_minor
                             + case when new.entry_type = 'redemption' then -new.amount_minor
                                    when new.entry_type = 'redemption_restored' then -new.amount_minor
                                    else 0 end),
    updated_at = now()
  where a.id = new.account_id;
  return new;
end $$;

create trigger loyalty_ledger_after_insert after insert on public.loyalty_ledger
  for each row execute function public.loyalty_ledger_apply();

create function public.loyalty_touch() returns trigger
language plpgsql set search_path = public as $$
begin new.updated_at = now(); return new; end $$;

create trigger loyalty_accounts_touch before update on public.loyalty_accounts
  for each row execute function public.loyalty_touch();
create trigger loyalty_orders_touch before update on public.loyalty_orders
  for each row execute function public.loyalty_touch();
create trigger loyalty_redemptions_touch before update on public.loyalty_redemptions
  for each row execute function public.loyalty_touch();

-- ---------------------------------------------------------------------------
-- 3) Helpers
-- ---------------------------------------------------------------------------

create function public.loyalty_setting(p_key text) returns jsonb
language sql stable set search_path = public as $$
  select value from public.loyalty_settings where key = p_key
$$;

create function public.loyalty_engine_settings() returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from public.loyalty_settings
$$;

create function public.loyalty_name_key(p_name text) returns text
language sql immutable set search_path = '' as $$
  select nullif(upper(regexp_replace(coalesce(p_name, ''), '[\s#]', '', 'g')), '')
$$;

create function public.loyalty_audit(
  p_actor_email text, p_action text, p_account uuid, p_order uuid, p_details jsonb, p_actor_id uuid default null
) returns void
language sql set search_path = public as $$
  insert into public.loyalty_audit_logs (actor_user_id, actor_email, action, target_account_id, target_order_id, details)
  values (p_actor_id, p_actor_email, p_action, p_account, p_order, coalesce(p_details, '{}'::jsonb))
$$;

-- Create the member account if it doesn't exist yet; refresh contact details. Returns account id.
create function public.loyalty_ensure_account(
  p_customer_id bigint, p_email text default null, p_phone text default null,
  p_first_name text default null, p_last_name text default null
) returns uuid
language plpgsql set search_path = public as $$
declare v_id uuid; v_start text;
begin
  select code into v_start from public.loyalty_tiers where is_active order by rank limit 1;
  insert into public.loyalty_accounts (shopify_customer_id, email, phone, first_name, last_name, tier_code)
  values (p_customer_id, lower(nullif(trim(p_email), '')), nullif(trim(p_phone), ''),
          nullif(trim(p_first_name), ''), nullif(trim(p_last_name), ''), coalesce(v_start, 'silver'))
  on conflict (shopify_customer_id) do update set
    email      = coalesce(lower(nullif(trim(excluded.email), '')), public.loyalty_accounts.email),
    phone      = coalesce(excluded.phone, public.loyalty_accounts.phone),
    first_name = coalesce(excluded.first_name, public.loyalty_accounts.first_name),
    last_name  = coalesce(excluded.last_name, public.loyalty_accounts.last_name)
  where public.loyalty_accounts.redacted_at is null
  returning id into v_id;
  if v_id is null then
    select id into v_id from public.loyalty_accounts where shopify_customer_id = p_customer_id;
  end if;
  return v_id;
end $$;

-- Raise the member to the highest tier their lifetime spending qualifies for. Never lowers.
create function public.loyalty_apply_upgrade(p_account uuid, p_order uuid) returns void
language plpgsql set search_path = public as $$
declare a public.loyalty_accounts; v_cur int; v_best public.loyalty_tiers;
begin
  select * into a from public.loyalty_accounts where id = p_account;
  select rank into v_cur from public.loyalty_tiers where code = a.tier_code;
  select * into v_best from public.loyalty_tiers
   where is_active and threshold_minor <= a.lifetime_spend_minor
   order by rank desc limit 1;
  if v_best.code is not null and v_best.rank > coalesce(v_cur, -1) then
    update public.loyalty_accounts set tier_code = v_best.code where id = p_account;
    insert into public.loyalty_tier_history (account_id, from_tier, to_tier, source, reason, order_id)
    values (p_account, a.tier_code, v_best.code, 'automatic', 'lifetime spending reached threshold', p_order);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 4) The engine: bring one order's cashback and lifetime spending to its correct value.
--    Fully idempotent: it compares the target with what is already in the ledger and only
--    posts the difference. Re-running it (duplicate webhooks, retries) posts nothing.
-- ---------------------------------------------------------------------------

create function public.loyalty_evaluate_order(p_order uuid, p_actor text default 'system') returns jsonb
language plpgsql set search_path = public as $$
declare
  o public.loyalty_orders;
  a public.loyalty_accounts;
  v_enabled boolean := coalesce((public.loyalty_setting('program_enabled'))::boolean, true);
  v_hold int := coalesce((public.loyalty_setting('cashback_hold_days'))::int, 0);
  v_terminal boolean;
  v_eligible boolean;
  v_reason text;
  v_full bigint;
  v_target bigint;
  v_life_target bigint;
  v_delta bigint;
  v_life_delta bigint;
  v_status text;
  v_threshold bigint;
begin
  select * into o from public.loyalty_orders where id = p_order for update;
  if not found then raise exception 'loyalty order not found'; end if;
  if o.account_id is not null then
    select * into a from public.loyalty_accounts where id = o.account_id for update;
  end if;

  v_terminal := o.shopify_cancelled_at is not null or o.delivery_status in ('failed', 'returned');
  v_reason := case
    when o.account_id is null then 'guest_checkout'
    when a.status <> 'active' then 'account_suspended'
    when not v_enabled then 'program_disabled'
    when o.shopify_cancelled_at is not null then 'cancelled'
    when o.delivery_status = 'failed' then 'delivery_failed'
    when o.delivery_status = 'returned' then 'returned'
    when o.delivery_status <> 'delivered' then 'awaiting_delivery'
    when not o.payment_confirmed then 'awaiting_payment'
    when o.eligible_amount_minor <= 0 then 'fully_refunded'
    else null end;
  v_eligible := v_reason is null;

  if v_eligible then
    if o.eligible_since is null then
      o.eligible_since := now();
      o.credit_after := now() + make_interval(days => v_hold);
    end if;
  else
    o.eligible_since := null;
    o.credit_after := null;
  end if;

  -- Cashback = eligible net merchandise × locked tier rate, rounded down to the piastre.
  v_full := case when v_eligible then (o.eligible_amount_minor * o.cashback_rate_bps) / 10000 else 0 end;
  v_target := case
    when not v_eligible then 0
    when o.credit_after <= now() then v_full
    else least(o.cashback_credited_minor, v_full) end;
  v_life_target := case when v_eligible then o.eligible_amount_minor else 0 end;

  v_delta := v_target - o.cashback_credited_minor;
  if v_delta <> 0 and o.account_id is not null then
    o.ledger_rev := o.ledger_rev + 1;
    insert into public.loyalty_ledger (account_id, entry_type, amount_minor, order_id, description, idempotency_key, actor)
    values (o.account_id,
            case when v_delta > 0 then 'cashback_earned' else 'cashback_reversed' end,
            v_delta, o.id,
            case when v_delta > 0 then 'Cashback for order ' || coalesce(o.shopify_order_name, o.shopify_order_id::text)
                 else 'Cashback reversal for order ' || coalesce(o.shopify_order_name, o.shopify_order_id::text)
                      || ' (' || coalesce(v_reason, 'refund') || ')' end,
            'order:' || o.id || ':r' || o.ledger_rev, p_actor);
    o.cashback_credited_minor := v_target;
    o.cashback_max_credited_minor := greatest(o.cashback_max_credited_minor, v_target);
  end if;

  v_life_delta := v_life_target - o.lifetime_counted_minor;
  if v_life_delta <> 0 and o.account_id is not null then
    update public.loyalty_accounts
       set lifetime_spend_minor = greatest(0, lifetime_spend_minor + v_life_delta)
     where id = o.account_id
     returning * into a;
    o.lifetime_counted_minor := v_life_target;
    if v_life_delta > 0 then
      perform public.loyalty_apply_upgrade(o.account_id, o.id);
    else
      -- Documented policy: refunds never silently downgrade. Flag for human review instead.
      select threshold_minor into v_threshold from public.loyalty_tiers where code = a.tier_code;
      if a.lifetime_spend_minor < coalesce(v_threshold, 0) and not a.tier_review_required then
        update public.loyalty_accounts set tier_review_required = true where id = o.account_id;
        perform public.loyalty_audit('system', 'tier_review_flagged', o.account_id, o.id,
          jsonb_build_object('tier', a.tier_code, 'lifetime_spend_minor', a.lifetime_spend_minor,
                             'tier_threshold_minor', v_threshold, 'reason', coalesce(v_reason, 'refund')));
      end if;
    end if;
  end if;

  v_status := case
    when o.cashback_credited_minor = 0 and o.cashback_max_credited_minor > 0 then 'reversed'
    when o.cashback_credited_minor > 0 and o.cashback_credited_minor < o.cashback_max_credited_minor then 'partially_reversed'
    when o.cashback_credited_minor > 0 then 'credited'
    when v_eligible then 'on_hold'
    when v_terminal or v_reason in ('guest_checkout', 'account_suspended', 'fully_refunded') then 'ineligible'
    else 'pending' end;

  update public.loyalty_orders set
    eligible_since = o.eligible_since, credit_after = o.credit_after,
    cashback_credited_minor = o.cashback_credited_minor,
    cashback_max_credited_minor = o.cashback_max_credited_minor,
    lifetime_counted_minor = o.lifetime_counted_minor,
    ledger_rev = o.ledger_rev,
    cashback_status = v_status, ineligible_reason = v_reason
  where id = o.id;

  return jsonb_build_object('order_id', o.id, 'eligible', v_eligible, 'reason', v_reason,
    'cashback_target_minor', v_target, 'cashback_full_minor', v_full,
    'delta_minor', v_delta, 'status', v_status);
end $$;

-- ---------------------------------------------------------------------------
-- 5) Shopify order snapshots (orders/create, updated, paid, cancelled, refunds)
-- ---------------------------------------------------------------------------
-- p: { shopify_order_id, name, created_at, updated_at, cancelled_at, financial_status,
--      payment_method, currency, customer: {id,email,phone,first_name,last_name} | null,
--      gross_minor, discounts_minor, shipping_minor, tax_excluded_minor, eligible_minor,
--      discount_codes: [{code, amount_minor}] }
create function public.loyalty_apply_order_snapshot(p jsonb) returns jsonb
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
      if v_order.account_id is distinct from v_red.account_id then
        perform public.loyalty_audit('system', 'redemption_customer_mismatch', v_red.account_id, v_order.id,
          jsonb_build_object('code', v_red.code));
        continue;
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

-- ---------------------------------------------------------------------------
-- 6) Delivery Manager state (delivered / failed / returned / cash collected)
-- ---------------------------------------------------------------------------

create function public.loyalty_dm_delivery_status(p_status text) returns text
language sql immutable set search_path = '' as $$
  select case p_status when 'delivered' then 'delivered' when 'failed' then 'failed'
                       when 'returned' then 'returned' else 'pending' end
$$;

-- Attach a delivery order to a Shopify order and copy its current state.
create function public.loyalty_link_dm(p_order uuid, p_dm_order uuid, p_actor text) returns jsonb
language plpgsql set search_path = public as $$
declare d public.loyalty_dm_orders; o public.loyalty_orders;
begin
  select * into d from public.loyalty_dm_orders where dm_order_id = p_dm_order for update;
  if not found then raise exception 'delivery order not known yet'; end if;
  select * into o from public.loyalty_orders where id = p_order for update;
  if not found then raise exception 'loyalty order not found'; end if;
  if d.loyalty_order_id is not null and d.loyalty_order_id <> p_order then
    raise exception 'delivery order already linked to another order';
  end if;
  if o.dm_order_id is not null and o.dm_order_id <> p_dm_order then
    raise exception 'order already linked to another delivery order';
  end if;
  update public.loyalty_dm_orders set loyalty_order_id = p_order where dm_order_id = p_dm_order;
  update public.loyalty_orders set
    dm_order_id = d.dm_order_id, dm_order_number = d.dm_order_number,
    delivery_status = public.loyalty_dm_delivery_status(d.status),
    delivery_source = 'delivery_manager', delivery_updated_at = now(),
    payment_confirmed = case when d.payment_confirmed then true
                             when payment_source = 'delivery_manager' then false else payment_confirmed end,
    payment_source = case when d.payment_confirmed and not payment_confirmed then 'delivery_manager'
                          when not d.payment_confirmed and payment_source = 'delivery_manager' then null else payment_source end,
    payment_confirmed_at = case when d.payment_confirmed and not payment_confirmed then now()
                                when not d.payment_confirmed and payment_source = 'delivery_manager' then null else payment_confirmed_at end
  where id = p_order;
  if p_actor <> 'system' then
    perform public.loyalty_audit(p_actor, 'delivery_order_linked', o.account_id, p_order,
      jsonb_build_object('dm_order_id', p_dm_order, 'dm_order_number', d.dm_order_number));
  end if;
  return jsonb_build_object('linked', true);
end $$;

-- p: { dm_order_id, order_number, shopify_order_name, status, payment_confirmed }
-- p_seq is the outbox sequence number: older events never overwrite newer state.
create function public.loyalty_apply_dm_state(p_seq bigint, p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare d public.loyalty_dm_orders; v_key text := public.loyalty_name_key(p->>'shopify_order_name'); v_match uuid;
begin
  if (p->>'dm_order_id') is null or (p->>'status') is null then raise exception 'invalid delivery payload'; end if;

  select * into d from public.loyalty_dm_orders where dm_order_id = (p->>'dm_order_id')::uuid for update;
  if found and d.seq >= p_seq then
    return jsonb_build_object('applied', false, 'reason', 'stale');
  end if;

  insert into public.loyalty_dm_orders (dm_order_id, dm_order_number, name_key, status, payment_confirmed, seq, updated_at)
  values ((p->>'dm_order_id')::uuid, (p->>'order_number')::bigint, v_key, p->>'status',
          coalesce((p->>'payment_confirmed')::boolean, false), p_seq, now())
  on conflict (dm_order_id) do update set
    dm_order_number = excluded.dm_order_number, name_key = excluded.name_key, status = excluded.status,
    payment_confirmed = excluded.payment_confirmed, seq = excluded.seq, updated_at = now()
  returning * into d;

  -- The Shopify order number on the delivery order was changed: unlink the old match.
  if d.loyalty_order_id is not null then
    if not exists (select 1 from public.loyalty_orders where id = d.loyalty_order_id and name_key is not distinct from v_key) then
      update public.loyalty_orders set dm_order_id = null, dm_order_number = null, delivery_status = 'pending',
             delivery_source = null, delivery_updated_at = now(),
             payment_confirmed = case when payment_source = 'delivery_manager' then false else payment_confirmed end,
             payment_source = case when payment_source = 'delivery_manager' then null else payment_source end,
             payment_confirmed_at = case when payment_source = 'delivery_manager' then null else payment_confirmed_at end
       where id = d.loyalty_order_id;
      perform public.loyalty_evaluate_order(d.loyalty_order_id);
      update public.loyalty_dm_orders set loyalty_order_id = null where dm_order_id = d.dm_order_id;
      d.loyalty_order_id := null;
    end if;
  end if;

  if d.loyalty_order_id is null and v_key is not null then
    select id into v_match from public.loyalty_orders where name_key = v_key and dm_order_id is null limit 1;
    if v_match is null then
      return jsonb_build_object('applied', true, 'matched', false);
    end if;
    perform public.loyalty_link_dm(v_match, d.dm_order_id, 'system');
    return jsonb_build_object('applied', true, 'matched', true) || public.loyalty_evaluate_order(v_match);
  elsif d.loyalty_order_id is null then
    return jsonb_build_object('applied', true, 'matched', false);
  end if;

  -- Re-copy the latest state onto the linked order (link_dm does the copying).
  update public.loyalty_dm_orders set loyalty_order_id = null where dm_order_id = d.dm_order_id;
  update public.loyalty_orders set dm_order_id = null where id = d.loyalty_order_id;
  perform public.loyalty_link_dm(d.loyalty_order_id, d.dm_order_id, 'system');
  return jsonb_build_object('applied', true, 'matched', true) || public.loyalty_evaluate_order(d.loyalty_order_id);
end $$;

-- Credit orders whose holding period has passed (run by the scheduled job).
create function public.loyalty_credit_due() returns jsonb
language plpgsql set search_path = public as $$
declare r record; n int := 0;
begin
  for r in select id from public.loyalty_orders
            where credit_after is not null and credit_after <= now() and cashback_status = 'on_hold'
            order by credit_after limit 500 loop
    perform public.loyalty_evaluate_order(r.id);
    n := n + 1;
  end loop;
  return jsonb_build_object('evaluated', n);
end $$;

-- ---------------------------------------------------------------------------
-- 7) Wallet + redemption
-- ---------------------------------------------------------------------------

create function public.loyalty_wallet(p_customer_id bigint) returns jsonb
language plpgsql stable set search_path = public as $$
declare
  a public.loyalty_accounts; t public.loyalty_tiers; nxt public.loyalty_tiers;
  v_reserved bigint; v_pending bigint; v_enforced boolean := coalesce((public.loyalty_setting('free_shipping_enforced'))::boolean, false);
begin
  select * into a from public.loyalty_accounts where shopify_customer_id = p_customer_id;
  if not found then
    select * into t from public.loyalty_tiers where is_active order by rank limit 1;
    select * into nxt from public.loyalty_tiers where is_active and rank > t.rank order by rank limit 1;
    return jsonb_build_object('member', false,
      'tier', jsonb_build_object('code', t.code, 'name', t.name, 'cashback_bps', t.cashback_bps,
                                 'free_shipping', t.free_shipping and v_enforced),
      'next_tier', case when nxt.code is null then null else jsonb_build_object('code', nxt.code, 'name', nxt.name,
                        'threshold_minor', nxt.threshold_minor, 'remaining_minor', nxt.threshold_minor) end,
      'available_minor', 0, 'pending_minor', 0, 'reserved_minor', 0, 'lifetime_spend_minor', 0,
      'total_earned_minor', 0, 'total_redeemed_minor', 0, 'transactions', '[]'::jsonb, 'redemptions', '[]'::jsonb,
      'open_redemption', null,
      'rules', jsonb_build_object('min_minor', public.loyalty_setting('redemption_min_minor'),
                                  'cap_bps', public.loyalty_setting('redemption_cap_bps')));
  end if;
  select * into t from public.loyalty_tiers where code = a.tier_code;
  select * into nxt from public.loyalty_tiers where is_active and rank > t.rank order by rank limit 1;
  select coalesce(sum(amount_minor), 0) into v_reserved from public.loyalty_redemptions
   where account_id = a.id and status in ('pending', 'active');
  select coalesce(sum(greatest(0, (eligible_amount_minor * cashback_rate_bps) / 10000 - cashback_credited_minor)), 0)
    into v_pending from public.loyalty_orders
   where account_id = a.id and cashback_status in ('pending', 'on_hold');

  return jsonb_build_object(
    'member', true,
    'status', a.status,
    'first_name', a.first_name, 'last_name', a.last_name,
    'tier', jsonb_build_object('code', t.code, 'name', t.name, 'cashback_bps', t.cashback_bps,
              'free_shipping', t.free_shipping and v_enforced,
              'free_shipping_planned', t.free_shipping and not v_enforced),
    'next_tier', case when nxt.code is null then null else jsonb_build_object(
              'code', nxt.code, 'name', nxt.name, 'threshold_minor', nxt.threshold_minor,
              'cashback_bps', nxt.cashback_bps,
              'remaining_minor', greatest(0, nxt.threshold_minor - a.lifetime_spend_minor),
              'current_threshold_minor', t.threshold_minor) end,
    'available_minor', greatest(0, a.ledger_balance_minor - v_reserved),
    'ledger_balance_minor', a.ledger_balance_minor,
    'reserved_minor', v_reserved,
    'pending_minor', v_pending,
    'lifetime_spend_minor', a.lifetime_spend_minor,
    'total_earned_minor', a.total_earned_minor - a.total_reversed_minor,
    'total_redeemed_minor', a.total_redeemed_minor,
    'transactions', coalesce((select jsonb_agg(x order by x.id desc) from (
        select l.id, l.entry_type, l.amount_minor, l.description, l.created_at, o.shopify_order_name as order_name
          from public.loyalty_ledger l left join public.loyalty_orders o on o.id = l.order_id
         where l.account_id = a.id order by l.id desc limit 50) x), '[]'::jsonb),
    'pending_orders', coalesce((select jsonb_agg(x order by x.placed_at desc) from (
        select shopify_order_name as order_name, placed_at, cashback_status,
               greatest(0, (eligible_amount_minor * cashback_rate_bps) / 10000 - cashback_credited_minor) as pending_minor
          from public.loyalty_orders where account_id = a.id and cashback_status in ('pending', 'on_hold')
         order by placed_at desc limit 20) x), '[]'::jsonb),
    'redemptions', coalesce((select jsonb_agg(x order by x.created_at desc) from (
        select r.code, r.amount_minor, r.redeemed_amount_minor, r.status, r.expires_at, r.created_at,
               r.min_subtotal_minor, o.shopify_order_name as order_name
          from public.loyalty_redemptions r left join public.loyalty_orders o on o.id = r.redeemed_order_id
         where r.account_id = a.id and r.status not in ('failed') order by r.created_at desc limit 20) x), '[]'::jsonb),
    'open_redemption', (select jsonb_build_object('code', code, 'amount_minor', amount_minor, 'expires_at', expires_at,
                                'min_subtotal_minor', min_subtotal_minor, 'status', status)
                          from public.loyalty_redemptions where account_id = a.id and status = 'active' limit 1),
    'rules', jsonb_build_object('min_minor', public.loyalty_setting('redemption_min_minor'),
                                'cap_bps', public.loyalty_setting('redemption_cap_bps'))
  );
end $$;

-- Reserve LACED Cash for a one-time discount code. Serialised per member with a row lock.
create function public.loyalty_create_redemption(
  p_customer_id bigint, p_amount_minor bigint, p_code text, p_idempotency_key text
) returns jsonb
language plpgsql set search_path = public as $$
declare
  a public.loyalty_accounts; r public.loyalty_redemptions; v_reserved bigint; v_available bigint;
  v_min bigint := coalesce((public.loyalty_setting('redemption_min_minor'))::bigint, 10000);
  v_cap bigint := coalesce((public.loyalty_setting('redemption_cap_bps'))::bigint, 1000);
  v_hours int := coalesce((public.loyalty_setting('redemption_expiry_hours'))::int, 48);
begin
  select * into r from public.loyalty_redemptions where idempotency_key = p_idempotency_key;
  if found then return jsonb_build_object('ok', true, 'replayed', true, 'redemption', to_jsonb(r)); end if;

  select * into a from public.loyalty_accounts where shopify_customer_id = p_customer_id for update;
  if not found then return jsonb_build_object('ok', false, 'error', 'no_account'); end if;
  if a.status <> 'active' then return jsonb_build_object('ok', false, 'error', 'account_suspended'); end if;
  if not coalesce((public.loyalty_setting('program_enabled'))::boolean, true) then
    return jsonb_build_object('ok', false, 'error', 'program_disabled');
  end if;
  if p_amount_minor is null or p_amount_minor <= 0 or p_amount_minor % 100 <> 0 then
    return jsonb_build_object('ok', false, 'error', 'whole_pounds_only');
  end if;
  if p_amount_minor < v_min then
    return jsonb_build_object('ok', false, 'error', 'below_minimum', 'min_minor', v_min);
  end if;
  if exists (select 1 from public.loyalty_redemptions where account_id = a.id and status in ('pending', 'active')) then
    return jsonb_build_object('ok', false, 'error', 'open_redemption_exists');
  end if;
  select coalesce(sum(amount_minor), 0) into v_reserved from public.loyalty_redemptions
   where account_id = a.id and status in ('pending', 'active');
  v_available := a.ledger_balance_minor - v_reserved;
  if p_amount_minor > v_available then
    return jsonb_build_object('ok', false, 'error', 'insufficient_balance', 'available_minor', greatest(0, v_available));
  end if;

  insert into public.loyalty_redemptions (account_id, amount_minor, min_subtotal_minor, code, idempotency_key, expires_at)
  values (a.id, p_amount_minor,
          -- the code only works on orders where this amount is at most cap% of the merchandise
          ((p_amount_minor * 10000) + v_cap - 1) / v_cap,
          upper(p_code), p_idempotency_key, now() + make_interval(hours => v_hours))
  returning * into r;
  return jsonb_build_object('ok', true, 'replayed', false, 'redemption', to_jsonb(r),
    'shopify_customer_id', a.shopify_customer_id);
end $$;

create function public.loyalty_activate_redemption(p_id uuid, p_discount_id text) returns jsonb
language plpgsql set search_path = public as $$
declare r public.loyalty_redemptions;
begin
  update public.loyalty_redemptions set status = 'active', shopify_discount_id = p_discount_id
   where id = p_id and status = 'pending' returning * into r;
  if not found then raise exception 'redemption not pending'; end if;
  return to_jsonb(r);
end $$;

create function public.loyalty_fail_redemption(p_id uuid, p_error text) returns void
language sql set search_path = public as $$
  update public.loyalty_redemptions set status = 'failed', error_message = left(p_error, 500)
   where id = p_id and status = 'pending'
$$;

-- Release reservations whose code expired (or that never got a Shopify code).
-- Returns the Shopify discounts that should now be deleted.
create function public.loyalty_expire_redemptions() returns jsonb
language plpgsql set search_path = public as $$
declare v jsonb;
begin
  update public.loyalty_redemptions set status = 'expired'
   where (status = 'active' and expires_at <= now())
      or (status = 'pending' and created_at <= now() - interval '15 minutes');
  -- Includes codes whose Shopify id is unknown (creation interrupted): the Worker looks them up by code.
  select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'code', x.code, 'shopify_discount_id', x.shopify_discount_id)), '[]'::jsonb)
    into v from (select id, code, shopify_discount_id from public.loyalty_redemptions
                  where status in ('expired', 'cancelled') and shopify_deleted_at is null
                  order by updated_at limit 100) x;
  return v;
end $$;

create function public.loyalty_mark_discount_deleted(p_id uuid) returns void
language sql set search_path = public as $$
  update public.loyalty_redemptions set shopify_deleted_at = now() where id = p_id
$$;

create function public.loyalty_cancel_redemption(p_customer_id bigint, p_code text) returns jsonb
language plpgsql set search_path = public as $$
declare r public.loyalty_redemptions;
begin
  update public.loyalty_redemptions r2 set status = 'cancelled'
    from public.loyalty_accounts a
   where a.id = r2.account_id and a.shopify_customer_id = p_customer_id
     and r2.code = upper(p_code) and r2.status in ('pending', 'active')
  returning r2.* into r;
  if not found then return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  return jsonb_build_object('ok', true, 'shopify_discount_id', r.shopify_discount_id, 'id', r.id);
end $$;

-- ---------------------------------------------------------------------------
-- 8) Events (webhook replay protection)
-- ---------------------------------------------------------------------------

create function public.loyalty_begin_event(p_source text, p_external_id text, p_type text, p_payload jsonb)
returns jsonb
language plpgsql set search_path = public as $$
declare e public.loyalty_events;
begin
  insert into public.loyalty_events (source, external_event_id, event_type, payload)
  values (p_source, p_external_id, p_type, p_payload)
  on conflict (source, external_event_id) do nothing
  returning * into e;
  if not found then
    select * into e from public.loyalty_events where source = p_source and external_event_id = p_external_id for update;
    if e.status in ('processed', 'ignored') then
      return jsonb_build_object('id', e.id, 'duplicate', true);
    end if;
  end if;
  update public.loyalty_events set attempts = attempts + 1 where id = e.id;
  return jsonb_build_object('id', e.id, 'duplicate', false);
end $$;

create function public.loyalty_finish_event(p_id bigint, p_status text, p_error text default null) returns void
language sql set search_path = public as $$
  update public.loyalty_events set status = p_status, error_message = left(p_error, 1000),
         processed_at = case when p_status in ('processed', 'ignored') then now() else processed_at end
   where id = p_id
$$;

-- ---------------------------------------------------------------------------
-- 9) Shopify tier metafield sync bookkeeping
-- ---------------------------------------------------------------------------

create function public.loyalty_tier_sync_pending(p_limit int default 50) returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('account_id', a.id, 'shopify_customer_id', a.shopify_customer_id,
           'tier', a.tier_code, 'free_shipping', t.free_shipping)), '[]'::jsonb)
    from (select * from public.loyalty_accounts
           where tier_synced_code is distinct from tier_code and redacted_at is null
           order by updated_at limit p_limit) a
    join public.loyalty_tiers t on t.code = a.tier_code
$$;

create function public.loyalty_mark_tier_synced(p_account uuid, p_tier text) returns void
language sql set search_path = public as $$
  update public.loyalty_accounts set tier_synced_code = p_tier, tier_synced_at = now() where id = p_account
$$;

-- When a tier's free-shipping flag changes, every member of that tier must be re-synced.
create function public.loyalty_tiers_changed() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.free_shipping is distinct from old.free_shipping then
    update public.loyalty_accounts set tier_synced_code = null where tier_code = new.code;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger loyalty_tiers_changed before update on public.loyalty_tiers
  for each row execute function public.loyalty_tiers_changed();

-- ---------------------------------------------------------------------------
-- 10) Admin functions (the Worker checks the admin's role before calling these)
-- ---------------------------------------------------------------------------

create function public.loyalty_admin_role(p_email text) returns text
language sql stable set search_path = public as $$
  select role from public.loyalty_admins where email = lower(trim(p_email))
$$;

create function public.loyalty_admin_overview() returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'members', (select count(*) from public.loyalty_accounts),
    'by_tier', coalesce((select jsonb_object_agg(t.code, coalesce(c.n, 0)) from public.loyalty_tiers t
                 left join (select tier_code, count(*) n from public.loyalty_accounts group by 1) c on c.tier_code = t.code), '{}'),
    'issued_minor', (select coalesce(sum(amount_minor), 0) from public.loyalty_ledger where entry_type = 'cashback_earned'),
    'reversed_minor', (select coalesce(-sum(amount_minor), 0) from public.loyalty_ledger where entry_type = 'cashback_reversed'),
    'redeemed_minor', (select coalesce(-sum(amount_minor), 0) from public.loyalty_ledger where entry_type in ('redemption', 'redemption_restored')),
    'outstanding_minor', (select coalesce(sum(ledger_balance_minor), 0) from public.loyalty_accounts),
    'reserved_minor', (select coalesce(sum(amount_minor), 0) from public.loyalty_redemptions where status in ('pending', 'active')),
    'pending_minor', (select coalesce(sum(greatest(0, (eligible_amount_minor * cashback_rate_bps) / 10000 - cashback_credited_minor)), 0)
                        from public.loyalty_orders where cashback_status in ('pending', 'on_hold') and account_id is not null),
    'tier_reviews', (select count(*) from public.loyalty_accounts where tier_review_required),
    'unmatched_deliveries', (select count(*) from public.loyalty_dm_orders where loyalty_order_id is null and status = 'delivered'),
    'failed_events', (select count(*) from public.loyalty_events where status = 'failed'),
    'monthly', coalesce((select jsonb_agg(m order by m.month desc) from (
        select to_char(date_trunc('month', created_at at time zone 'Africa/Cairo'), 'YYYY-MM') as month,
               sum(amount_minor) filter (where entry_type = 'cashback_earned') as earned_minor,
               -sum(amount_minor) filter (where entry_type = 'cashback_reversed') as reversed_minor,
               -sum(amount_minor) filter (where entry_type in ('redemption', 'redemption_restored')) as redeemed_minor,
               sum(amount_minor) filter (where entry_type in ('adjustment_credit', 'adjustment_debit')) as adjustments_minor
          from public.loyalty_ledger
         where created_at >= date_trunc('month', now()) - interval '11 months'
         group by 1) m), '[]')
  )
$$;

create function public.loyalty_admin_search(p_query text) returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(x), '[]'::jsonb) from (
    select a.id, a.shopify_customer_id, a.first_name, a.last_name, a.email, a.phone, a.tier_code,
           a.ledger_balance_minor, a.lifetime_spend_minor, a.tier_review_required, a.status
      from public.loyalty_accounts a
     where length(trim(p_query)) >= 2 and (
           lower(coalesce(a.email, '')) like '%' || lower(trim(p_query)) || '%'
        or regexp_replace(coalesce(a.phone, ''), '\D', '', 'g') like '%' || nullif(regexp_replace(p_query, '\D', '', 'g'), '') || '%'
        or lower(coalesce(a.first_name, '') || ' ' || coalesce(a.last_name, '')) like '%' || lower(trim(p_query)) || '%'
        or a.shopify_customer_id::text = trim(p_query))
     order by a.updated_at desc limit 50) x
$$;

create function public.loyalty_admin_customer(p_account uuid) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'account', to_jsonb(a),
    'wallet', public.loyalty_wallet(a.shopify_customer_id),
    'ledger', coalesce((select jsonb_agg(l order by l.id desc) from (select * from public.loyalty_ledger where account_id = a.id order by id desc limit 200) l), '[]'),
    'orders', coalesce((select jsonb_agg(o order by o.placed_at desc) from (select * from public.loyalty_orders where account_id = a.id order by placed_at desc limit 100) o), '[]'),
    'tier_history', coalesce((select jsonb_agg(h order by h.id desc) from public.loyalty_tier_history h where h.account_id = a.id), '[]'),
    'audit', coalesce((select jsonb_agg(g order by g.id desc) from (select * from public.loyalty_audit_logs where target_account_id = a.id order by id desc limit 100) g), '[]'))
  from public.loyalty_accounts a where a.id = p_account
$$;

create function public.loyalty_admin_order_lookup(p_query text) returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'order', to_jsonb(o),
      'customer', (select jsonb_build_object('id', a.id, 'name', trim(coalesce(a.first_name, '') || ' ' || coalesce(a.last_name, '')),
                                             'email', a.email, 'phone', a.phone, 'tier', a.tier_code)
                     from public.loyalty_accounts a where a.id = o.account_id),
      'delivery', (select to_jsonb(d) from public.loyalty_dm_orders d where d.dm_order_id = o.dm_order_id),
      'cashback_full_minor', (o.eligible_amount_minor * o.cashback_rate_bps) / 10000,
      'ledger', coalesce((select jsonb_agg(l order by l.id) from public.loyalty_ledger l where l.order_id = o.id), '[]'))), '[]'::jsonb)
  from public.loyalty_orders o
  where o.name_key = public.loyalty_name_key(p_query) or o.shopify_order_id::text = trim(p_query)
$$;

create function public.loyalty_admin_unmatched() returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(d order by d.updated_at desc), '[]'::jsonb)
    from (select * from public.loyalty_dm_orders where loyalty_order_id is null order by updated_at desc limit 200) d
$$;

create function public.loyalty_admin_adjust(
  p_account uuid, p_amount_minor bigint, p_reason text, p_actor_email text, p_actor_id uuid, p_idempotency_key text
) returns jsonb
language plpgsql set search_path = public as $$
declare a public.loyalty_accounts;
begin
  if p_amount_minor is null or p_amount_minor = 0 then raise exception 'amount must not be zero'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'a reason of at least 5 characters is required'; end if;
  if exists (select 1 from public.loyalty_ledger where idempotency_key = 'adjust:' || p_idempotency_key) then
    return jsonb_build_object('ok', true, 'replayed', true);
  end if;
  select * into a from public.loyalty_accounts where id = p_account for update;
  if not found then raise exception 'account not found'; end if;
  insert into public.loyalty_ledger (account_id, entry_type, amount_minor, description, idempotency_key, actor)
  values (a.id, case when p_amount_minor > 0 then 'adjustment_credit' else 'adjustment_debit' end,
          p_amount_minor, 'Adjustment: ' || trim(p_reason), 'adjust:' || p_idempotency_key, p_actor_email);
  perform public.loyalty_audit(p_actor_email, 'wallet_adjusted', a.id, null,
    jsonb_build_object('amount_minor', p_amount_minor, 'reason', trim(p_reason),
                       'balance_before_minor', a.ledger_balance_minor), p_actor_id);
  return jsonb_build_object('ok', true, 'replayed', false);
end $$;

create function public.loyalty_admin_set_tier(
  p_account uuid, p_tier text, p_reason text, p_actor_email text, p_actor_id uuid
) returns jsonb
language plpgsql set search_path = public as $$
declare a public.loyalty_accounts;
begin
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'a reason of at least 5 characters is required'; end if;
  if not exists (select 1 from public.loyalty_tiers where code = p_tier) then raise exception 'unknown tier'; end if;
  select * into a from public.loyalty_accounts where id = p_account for update;
  if not found then raise exception 'account not found'; end if;
  update public.loyalty_accounts set tier_code = p_tier, tier_review_required = false where id = a.id;
  insert into public.loyalty_tier_history (account_id, from_tier, to_tier, source, reason, actor)
  values (a.id, a.tier_code, p_tier, 'admin', trim(p_reason), p_actor_email);
  perform public.loyalty_audit(p_actor_email, 'tier_changed', a.id, null,
    jsonb_build_object('from', a.tier_code, 'to', p_tier, 'reason', trim(p_reason)), p_actor_id);
  return jsonb_build_object('ok', true);
end $$;

create function public.loyalty_admin_set_account_status(
  p_account uuid, p_status text, p_reason text, p_actor_email text, p_actor_id uuid
) returns jsonb
language plpgsql set search_path = public as $$
declare a public.loyalty_accounts;
begin
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'a reason of at least 5 characters is required'; end if;
  select * into a from public.loyalty_accounts where id = p_account for update;
  if not found then raise exception 'account not found'; end if;
  update public.loyalty_accounts set status = p_status where id = a.id;
  perform public.loyalty_audit(p_actor_email, 'account_status_changed', a.id, null,
    jsonb_build_object('from', a.status, 'to', p_status, 'reason', trim(p_reason)), p_actor_id);
  return jsonb_build_object('ok', true);
end $$;

-- Manual delivery / payment confirmation for orders that don't go through the Delivery Manager.
create function public.loyalty_admin_confirm_order(
  p_order uuid, p_delivery text, p_payment boolean, p_reason text, p_actor_email text, p_actor_id uuid
) returns jsonb
language plpgsql set search_path = public as $$
declare o public.loyalty_orders;
begin
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'a reason of at least 5 characters is required'; end if;
  select * into o from public.loyalty_orders where id = p_order for update;
  if not found then raise exception 'order not found'; end if;
  if p_delivery is not null then
    if p_delivery not in ('pending', 'delivered', 'failed', 'returned') then raise exception 'invalid delivery status'; end if;
    if o.dm_order_id is not null then raise exception 'this order is tracked by the Delivery Manager; change it there'; end if;
    update public.loyalty_orders set delivery_status = p_delivery, delivery_source = 'admin', delivery_updated_at = now()
     where id = o.id;
  end if;
  if p_payment is not null then
    update public.loyalty_orders set payment_confirmed = p_payment,
           payment_source = case when p_payment then 'admin' end,
           payment_confirmed_at = case when p_payment then now() end
     where id = o.id;
  end if;
  perform public.loyalty_audit(p_actor_email, 'order_confirmation_changed', o.account_id, o.id,
    jsonb_build_object('delivery', p_delivery, 'payment', p_payment, 'reason', trim(p_reason),
                       'before', jsonb_build_object('delivery', o.delivery_status, 'payment', o.payment_confirmed)), p_actor_id);
  return public.loyalty_evaluate_order(o.id, p_actor_email);
end $$;

-- Settings + tiers are validated here so the UI can't store an inconsistent programme.
create function public.loyalty_admin_update_program(p_settings jsonb, p_tiers jsonb, p_actor_email text, p_actor_id uuid)
returns jsonb
language plpgsql set search_path = public as $$
declare k text; v jsonb; t jsonb; v_before jsonb;
begin
  select jsonb_build_object('settings', (select jsonb_object_agg(key, value) from public.loyalty_settings),
                            'tiers', (select jsonb_agg(to_jsonb(x) order by rank) from public.loyalty_tiers x)) into v_before;

  for k, v in select * from jsonb_each(coalesce(p_settings, '{}'::jsonb)) loop
    if k not in (select key from public.loyalty_settings) then raise exception 'unknown setting %', k; end if;
    if k in ('redemption_min_minor') and ((v)::bigint < 100 or (v)::bigint % 100 <> 0) then raise exception 'minimum must be whole pounds'; end if;
    if k = 'redemption_cap_bps' and ((v)::int < 100 or (v)::int > 10000) then raise exception 'cap must be 1%%–100%%'; end if;
    if k = 'redemption_expiry_hours' and ((v)::int < 1 or (v)::int > 720) then raise exception 'expiry must be 1–720 hours'; end if;
    if k = 'cashback_hold_days' and ((v)::int < 0 or (v)::int > 60) then raise exception 'hold must be 0–60 days'; end if;
    if k in ('program_enabled', 'exclude_included_tax', 'free_shipping_enforced') and jsonb_typeof(v) <> 'boolean' then
      raise exception '% must be true/false', k;
    end if;
    update public.loyalty_settings set value = v, updated_at = now(), updated_by = p_actor_email where key = k;
  end loop;

  for t in select * from jsonb_array_elements(coalesce(p_tiers, '[]'::jsonb)) loop
    update public.loyalty_tiers set
      name = coalesce(t->>'name', name),
      threshold_minor = coalesce((t->>'threshold_minor')::bigint, threshold_minor),
      cashback_bps = coalesce((t->>'cashback_bps')::int, cashback_bps),
      free_shipping = coalesce((t->>'free_shipping')::boolean, free_shipping),
      is_active = coalesce((t->>'is_active')::boolean, is_active),
      updated_by = p_actor_email
    where code = t->>'code';
    if not found then raise exception 'unknown tier %', t->>'code'; end if;
  end loop;

  -- Consistency: the starting tier is free, thresholds rise with rank.
  if exists (select 1 from public.loyalty_tiers where rank = (select min(rank) from public.loyalty_tiers) and threshold_minor <> 0) then
    raise exception 'the starting tier must have a 0 threshold';
  end if;
  if exists (select 1 from (select threshold_minor, lag(threshold_minor) over (order by rank) prev
                              from public.loyalty_tiers where is_active) s where s.threshold_minor <= s.prev) then
    raise exception 'tier thresholds must increase with each tier';
  end if;

  perform public.loyalty_audit(p_actor_email, 'program_settings_changed', null, null,
    jsonb_build_object('before', v_before, 'settings', p_settings, 'tiers', p_tiers), p_actor_id);
  return jsonb_build_object('ok', true);
end $$;

create function public.loyalty_admin_program() returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'settings', (select jsonb_object_agg(key, value) from public.loyalty_settings),
    'tiers', (select jsonb_agg(to_jsonb(t) order by rank) from public.loyalty_tiers t),
    'admins', (select coalesce(jsonb_agg(to_jsonb(x) order by email), '[]') from public.loyalty_admins x))
$$;

create function public.loyalty_admin_set_admin(p_email text, p_role text, p_actor_email text, p_actor_id uuid) returns jsonb
language plpgsql set search_path = public as $$
begin
  if p_role is null then
    delete from public.loyalty_admins where email = lower(trim(p_email));
  else
    insert into public.loyalty_admins (email, role, created_by) values (lower(trim(p_email)), p_role, p_actor_email)
    on conflict (email) do update set role = excluded.role;
  end if;
  perform public.loyalty_audit(p_actor_email, 'admin_role_changed', null, null,
    jsonb_build_object('email', lower(trim(p_email)), 'role', p_role), p_actor_id);
  return jsonb_build_object('ok', true);
end $$;

create function public.loyalty_admin_link_dm(p_order uuid, p_dm_order uuid, p_actor_email text) returns jsonb
language plpgsql set search_path = public as $$
begin
  perform public.loyalty_link_dm(p_order, p_dm_order, p_actor_email);
  return public.loyalty_evaluate_order(p_order, p_actor_email);
end $$;

-- Customer privacy request (shop/customers redact): remove personal data, keep financial history.
create function public.loyalty_redact_customer(p_customer_id bigint) returns void
language plpgsql set search_path = public as $$
declare v uuid;
begin
  update public.loyalty_accounts set email = null, phone = null, first_name = null, last_name = null, redacted_at = now()
   where shopify_customer_id = p_customer_id returning id into v;
  if v is not null then perform public.loyalty_audit('system', 'customer_redacted', v, null, '{}'); end if;
end $$;

-- Cached balances must always equal the ledger. Returns every account where they differ.
create function public.loyalty_reconcile() returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('account_id', a.id, 'cached_minor', a.ledger_balance_minor,
                                               'ledger_minor', coalesce(s.total, 0))), '[]'::jsonb)
    from public.loyalty_accounts a
    left join (select account_id, sum(amount_minor) total from public.loyalty_ledger group by 1) s on s.account_id = a.id
   where a.ledger_balance_minor <> coalesce(s.total, 0)
$$;

-- ---------------------------------------------------------------------------
-- 11) Security: no direct access with public keys. Only the server (service role) may call.
-- ---------------------------------------------------------------------------
do $$
declare t text; f record;
begin
  foreach t in array array['loyalty_tiers', 'loyalty_settings', 'loyalty_accounts', 'loyalty_orders', 'loyalty_redemptions',
                           'loyalty_ledger', 'loyalty_dm_orders', 'loyalty_events', 'loyalty_tier_history',
                           'loyalty_audit_logs', 'loyalty_admins'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant select, insert, update, delete on public.%I to service_role', t);
    end if;
  end loop;
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'loyalty\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function %s to service_role', f.sig);
    end if;
  end loop;
end $$;
