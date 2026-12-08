-- LACED Members Club is fully separate from the Delivery Manager.
-- Removes the bridge added in 008 (trigger + outbox on public.orders, payment columns).
-- On production these objects were verified empty before removal; nothing else in public.orders is touched.
drop trigger if exists orders_enqueue_delivery_event on public.orders;
drop function if exists public.enqueue_delivery_event();
drop function if exists public.confirm_order_payment(uuid, boolean, text);
drop function if exists public.claim_delivery_events(int);
drop function if exists public.mark_delivery_event(uuid, text);
drop function if exists public.pending_delivery_events_for_order(uuid);
drop table if exists public.delivery_events_outbox;
alter table public.orders drop column if exists store_order_ref,
  drop column if exists payment_confirmed_at, drop column if exists payment_confirmed_by;
