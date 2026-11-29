-- Courier PIN protection: lock a courier link for 15 minutes after 5 wrong PINs
alter table public.couriers
  add column if not exists pin_failed_count int not null default 0,
  add column if not exists pin_locked_until timestamptz;
