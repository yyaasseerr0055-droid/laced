-- Rollback for 008. Removes the bridge only. The two columns on orders are kept by default because
-- they may contain data; uncomment the last block ONLY if you are sure you want to drop that data.
begin;
drop trigger if exists orders_enqueue_delivery_event on public.orders;
drop function if exists public.enqueue_delivery_event();
drop function if exists public.confirm_order_payment(uuid, boolean, text);
drop function if exists public.claim_delivery_events(int);
drop function if exists public.mark_delivery_event(uuid, text);
drop function if exists public.pending_delivery_events_for_order(uuid);
drop table if exists public.delivery_events_outbox;
-- alter table public.orders drop column if exists store_order_ref,
--   drop column if exists payment_confirmed_at, drop column if exists payment_confirmed_by;
commit;
