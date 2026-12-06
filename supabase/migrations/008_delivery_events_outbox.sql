-- Delivery Manager → loyalty bridge (additive only: two nullable columns, one new table, one trigger, one function).
-- Existing status rules, history and courier flows are unchanged.
-- Rollback: supabase/rollback/008_delivery_events_outbox.down.sql

-- 1) Link a delivery order to its online-store order, and record that the cash was actually received.
alter table public.orders
  add column if not exists store_order_ref text,             -- e.g. Shopify order "#1042" (optional)
  add column if not exists payment_confirmed_at timestamptz, -- set by the admin when the courier's cash is received
  add column if not exists payment_confirmed_by text;

create index if not exists orders_store_order_ref_idx on public.orders (store_order_ref) where store_order_ref is not null;

-- 2) Outbox: every relevant change is written in the same transaction as the change itself,
--    so no delivery or payment event can be lost even if the loyalty service is down.
create table public.delivery_events_outbox (
  id bigint generated always as identity primary key,
  event_id uuid not null unique default gen_random_uuid(),
  order_id uuid not null references public.orders (id) on delete restrict,
  event_type text not null,
  snapshot jsonb not null,
  created_at timestamptz not null default now(),
  dispatched_at timestamptz,
  attempts int not null default 0,
  last_error text
);
create index delivery_events_outbox_pending_idx on public.delivery_events_outbox (id) where dispatched_at is null;

-- security definer: writing the outbox never depends on which role changed the order.
create function public.enqueue_delivery_event() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_type text;
begin
  if tg_op = 'UPDATE'
     and new.status is not distinct from old.status
     and new.payment_confirmed_at is not distinct from old.payment_confirmed_at
     and new.store_order_ref is not distinct from old.store_order_ref then
    return new;
  end if;
  v_type := case
    when tg_op = 'INSERT' then 'order_created'
    when new.status is distinct from old.status then 'status_changed'
    when new.payment_confirmed_at is distinct from old.payment_confirmed_at then
      case when new.payment_confirmed_at is null then 'payment_unconfirmed' else 'payment_confirmed' end
    else 'store_order_linked' end;
  insert into public.delivery_events_outbox (order_id, event_type, snapshot)
  values (new.id, v_type, jsonb_build_object(
    'dm_order_id', new.id,
    'order_number', new.order_number,
    'shopify_order_name', new.store_order_ref,
    'status', new.status,
    'payment_confirmed', new.payment_confirmed_at is not null and new.status = 'delivered',
    'cod_amount', new.cod_amount,
    'changed_at', now()));
  return new;
end $$;

create trigger orders_enqueue_delivery_event
  after insert or update of status, payment_confirmed_at, store_order_ref on public.orders
  for each row execute function public.enqueue_delivery_event();

-- 3) Admin confirms (or un-confirms) that the cash for a delivered order was received.
create function public.confirm_order_payment(p_order_id uuid, p_confirmed boolean, p_actor_name text default null)
returns public.orders
language plpgsql set search_path = public as $$
declare v_order public.orders;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'order not found'; end if;
  if p_confirmed and v_order.status <> 'delivered' then
    raise exception 'only delivered orders can be marked as paid';
  end if;
  update public.orders
     set payment_confirmed_at = case when p_confirmed then coalesce(payment_confirmed_at, now()) end,
         payment_confirmed_by = case when p_confirmed then coalesce(p_actor_name, 'admin') end
   where id = p_order_id
   returning * into v_order;
  return v_order;
end $$;

-- 4) Consumers read pending events in order and mark them delivered (idempotent on event_id).
create function public.claim_delivery_events(p_limit int default 50) returns jsonb
language plpgsql set search_path = public as $$
declare v jsonb;
begin
  with picked as (
    select id from public.delivery_events_outbox
     where dispatched_at is null order by id limit greatest(1, least(p_limit, 500))
     for update skip locked
  ), bumped as (
    update public.delivery_events_outbox o set attempts = o.attempts + 1
      from picked where o.id = picked.id
    returning o.id, o.event_id, o.event_type, o.snapshot
  )
  select coalesce(jsonb_agg(jsonb_build_object('seq', id, 'event_id', event_id, 'event_type', event_type,
                                               'snapshot', snapshot) order by id), '[]'::jsonb)
    into v from bumped;
  return v;
end $$;

create function public.mark_delivery_event(p_event_id uuid, p_error text default null) returns void
language sql set search_path = public as $$
  update public.delivery_events_outbox
     set dispatched_at = case when p_error is null then coalesce(dispatched_at, now()) else dispatched_at end,
         last_error = left(p_error, 500)
   where event_id = p_event_id
$$;

create function public.pending_delivery_events_for_order(p_order_id uuid) returns jsonb
language sql stable set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('seq', id, 'event_id', event_id, 'event_type', event_type,
                                               'snapshot', snapshot) order by id), '[]'::jsonb)
    from public.delivery_events_outbox where order_id = p_order_id and dispatched_at is null
$$;

-- 5) Same lock-down as the rest of the Delivery Manager: server-only access.
alter table public.delivery_events_outbox enable row level security;
revoke all on public.delivery_events_outbox from public, anon, authenticated;
revoke all on function public.confirm_order_payment(uuid, boolean, text) from public, anon, authenticated;
revoke all on function public.enqueue_delivery_event() from public, anon, authenticated;
revoke all on function public.claim_delivery_events(int) from public, anon, authenticated;
revoke all on function public.mark_delivery_event(uuid, text) from public, anon, authenticated;
revoke all on function public.pending_delivery_events_for_order(uuid) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, update on public.delivery_events_outbox to service_role;
    grant execute on function public.confirm_order_payment(uuid, boolean, text) to service_role;
    grant execute on function public.claim_delivery_events(int) to service_role;
    grant execute on function public.mark_delivery_event(uuid, text) to service_role;
    grant execute on function public.pending_delivery_events_for_order(uuid) to service_role;
  end if;
end $$;
