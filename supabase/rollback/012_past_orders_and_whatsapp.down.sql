-- Rollback for 012. Removes past-order imports and WhatsApp messages.
-- WARNING: past-order LACED Cash that was already credited stays in the ledger (it is append-only);
-- the "historical" flag and expiry tracking are removed, so it would no longer expire.
begin;
drop trigger if exists loyalty_ledger_after_insert_notify on public.loyalty_ledger;
drop function if exists public.loyalty_ledger_notify();
drop table if exists public.loyalty_notifications, public.loyalty_import_runs, public.loyalty_import_orders;
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('loyalty_notify', 'loyalty_notifications_claim',
              'loyalty_notification_done', 'loyalty_admin_notifications', 'loyalty_import_stage', 'loyalty_import_candidates',
              'loyalty_import_preview', 'loyalty_import_overview', 'loyalty_import_start', 'loyalty_import_apply',
              'loyalty_expiring', 'loyalty_expire_imports', 'loyalty_import_queue_welcome') loop
    execute format('drop function if exists %s', f.sig);
  end loop;
end $$;
commit;
-- Then run 011_shopify_delivery.sql and the loyalty_wallet function from 007 again to restore the previous versions.
