-- A courier may undo a "delivered" mark made by mistake (back to out_for_delivery) within 24 hours.
-- The undo is recorded in the order history and creates an alert for the admin. Admin can always correct any order.
create or replace function public.change_order_status(
  p_order_id uuid, p_new_status text, p_actor_type text, p_actor_id uuid default null,
  p_actor_name text default null, p_reason_id uuid default null, p_note text default null, p_new_date date default null
) returns public.orders
language plpgsql set search_path to 'public'
as $function$
declare
  v_order public.orders;
  v_old_status text;
  v_reason_kind text;
  v_delivered_at timestamptz;
begin
  if p_actor_type not in ('admin', 'courier') then
    raise exception 'actor_type must be admin or courier';
  end if;
  if p_new_status not in ('new', 'assigned', 'out_for_delivery', 'delivered',
                          'postponed', 'returned', 'failed', 'unavailable') then
    raise exception 'invalid status: %', p_new_status;
  end if;

  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'order not found';
  end if;
  v_old_status := v_order.status;

  if p_actor_type = 'courier' then
    if p_actor_id is null or v_order.courier_id is distinct from p_actor_id then
      raise exception 'this order is not assigned to this courier';
    end if;
    if v_old_status in ('delivered', 'returned', 'failed', 'unavailable') then
      select max(created_at) into v_delivered_at from public.order_history
       where order_id = p_order_id and new_status = 'delivered';
      if not (v_old_status = 'delivered' and p_new_status = 'out_for_delivery'
              and v_delivered_at is not null and v_delivered_at > now() - interval '24 hours') then
        raise exception 'this order is already closed';
      end if;
    end if;
    if p_new_status not in ('out_for_delivery', 'delivered', 'postponed',
                            'returned', 'failed', 'unavailable') then
      raise exception 'courier cannot set this status';
    end if;
  end if;

  if p_new_status in ('returned', 'failed') then
    if p_reason_id is null then
      raise exception 'a reason is required for %', p_new_status;
    end if;
    select kind into v_reason_kind from public.reasons where id = p_reason_id;
    if v_reason_kind is distinct from p_new_status then
      raise exception 'the reason does not match the status';
    end if;
  end if;

  if p_new_status = 'postponed' and p_new_date is null then
    raise exception 'a new date is required to postpone an order';
  end if;

  if p_new_status not in ('new', 'unavailable') and v_order.courier_id is null then
    raise exception 'assign a courier first';
  end if;

  update public.orders
     set status = p_new_status,
         status_reason_id = case when p_new_status in ('returned', 'failed')
                                 then p_reason_id else null end,
         delivery_date = case
           when p_new_status = 'delivered'
             then (now() at time zone 'Africa/Cairo')::date
           when p_new_status = 'postponed' then p_new_date
           else coalesce(p_new_date, delivery_date) end
   where id = p_order_id
   returning * into v_order;

  insert into public.order_history
    (order_id, event, old_status, new_status, reason_id, new_delivery_date,
     note, actor_type, actor_id, actor_name)
  values
    (p_order_id, 'status_changed', v_old_status, p_new_status, v_order.status_reason_id,
     case when p_new_status = 'postponed' then p_new_date end,
     p_note, p_actor_type, p_actor_id, p_actor_name);

  if p_actor_type = 'courier' then
    insert into public.alerts (order_id, courier_id, old_status, new_status, reason_id, note)
    values (p_order_id, p_actor_id, v_old_status, p_new_status, v_order.status_reason_id, p_note);
  end if;

  return v_order;
end $function$;
