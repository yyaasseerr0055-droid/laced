-- Make orders generic (any business, any product). Additive only: nothing is removed or rewritten.

-- Items: description, free-text variation (size, color, anything) and an optional photo
alter table public.order_items
  add column if not exists description text,
  add column if not exists variation text,
  add column if not exists image_path text;

-- Orders: a second phone and delivery instructions for the courier
alter table public.orders
  add column if not exists additional_phone text,
  add column if not exists delivery_instructions text;

-- Private bucket for product photos (nobody can read it with public keys;
-- the app serves photos only to the admin and to the courier the order belongs to)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('order-images', 'order-images', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
