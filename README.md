# Delivery OS

Order and courier management. Arabic (default) and English, mobile-first, installable as an app (PWA).

- **Admin**: dashboard, orders, couriers, alerts, areas, Quick Add Order (paste text or screenshots, AI reads it, you confirm).
- **Couriers**: personal link + 4-digit PIN, no accounts.
- **Stack**: Next.js, Supabase (database, auth, private image storage), Cloudflare Workers (+ Workers AI for Quick Add).

## Settings (Cloudflare)
`SUPABASE_URL`, `ADMIN_EMAIL` (plain), `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (secrets).
Workers AI needs no key: it is the `AI` binding in `wrangler.jsonc`.

## Database
Migrations in `supabase/migrations` (001–005). 005 adds product description/variation/image, second phone, delivery instructions and the private `order-images` bucket.

## Deploy
Push to `main`; Cloudflare Workers Builds runs `npm run cf:build` then `npx wrangler deploy`.
