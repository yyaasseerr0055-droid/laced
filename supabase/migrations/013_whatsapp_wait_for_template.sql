-- WhatsApp: a message whose template is still waiting for Meta's approval is kept and retried
-- every 30 minutes (it is still skipped once too old: 24 h for order messages, 7 days for others).
create or replace function public.loyalty_notification_done(p_id bigint, p_status text, p_provider_id text, p_to text, p_error text)
returns void language plpgsql set search_path = public as $$
begin
  if p_status not in ('sent', 'failed', 'skipped', 'retry', 'wait') then raise exception 'bad status'; end if;
  update public.loyalty_notifications set
    status = case when p_status = 'wait' then 'pending'
                  when p_status = 'retry' then (case when attempts >= 5 then 'failed' else 'pending' end)
                  else p_status end,
    attempts = case when p_status = 'wait' then greatest(0, attempts - 1) else attempts end,
    not_before = case when p_status = 'wait' then now() + interval '30 minutes'
                      when p_status = 'retry' then now() + make_interval(mins => 5 * attempts) else not_before end,
    provider_message_id = coalesce(p_provider_id, provider_message_id),
    sent_to = coalesce(p_to, sent_to),
    last_error = p_error,
    sent_at = case when p_status = 'sent' then now() else sent_at end,
    updated_at = now()
  where id = p_id;
end $$;
revoke all on function public.loyalty_notification_done(bigint, text, text, text, text) from public, anon, authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on function public.loyalty_notification_done(bigint, text, text, text, text) to service_role;
  end if;
end $$;
-- Messages that failed only because the template was not approved yet go back in the queue.
update public.loyalty_notifications set status = 'pending', attempts = 0, not_before = now()
 where status = 'failed' and (last_error ilike '%status: PENDING%' or last_error ilike '%template not found%');
