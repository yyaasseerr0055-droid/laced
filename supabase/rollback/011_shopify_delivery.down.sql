-- Rollback for 011: puts back the 009 version of loyalty_apply_order_snapshot and the old constraint.
-- Run 009_members_club_ux.sql again after this (it is idempotent: create or replace).
update public.loyalty_orders set delivery_source = 'admin' where delivery_source = 'shopify';
alter table public.loyalty_orders drop constraint if exists loyalty_orders_delivery_source_check;
alter table public.loyalty_orders add constraint loyalty_orders_delivery_source_check
  check (delivery_source in ('delivery_manager', 'admin'));
