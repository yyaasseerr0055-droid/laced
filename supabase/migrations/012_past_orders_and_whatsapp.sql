-- Members Club: (1) cashback on past orders with a 60-day expiry, (2) automatic WhatsApp messages.

-- ---------------------------------------------------------------------------
-- Schema changes
-- ---------------------------------------------------------------------------
alter table public.loyalty_orders add column if not exists historical boolean not null default false;
alter table public.loyalty_orders add column if not exists import_run_id uuid;

alter table public.loyalty_orders drop constraint if exists loyalty_orders_delivery_source_check;
alter table public.loyalty_orders add constraint loyalty_orders_delivery_source_check
  check (delivery_source in ('delivery_manager', 'admin', 'shopify', 'import'));
alter table public.loyalty_orders drop constraint if exists loyalty_orders_payment_source_check;
alter table public.loyalty_orders add constraint loyalty_orders_payment_source_check
  check (payment_source in ('shopify', 'delivery_manager', 'admin', 'import'));

-- New ledger entry: unused LACED Cash from past orders that ran out.
alter table public.loyalty_ledger drop constraint if exists loyalty_ledger_entry_type_check;
alter table public.loyalty_ledger add constraint loyalty_ledger_entry_type_check check (entry_type in (
  'cashback_earned', 'cashback_reversed', 'redemption', 'redemption_restored',
  'adjustment_credit', 'adjustment_debit', 'cashback_expired'));
alter table public.loyalty_ledger drop constraint if exists loyalty_ledger_check;
alter table public.loyalty_ledger add constraint loyalty_ledger_check check (
  (entry_type in ('cashback_earned', 'redemption_restored', 'adjustment_credit') and amount_minor > 0) or
  (entry_type in ('cashback_reversed', 'redemption', 'adjustment_debit', 'cashback_expired') and amount_minor < 0));

-- Past orders pulled from Shopify, waiting to be previewed / applied. Not money: just a copy.
create table if not exists public.loyalty_import_orders (
  shopify_order_id bigint primary key,
  placed_at timestamptz not null,
  customer_id bigint,
  has_phone boolean not null default false,
  financial_status text,
  fulfillment_status text,
  delivery_status text,
  cancelled boolean not null default false,
  payment_method text,
  eligible_minor bigint not null default 0,
  snapshot jsonb not null,
  staged_at timestamptz not null default now()
);
create index if not exists loyalty_import_orders_placed_idx on public.loyalty_import_orders (placed_at);

create table if not exists public.loyalty_import_runs (
  id uuid primary key default gen_random_uuid(),
  since timestamptz not null,
  rule text not null check (rule in ('paid_fulfilled', 'fulfilled', 'not_cancelled')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  expires_at timestamptz not null,
  expired_at timestamptz,
  orders_applied int not null default 0,
  actor text not null,
  summary jsonb
);
-- Only one import can be in progress or live at a time (keeps expiry maths simple and honest).
create unique index if not exists loyalty_import_runs_one_live_idx on public.loyalty_import_runs ((true)) where expired_at is null;

create table if not exists public.loyalty_notifications (
  id bigint generated always as identity primary key,
  account_id uuid not null references public.loyalty_accounts (id) on delete restrict,
  order_id uuid references public.loyalty_orders (id) on delete restrict,
  kind text not null check (kind in ('order_placed', 'cashback_credited', 'welcome_back')),
  idempotency_key text not null unique,
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  attempts int not null default 0,
  not_before timestamptz not null default now(),
  last_error text,
  provider_message_id text,
  sent_to text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists loyalty_notifications_due_idx on public.loyalty_notifications (not_before) where status in ('pending', 'sending');

alter table public.loyalty_import_orders enable row level security;
alter table public.loyalty_import_runs enable row level security;
alter table public.loyalty_notifications enable row level security;
revoke all on public.loyalty_import_orders, public.loyalty_import_runs, public.loyalty_notifications from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------------
create or replace function public.loyalty_notify(p_account uuid, p_order uuid, p_kind text, p_key text) returns void
language plpgsql set search_path = public as $$
begin
  insert into public.loyalty_notifications (account_id, order_id, kind, idempotency_key)
  values (p_account, p_order, p_kind, p_key)
  on conflict (idempotency_key) do nothing;
end $$;

-- First cashback credit on a live order → "You've got X LACED Cash" message.
create or replace function public.loyalty_ledger_notify() returns trigger
language plpgsql set search_path = public as $$
begin
  if new.entry_type = 'cashback_earned' and new.order_id is not null
     and exists (select 1 from public.loyalty_orders o where o.id = new.order_id and not o.historical) then
    perform public.loyalty_notify(new.account_id, new.order_id, 'cashback_credited', 'credited:' || new.order_id);
  end if;
  return new;
end $$;
drop trigger if exists loyalty_ledger_after_insert_notify on public.loyalty_ledger;
create trigger loyalty_ledger_after_insert_notify after insert on public.loyalty_ledger
  for each row execute function public.loyalty_ledger_notify();

-- Hand out due messages to the sender with everything it needs to write them.
-- Old messages are skipped rather than sent late (e.g. before WhatsApp was set up).
create or replace function public.loyalty_notifications_claim(p_limit int default 20) returns jsonb
language plpgsql set search_path = public as $$
declare v jsonb;
begin
  update public.loyalty_notifications set status = 'pending', updated_at = now()
   where status = 'sending' and updated_at < now() - interval '15 minutes';
  update public.loyalty_notifications set status = 'skipped', last_error = 'too old to send', updated_at = now()
   where status = 'pending' and (
     (kind = 'order_placed' and created_at < now() - interval '24 hours') or
     (kind = 'cashback_credited' and created_at < now() - interval '7 days') or
     (kind = 'welcome_back' and created_at < now() - interval '7 days'));

  with picked as (
    select n.id from public.loyalty_notifications n
     where n.status = 'pending' and n.not_before <= now()
     order by n.id limit greatest(1, least(p_limit, 100))
     for update skip locked
  ), upd as (
    update public.loyalty_notifications n set status = 'sending', attempts = n.attempts + 1, updated_at = now()
      from picked where n.id = picked.id returning n.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', u.id, 'kind', u.kind, 'attempts', u.attempts,
      'customer_id', a.shopify_customer_id, 'first_name', a.first_name, 'phone', a.phone,
      'order_name', o.shopify_order_name,
      'order_cashback_minor', case when o.id is null then 0 else (o.eligible_amount_minor * o.cashback_rate_bps) / 10000 end,
      'credited_minor', coalesce(o.cashback_credited_minor, 0),
      'balance_minor', greatest(0, a.ledger_balance_minor - coalesce((select sum(r.amount_minor) from public.loyalty_redemptions r
                          where r.account_id = a.id and r.status in ('pending', 'active')), 0)),
      'order_cancelled', o.shopify_cancelled_at is not null,
      'expiring', public.loyalty_expiring(a.id),
      'account_status', a.status
    ) order by u.id), '[]'::jsonb) into v
    from upd u join public.loyalty_accounts a on a.id = u.account_id
    left join public.loyalty_orders o on o.id = u.order_id;
  return v;
end $$;

create or replace function public.loyalty_notification_done(p_id bigint, p_status text, p_provider_id text, p_to text, p_error text)
returns void language plpgsql set search_path = public as $$
begin
  if p_status not in ('sent', 'failed', 'skipped', 'retry') then raise exception 'bad status'; end if;
  update public.loyalty_notifications set
    status = case when p_status = 'retry' then (case when attempts >= 5 then 'failed' else 'pending' end) else p_status end,
    not_before = case when p_status = 'retry' then now() + make_interval(mins => 5 * attempts) else not_before end,
    provider_message_id = coalesce(p_provider_id, provider_message_id),
    sent_to = coalesce(p_to, sent_to),
    last_error = p_error,
    sent_at = case when p_status = 'sent' then now() else sent_at end,
    updated_at = now()
  where id = p_id;
end $$;

create or replace function public.loyalty_admin_notifications(p_limit int default 100) returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'counts', (select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) from (
                 select status, count(*) n from public.loyalty_notifications
                  where created_at > now() - interval '30 days' group by status) c),
    'recent', coalesce((select jsonb_agg(x) from (
       select n.id, n.kind, n.status, n.attempts, n.last_error, n.sent_to, n.created_at, n.sent_at,
              trim(coalesce(a.first_name, '') || ' ' || coalesce(a.last_name, '')) as customer, o.shopify_order_name as order_name
         from public.loyalty_notifications n join public.loyalty_accounts a on a.id = n.account_id
         left join public.loyalty_orders o on o.id = n.order_id
        order by n.id desc limit greatest(1, least(p_limit, 500))) x), '[]'::jsonb));
$$;

-- ---------------------------------------------------------------------------
-- Past orders: stage → preview → apply → (optional) welcome-back message → expiry
-- ---------------------------------------------------------------------------
create or replace function public.loyalty_import_stage(p_rows jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare n int;
begin
  insert into public.loyalty_import_orders (shopify_order_id, placed_at, customer_id, has_phone, financial_status,
    fulfillment_status, delivery_status, cancelled, payment_method, eligible_minor, snapshot)
  select (r->>'shopify_order_id')::bigint, (r->>'created_at')::timestamptz, nullif(r->'customer'->>'id', '')::bigint,
         coalesce(nullif(r->'customer'->>'phone', ''), '') <> '',
         r->>'financial_status', r->>'fulfillment_status', r->>'delivery_status', r->>'cancelled_at' is not null,
         r->>'payment_method', greatest(0, coalesce((r->>'eligible_minor')::bigint, 0)), r
    from jsonb_array_elements(p_rows) r
   where (r->>'shopify_order_id') is not null and (r->>'created_at') is not null
  on conflict (shopify_order_id) do update set
    placed_at = excluded.placed_at, customer_id = excluded.customer_id, has_phone = excluded.has_phone,
    financial_status = excluded.financial_status, fulfillment_status = excluded.fulfillment_status,
    delivery_status = excluded.delivery_status, cancelled = excluded.cancelled, payment_method = excluded.payment_method,
    eligible_minor = excluded.eligible_minor, snapshot = excluded.snapshot, staged_at = now();
  get diagnostics n = row_count;
  return jsonb_build_object('staged', n, 'total', (select count(*) from public.loyalty_import_orders));
end $$;

-- Which staged orders count, per rule. Orders already known to the live system are never imported twice.
create or replace function public.loyalty_import_candidates(p_since timestamptz, p_rule text)
returns setof public.loyalty_import_orders
language sql stable set search_path = public as $$
  select i.* from public.loyalty_import_orders i
   where i.placed_at >= p_since
     and i.customer_id is not null
     and not i.cancelled
     and i.eligible_minor > 0
     and coalesce(i.financial_status, '') not in ('refunded', 'voided', 'expired')
     and not exists (select 1 from public.loyalty_orders o where o.shopify_order_id = i.shopify_order_id)
     and case p_rule
           when 'paid_fulfilled' then coalesce(i.financial_status, '') in ('paid', 'partially_refunded')
                                      and (coalesce(i.fulfillment_status, '') = 'fulfilled' or i.delivery_status = 'delivered')
           when 'fulfilled' then coalesce(i.fulfillment_status, '') = 'fulfilled' or i.delivery_status = 'delivered'
           when 'not_cancelled' then true
           else false end;
$$;

-- What it would cost, without writing anything. Tier progression is simulated in order date order.
create or replace function public.loyalty_import_preview(p_since timestamptz, p_rule text) returns jsonb
language plpgsql stable set search_path = public as $$
declare v jsonb;
begin
  with c as (
    select i.*, sum(i.eligible_minor) over (partition by i.customer_id order by i.placed_at, i.shopify_order_id
                                            rows between unbounded preceding and 1 preceding) as before_minor
      from public.loyalty_import_candidates(p_since, p_rule) i
  ), r as (
    select c.*, (select t.cashback_bps from public.loyalty_tiers t
                  where t.is_active and t.threshold_minor <= coalesce(c.before_minor, 0)
                  order by t.rank desc limit 1) as bps
      from c
  ), per_customer as (
    select customer_id, bool_or(has_phone) as has_phone, sum(eligible_minor) as spend,
           sum((eligible_minor * coalesce(bps, 0)) / 10000) as cashback
      from r group by customer_id
  )
  select jsonb_build_object(
    'since', p_since, 'rule', p_rule,
    'orders', (select count(*) from r),
    'customers', (select count(*) from per_customer),
    'customers_with_phone', (select count(*) from per_customer where has_phone),
    'eligible_minor', (select coalesce(sum(eligible_minor), 0) from r),
    'cashback_minor', (select coalesce(sum(cashback), 0) from per_customer),
    'avg_cashback_minor', (select coalesce(avg(cashback), 0)::bigint from per_customer),
    'max_cashback_minor', (select coalesce(max(cashback), 0) from per_customer),
    'resulting_tiers', (select coalesce(jsonb_object_agg(code, n), '{}'::jsonb) from (
        select (select t.code from public.loyalty_tiers t where t.is_active and t.threshold_minor <= pc.spend
                 order by t.rank desc limit 1) as code, count(*) as n
          from per_customer pc group by 1) x)
  ) into v;
  return v;
end $$;

create or replace function public.loyalty_import_overview() returns jsonb
language sql stable set search_path = public as $$
  select jsonb_build_object(
    'staged', (select count(*) from public.loyalty_import_orders),
    'oldest', (select min(placed_at) from public.loyalty_import_orders),
    'newest', (select max(placed_at) from public.loyalty_import_orders),
    'by_status', coalesce((select jsonb_agg(x order by x.n desc) from (
        select coalesce(financial_status, '—') as financial, coalesce(fulfillment_status, '—') as fulfillment,
               cancelled, count(*) as n
          from public.loyalty_import_orders group by 1, 2, 3) x), '[]'::jsonb),
    'runs', coalesce((select jsonb_agg(to_jsonb(r) order by r.started_at desc) from public.loyalty_import_runs r), '[]'::jsonb));
$$;

create or replace function public.loyalty_import_start(p_since timestamptz, p_rule text, p_expiry_days int, p_actor text)
returns jsonb language plpgsql set search_path = public as $$
declare r public.loyalty_import_runs;
begin
  if p_rule not in ('paid_fulfilled', 'fulfilled', 'not_cancelled') then raise exception 'invalid rule'; end if;
  if p_expiry_days is null or p_expiry_days < 7 or p_expiry_days > 365 then raise exception 'expiry must be 7–365 days'; end if;
  select * into r from public.loyalty_import_runs where finished_at is null;
  if found then return to_jsonb(r); end if;  -- resume the unfinished run
  if exists (select 1 from public.loyalty_import_runs where expired_at is null) then
    raise exception 'a previous import is still live; it must expire first';
  end if;
  insert into public.loyalty_import_runs (since, rule, expires_at, actor, summary)
  values (p_since, p_rule, now() + make_interval(days => p_expiry_days), p_actor,
          public.loyalty_import_preview(p_since, p_rule))
  returning * into r;
  perform public.loyalty_audit(p_actor, 'past_orders_import_started', null, null, to_jsonb(r));
  return to_jsonb(r);
end $$;

-- Applies the next batch, oldest first, through the normal engine (so tiers progress naturally).
create or replace function public.loyalty_import_apply(p_run uuid, p_limit int default 150) returns jsonb
language plpgsql set search_path = public as $$
declare
  r public.loyalty_import_runs;
  i public.loyalty_import_orders;
  o public.loyalty_orders;
  n int := 0;
  v_left int;
begin
  select * into r from public.loyalty_import_runs where id = p_run for update;
  if not found then raise exception 'import run not found'; end if;
  if r.finished_at is not null then return jsonb_build_object('done', true, 'applied', r.orders_applied); end if;

  for i in select * from public.loyalty_import_candidates(r.since, r.rule)
            where placed_at < r.started_at
            order by placed_at, shopify_order_id limit greatest(1, least(p_limit, 500)) loop
    perform public.loyalty_apply_order_snapshot(i.snapshot || jsonb_build_object('historical', true, 'import_run_id', r.id));
    select * into o from public.loyalty_orders where shopify_order_id = i.shopify_order_id for update;
    -- Past orders: the rule chosen by the owner stands in for "delivered and paid".
    update public.loyalty_orders set
      delivery_status = 'delivered', delivery_source = coalesce(delivery_source, 'import'), delivery_updated_at = now(),
      payment_confirmed = true, payment_source = coalesce(payment_source, 'import'),
      payment_confirmed_at = coalesce(payment_confirmed_at, now()),
      eligible_since = now(), credit_after = now()
    where id = o.id and delivery_status in ('pending', 'delivered') and delivery_source is distinct from 'admin';
    perform public.loyalty_evaluate_order(o.id, 'import');
    n := n + 1;
  end loop;

  select count(*) into v_left from public.loyalty_import_candidates(r.since, r.rule) where placed_at < r.started_at;
  update public.loyalty_import_runs set orders_applied = orders_applied + n,
         finished_at = case when v_left = 0 then now() end
   where id = r.id returning * into r;
  if r.finished_at is not null then
    perform public.loyalty_audit(r.actor, 'past_orders_import_finished', null, null,
      jsonb_build_object('run', r.id, 'orders', r.orders_applied));
  end if;
  return jsonb_build_object('done', r.finished_at is not null, 'applied', r.orders_applied, 'remaining', v_left);
end $$;

-- How much of a member's past-orders LACED Cash is still unused, and when it runs out.
-- Spending since the import counts against the past-orders cash first.
create or replace function public.loyalty_expiring(p_account uuid) returns jsonb
language plpgsql stable set search_path = public as $$
declare r public.loyalty_import_runs; v_hist bigint; v_spent bigint; v_bal bigint; v_res bigint; v_amt bigint;
begin
  select * into r from public.loyalty_import_runs where expired_at is null order by started_at desc limit 1;
  if not found then return null; end if;
  select coalesce(sum(l.amount_minor), 0) into v_hist from public.loyalty_ledger l
    join public.loyalty_orders o on o.id = l.order_id
   where l.account_id = p_account and o.import_run_id = r.id and l.entry_type in ('cashback_earned', 'cashback_reversed');
  if v_hist <= 0 then return null; end if;
  select coalesce(-sum(amount_minor), 0) into v_spent from public.loyalty_ledger
   where account_id = p_account and entry_type in ('redemption', 'redemption_restored') and created_at >= r.started_at;
  select ledger_balance_minor into v_bal from public.loyalty_accounts where id = p_account;
  select coalesce(sum(amount_minor), 0) into v_res from public.loyalty_redemptions
   where account_id = p_account and status in ('pending', 'active');
  v_amt := least(greatest(0, v_hist - v_spent), greatest(0, v_bal - v_res));
  if v_amt <= 0 then return null; end if;
  return jsonb_build_object('amount_minor', v_amt, 'expires_at', r.expires_at, 'run_id', r.id);
end $$;

create or replace function public.loyalty_expire_imports() returns jsonb
language plpgsql set search_path = public as $$
declare r public.loyalty_import_runs; a record; v jsonb; n int := 0; total bigint := 0;
begin
  for r in select * from public.loyalty_import_runs where expired_at is null and expires_at <= now() for update loop
    for a in select distinct o.account_id from public.loyalty_orders o where o.import_run_id = r.id and o.account_id is not null loop
      perform 1 from public.loyalty_accounts where id = a.account_id for update;
      v := public.loyalty_expiring(a.account_id);
      if v is not null and (v->>'amount_minor')::bigint > 0 then
        insert into public.loyalty_ledger (account_id, entry_type, amount_minor, description, idempotency_key)
        values (a.account_id, 'cashback_expired', -(v->>'amount_minor')::bigint,
                'LACED Cash from past orders expired', 'expire:' || r.id || ':' || a.account_id)
        on conflict (idempotency_key) do nothing;
        n := n + 1; total := total + (v->>'amount_minor')::bigint;
      end if;
    end loop;
    update public.loyalty_import_runs set expired_at = now() where id = r.id;
    perform public.loyalty_audit('system', 'past_orders_cash_expired', null, null,
      jsonb_build_object('run', r.id, 'accounts', n, 'amount_minor', total));
  end loop;
  return jsonb_build_object('accounts', n, 'amount_minor', total);
end $$;

-- Queue one "you have LACED Cash from past orders" WhatsApp per member (owner presses the button).
create or replace function public.loyalty_import_queue_welcome(p_run uuid, p_actor text) returns jsonb
language plpgsql set search_path = public as $$
declare r public.loyalty_import_runs; n int := 0; a record;
begin
  select * into r from public.loyalty_import_runs where id = p_run;
  if not found or r.finished_at is null then raise exception 'finish applying the import first'; end if;
  if r.expired_at is not null then raise exception 'this import has already expired'; end if;
  for a in select distinct o.account_id from public.loyalty_orders o
             join public.loyalty_accounts acc on acc.id = o.account_id
            where o.import_run_id = r.id and acc.status = 'active' and coalesce(acc.phone, '') <> '' loop
    if public.loyalty_expiring(a.account_id) is not null then
      insert into public.loyalty_notifications (account_id, kind, idempotency_key)
      values (a.account_id, 'welcome_back', 'welcome:' || r.id || ':' || a.account_id)
      on conflict (idempotency_key) do nothing;
      if found then n := n + 1; end if;
    end if;
  end loop;
  perform public.loyalty_audit(p_actor, 'past_orders_welcome_queued', null, null, jsonb_build_object('run', r.id, 'queued', n));
  return jsonb_build_object('queued', n);
end $$;

create or replace function public.loyalty_wallet(p_customer_id bigint) returns jsonb
language plpgsql stable set search_path = public as $$
declare
  a public.loyalty_accounts; t public.loyalty_tiers; nxt public.loyalty_tiers;
  v_reserved bigint; v_pending bigint; v_exp jsonb; v_enforced boolean := coalesce((public.loyalty_setting('free_shipping_enforced'))::boolean, false);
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
  v_exp := public.loyalty_expiring(a.id);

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
    'expiring', v_exp,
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
  v_delivery text := case when p->>'delivery_status' in ('delivered', 'pending') then p->>'delivery_status' end;
  v_code jsonb;
  v_red public.loyalty_redemptions;
  v_result jsonb;
  v_cap bigint := coalesce((public.loyalty_setting('redemption_cap_bps'))::bigint, 1000);
  v_stale boolean := false;
  v_historical boolean := coalesce((p->>'historical')::boolean, false);
  v_new boolean := false;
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
      tier_at_order, payment_confirmed, payment_source, payment_confirmed_at, historical, import_run_id)
    values (
      (p->>'shopify_order_id')::bigint, p->>'name', public.loyalty_name_key(p->>'name'), v_account,
      coalesce(p->>'currency', 'EGP'), coalesce(p->>'payment_method', 'unknown'), (p->>'created_at')::timestamptz,
      v_updated, p->>'financial_status', (p->>'cancelled_at')::timestamptz,
      greatest(0, coalesce((p->>'gross_minor')::bigint, 0)), greatest(0, coalesce((p->>'discounts_minor')::bigint, 0)),
      greatest(0, coalesce((p->>'shipping_minor')::bigint, 0)), greatest(0, coalesce((p->>'tax_excluded_minor')::bigint, 0)),
      v_eligible, v_eligible, coalesce(v_rate, 0), v_tier,
      v_paid, case when v_paid then 'shopify' end, case when v_paid then now() end,
      v_historical, case when v_historical then (p->>'import_run_id')::uuid end)
    returning * into v_order;
    v_new := true;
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

  -- Delivery comes from Shopify (see mapOrder.deliveryStatus). A manual admin decision is never overridden.
  if not v_stale and v_delivery is not null and v_order.delivery_source is distinct from 'admin'
     and v_order.delivery_status in ('pending', 'delivered') and v_order.delivery_status <> v_delivery then
    update public.loyalty_orders set delivery_status = v_delivery,
           delivery_source = case when v_delivery = 'delivered' then 'shopify' end, delivery_updated_at = now()
     where id = v_order.id returning * into v_order;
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

  -- "You'll earn X" WhatsApp message for a new live order (never for imported past orders).
  if v_new and not v_historical and v_order.account_id is not null and v_order.shopify_cancelled_at is null
     and (v_order.eligible_amount_minor * v_order.cashback_rate_bps) / 10000 > 0 then
    perform public.loyalty_notify(v_order.account_id, v_order.id, 'order_placed', 'placed:' || v_order.id);
  end if;
  return v_result || jsonb_build_object('stale', v_stale);
end $$;


do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in (
              'loyalty_apply_order_snapshot', 'loyalty_wallet', 'loyalty_notify', 'loyalty_ledger_notify',
              'loyalty_notifications_claim', 'loyalty_notification_done', 'loyalty_admin_notifications',
              'loyalty_import_stage', 'loyalty_import_candidates', 'loyalty_import_preview', 'loyalty_import_overview',
              'loyalty_import_start', 'loyalty_import_apply', 'loyalty_expiring', 'loyalty_expire_imports',
              'loyalty_import_queue_welcome') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if exists (select 1 from pg_roles where rolname = 'service_role') then
      execute format('grant execute on function %s to service_role', f.sig);
    end if;
  end loop;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update, delete on public.loyalty_import_orders, public.loyalty_import_runs, public.loyalty_notifications to service_role;
  end if;
end $$;
