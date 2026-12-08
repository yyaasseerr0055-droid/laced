-- Rollback for 007. WARNING: this deletes all LACED Members Club data (wallets, ledger, tiers).
-- Export the loyalty_* tables first (Supabase → Table editor → Export) if anything has been issued.
-- Nothing outside the loyalty_* objects is touched.
begin;
do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname like 'loyalty\_%' loop
    execute format('drop function if exists %s cascade', f.sig);
  end loop;
end $$;
drop table if exists public.loyalty_audit_logs, public.loyalty_tier_history, public.loyalty_ledger,
  public.loyalty_redemptions, public.loyalty_dm_orders, public.loyalty_events, public.loyalty_orders,
  public.loyalty_accounts, public.loyalty_settings, public.loyalty_tiers, public.loyalty_admins,
  public.loyalty_notifications, public.loyalty_import_runs, public.loyalty_import_orders cascade;
commit;
