# LACED MEMBERS CLUB — MVP

Cashback wallet ("LACED Cash", real EGP store credit), lifetime tiers, redemption codes, free shipping
for Platinum/Black, customer dashboard, and admin panel — integrated with Shopify only.

> **Separate from the Delivery Manager (Dec 2026).** The Members Club does not read, write or call the
> Delivery Manager in any way. Migration `010_detach_delivery_manager.sql` removed the old bridge
> (trigger + outbox + extra columns on `orders`), the DM app code changes were reverted, and
> `/hooks/delivery` no longer exists. The two apps only share the Supabase project (separate `loyalty_*` tables).
>
> **Delivery now comes from Shopify** (`011_shopify_delivery.sql`, `mapOrder.deliveryStatus`):
> - Cash on delivery: order **fulfilled** in Shopify **and marked paid** (when the cash is collected) → delivered + paid → cashback.
> - Any order: a fulfilment whose shipment status is **delivered** → delivered.
> - Prepaid orders that are only fulfilled (shipped) wait for "delivered".
> - Admin panel → Order lookup → Manual confirmation can still set delivery/payment by hand; Shopify never overrides it.
>
> Sections below that mention the Delivery Manager, `LOYALTY_*`, `DELIVERY_HOOK_SECRET` or the outbox are historical.

> Nothing here is deployed. No migration has been run against production. This is on the
> `feature/members-club` branch, not `main`.

---

## 1. Architecture

```
 Shopify store ──webhooks (HMAC)──▶ ┌──────────────────────────────┐
   │  orders/create|updated|paid|   │  members-club Worker          │
   │  cancelled, refunds/create,    │  (Cloudflare, new, separate)  │
   │  customers/*                   │                               │
   │                                │  /webhooks/shopify            │
   │◀── Admin GraphQL 2026-10 ──────│  /hooks/delivery   (signed)   │
   │   (discount codes, metafield)  │  /api/customer/*   (session   │
   │                                │                     token)    │
 Customer accounts extension ──────▶│  /proxy/*  (app-proxy sig.)   │
 Storefront /apps/members ─────────▶│  /admin + /admin/api (roles)  │
                                    │  cron */5: outbox, credits,   │
                                    │  code expiry, tier sync       │
                                    └──────────────┬───────────────┘
                                                   │ service role, SQL functions only
                                    ┌──────────────▼───────────────┐
 Delivery Manager (existing app) ──▶│ Supabase Postgres             │
   status change / cash confirmed   │  orders (+2 nullable columns) │
   → trigger writes outbox row      │  delivery_events_outbox (new) │
   → optional signed push ─────────▶│  loyalty_* (new, 11 tables)   │
                                    └───────────────────────────────┘
```

**Key design decisions**

| Decision | Why |
|---|---|
| Separate Worker (`members-club/`), not inside the Delivery Manager | The Delivery Manager is a generic "Delivery OS"; keeping LACED loyalty out of it means zero risk to courier workflows. Its own deploy, own rollback. |
| All money logic in Postgres functions (`loyalty_*`) | Row locks + unique keys give real concurrency safety and idempotency in one transaction. |
| Immutable ledger is the source of truth | `loyalty_ledger` blocks UPDATE/DELETE. `ledger_balance_minor` is a trigger-maintained cache; `loyalty_reconcile()` proves they match. |
| State-based engine (`loyalty_evaluate_order`) | Computes what an order's cashback *should* be and posts only the difference. Duplicate webhooks, retries or out-of-order events cannot double-pay. |
| Transactional outbox for delivery events | A database trigger records each delivery/cash change in the same transaction as the change. The Worker also pulls the outbox every 5 minutes, so an event is never lost even if a push fails. |
| Integer piastres + basis points everywhere | No floating point in money. Cashback rounds down to the piastre. |

---

## 2. Files created / modified

**New**
- `supabase/migrations/007_members_club_core.sql` — loyalty schema, engine, wallet, redemption, admin functions, RLS
- `supabase/migrations/008_delivery_events_outbox.sql` — DM bridge: `orders.store_order_ref`, `orders.payment_confirmed_at/_by`, outbox, `confirm_order_payment()`
- `supabase/rollback/007_…down.sql`, `supabase/rollback/008_…down.sql`
- `members-club/` — the Worker (`src/`), tests (`test/`), Shopify app (`shopify-app/`)
- `src/lib/deliveryEvents.ts` (DM) — optional signed push to the Worker

**Modified (Delivery Manager — additive, all gated behind `LOYALTY_BRIDGE=on`)**
- `src/components/OrderForm.tsx` — optional "Online store order #" field (hidden unless the bridge is on)
- `src/app/admin/orders/actions.ts` — saves that field; new `confirmPayment` action; pushes events after changes
- `src/app/admin/orders/[id]/page.tsx` — "Cash collection" row with **Confirm cash received**
- `src/app/c/[token]/actions.ts` — pushes events after a courier status change (non-blocking, `after()`)
- `src/lib/orders.ts`, `src/lib/orderLabels.ts`, `src/lib/i18n.ts` (Arabic + English), `src/app/admin/orders/[id]/edit/page.tsx`
- `tsconfig.json`, `eslint.config.mjs` — exclude `members-club/`

Existing status rules, history, courier PIN/links and the `change_order_status` function are unchanged.

---

## 3. Business rules as implemented

- **Cashback** = eligible net merchandise × tier rate locked **when the order is placed**.
  Eligible = Shopify `current_subtotal_price` (after discounts, edits, refunds; shipping is never part of it)
  − gift-card lines − VAT included in prices (setting, default on). LACED Cash used on the order is a discount, so cashback is earned on what was actually paid.
- **Credited only when** linked delivery is `delivered` in the Delivery Manager **and** payment is confirmed
  (DM "Confirm cash received", Shopify `paid`, or admin) **and** not cancelled/failed/returned. Optional hold days (default 0).
- **Reversals**: refunds, cancellations, returns, or a courier undoing "delivered" automatically post the exact negative difference.
  Balances may go negative if cashback was already spent; redemptions are blocked until positive again.
- **Tiers**: lifetime eligible spending; automatic upgrades; never downgrade for time.
  **Refund policy (documented):** a refund lowers lifetime spending but **never silently lowers the tier**.
  If spending drops below the current tier's threshold, the member is flagged `tier_review_required` and logged; an owner decides in the admin panel.
- **Redemption**: whole EGP, min EGP 100, ≤ available balance, one open code per member. The amount is **reserved** (not deducted).
  The Shopify code is single-use, locked to the customer, can't combine with promo codes (can combine with free shipping),
  and requires an order subtotal ≥ 10 × the amount (this is how the 10% cap is enforced at checkout).
  The wallet is **deducted only when Shopify's order webhook shows the code used**. Expired/cancelled codes are released and deleted in Shopify. A cancelled order gives the LACED Cash back.
- **Free shipping**: the Worker writes an app-owned customer metafield (`$app:membership`) only it can change; a Shopify Discount Function gives 100% off shipping when `free_shipping: true`.
  Customers see "Free shipping — active" **only after** the owner ticks "Free shipping is live at checkout" (no false claims).

---

## 4. Test results (actually run)

`cd members-club && npm test` — real PostgreSQL 18 (embedded), with Delivery Manager migrations 001–006 applied first, then 007–008.

```
Test Files  2 passed (2)
     Tests  51 passed (51)
```

All 23 required scenarios are covered (numbered in `test/loyalty.test.ts`), plus: overlapping-transaction locking (20b, verified to **fail** when the row lock is removed),
stale/out-of-order events, signed delivery push, Shopify refusing a code, cancelled-order restore, app-proxy tampering + CSRF, admin role matrix, append-only ledger,
ledger reconciliation, guest checkout, delivery-before-order matching, migration rollback + re-apply with DM data intact.
Mutation checks were run on the payment rule and the redemption lock to confirm the tests catch those bugs.

Also verified: `next build` ✅, `eslint` ✅, `npm run cf:build` (OpenNext) ✅ for the Delivery Manager; `tsc` ✅ and `wrangler deploy --dry-run` ✅ for the Worker.

---

## 5. Status matrix

| Area | Status |
|---|---|
| DB schema, engine, ledger, tiers, redemption, RLS, audit | **Implemented and tested** (real Postgres) |
| Webhook HMAC, session-token JWT, app-proxy signature, delivery signature, CSRF | **Implemented and tested** |
| Webhook routing, delivery bridge (trigger → outbox → Worker), cron jobs | **Implemented and tested** (Shopify API mocked) |
| Admin API role checks | **Implemented and tested** |
| Shopify Admin GraphQL calls (discount create/delete, metafield, order fetch, token) | **Implemented, not tested against a live store** — needs credentials |
| Storefront dashboard `/apps/members` | **Implemented**; rendered with sample data; not yet tested inside the live theme |
| Admin panel UI | **Implemented, not tested in a browser against live data** |
| Customer-account UI extension | **Implemented, not built/tested** — requires Shopify CLI + the store's new customer accounts |
| Free-shipping Discount Function | Logic **unit-tested**; WASM build/activation **requires Shopify CLI** |
| Delivery Manager changes | **Builds**; behaviour inert until `LOYALTY_BRIDGE=on` |
| Referrals, missions, achievements, ambassadors, drops | **Not implemented** (out of MVP scope) |

---

## 6. Deployment — exact steps (in this order)

### Step 1 — Database (Supabase)
1. Supabase → **Database → Backups**: confirm a recent backup exists.
2. SQL Editor → paste and run `supabase/migrations/007_members_club_core.sql`.
3. SQL Editor → paste and run `supabase/migrations/008_delivery_events_outbox.sql`.
   Both are additive: new tables/functions, two nullable columns + one trigger on `orders`.
4. Check: `select * from loyalty_tiers;` shows 4 tiers. `select public.loyalty_reconcile();` returns `[]`.

### Step 2 — Shopify app (Dev Dashboard; legacy admin custom apps can't be created since 1 Jan 2026)
1. Shopify **Dev Dashboard** → Create app → "LACED Members Club" (same organization as the store, so the client-credentials grant works).
2. Copy the **Client ID** and **Client secret**.
3. **Protected customer data**: request access to customer data (name, email, phone) for the "loyalty" use.
   Orders/customers webhooks and the `sub` claim depend on it.
4. Install the app on the store.

### Step 3 — Worker (Cloudflare)
```bash
cd members-club && npm install
# edit wrangler.jsonc vars: SUPABASE_PUBLISHABLE_KEY, SHOPIFY_SHOP, SHOPIFY_CLIENT_ID
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY
npx wrangler secret put SHOPIFY_CLIENT_SECRET
npx wrangler secret put DELIVERY_HOOK_SECRET   # long random string, also used in the DM
npx wrangler secret put PROXY_CSRF_SECRET      # long random string
npx wrangler deploy
```
Note the Worker URL (e.g. `laced-members-club.<account>.workers.dev`). Check `https://…/health` returns `{"ok":true}`.

### Step 4 — Shopify config, webhooks, proxy, extensions
1. In `shopify-app/shopify.app.toml`: replace `REPLACE_WITH_CLIENT_ID` and `REPLACE_WITH_WORKER_HOST`.
   In `extensions/members-dashboard/src/config.js`: set `API_BASE`.
2. `cd shopify-app && npm install && npx shopify app config link && npx shopify app deploy`
   This registers the **webhooks** (topics listed in the toml), the **app proxy** (`/apps/members`), the customer-account extension and the discount function.
3. **Customer accounts**: if the store uses *new* customer accounts, Online Store → Customer accounts → customize → add the "My LACED Membership" page to the menu.
   If it uses *legacy* accounts, the extension won't appear; use `/apps/members` instead (add it to the header menu and the account template).
4. **Free shipping**: create the automatic discount that runs the function (Shopify admin → Discounts → Create → "LACED members free shipping", or GraphQL `discountAutomaticAppCreate` with `discountClasses: [SHIPPING]`, combinable with order discounts).
   Test with a Platinum test customer, **then** tick "Free shipping is live at checkout" in the admin panel.

### Step 5 — (removed) Delivery Manager
Nothing to do. The Members Club is independent of the Delivery Manager; do not set any `LOYALTY_*` variables on the `laced` Worker.

### Step 6 — Admin access
Open `https://<worker-host>/admin`, sign in with the same email/password as the Delivery Manager admin (`OWNER_EMAIL` is always owner).
Add other staff under Programme settings → Admins (viewer / manager / owner). They need a Supabase Auth user (Supabase → Authentication → Add user).

### Step 7 — Go-live check (with one real or test order)
Place an order → it appears in Order lookup as *pending* → enter its Shopify number on the DM order → courier marks Delivered → admin taps **Confirm cash received** → cashback appears in the member's wallet within seconds (or ≤5 minutes via the scheduled sweep).

---

## 7. Environment variables

| Name | Where | Secret? | Purpose |
|---|---|---|---|
| `SUPABASE_URL` | Worker var | no | Database URL |
| `SUPABASE_PUBLISHABLE_KEY` | Worker var | no | Admin login page only |
| `SUPABASE_SERVICE_ROLE_KEY` | Worker secret | **yes** | Server-only DB access |
| `SHOPIFY_SHOP` | Worker var | no | `your-store.myshopify.com` |
| `SHOPIFY_CLIENT_ID` | Worker var | no | Session-token audience, token grant |
| `SHOPIFY_CLIENT_SECRET` | Worker secret | **yes** | Webhook/proxy/session-token verification, token grant |
| `SHOPIFY_ADMIN_TOKEN` | Worker secret | **yes** | Optional, only for an existing legacy custom app |
| `DELIVERY_HOOK_SECRET` | Worker secret | **yes** | Verifies DM pushes |
| `PROXY_CSRF_SECRET` | Worker secret | **yes** | Protects storefront redeem/cancel |
| `OWNER_EMAIL` | Worker var | no | Always owner in the admin panel |
| `LOYALTY_BRIDGE` | DM var | no | `on` enables the store-order field, cash confirmation, pushes |
| `LOYALTY_HOOK_URL` | DM var | no | Worker `/hooks/delivery` URL |
| `LOYALTY_HOOK_SECRET` | DM secret | **yes** | Same as `DELIVERY_HOOK_SECRET` |

---

## 8. Security

- Every Shopify webhook is HMAC-verified on the raw body; app-proxy requests are signature + timestamp (5 min) verified; customer-account calls require a valid HS256 session token with the right audience and shop.
- The customer id **always** comes from a verified signature/token, never from the request body. Balances, tiers, rates and amounts are never accepted from the client.
- Storefront POSTs need a short-lived HMAC CSRF token bound to the customer.
- DM → Worker pushes are HMAC-signed with a timestamp (5 min window) and deduplicated by event id; stale sequence numbers are ignored.
- Replay protection: `loyalty_events (source, external_event_id)` unique; engine is idempotent regardless.
- RLS enabled on all new tables with no public policies; all functions revoked from `anon`/`authenticated`. Only the service role (server) can call them.
- Admin: Supabase login + role table; owner-only for settings, tier changes, suspensions, admin roles; manager for adjustments/confirmations. Every sensitive change requires a reason and is written to an append-only audit log with actor and timestamp.
- Rate limiting: Cloudflare rate-limit binding, 60 req/min per customer/admin.
- Secrets live in Cloudflare secrets only; Admin API credentials never reach a browser.

## 9. Known limitations

- **Order ↔ delivery link is manual**: the DM creates orders by hand / Quick Add, with no Shopify id. Staff must type the Shopify order number in the new field (or link it in "Unmatched deliveries"). Orders delivered outside the DM can be confirmed manually in Order lookup (manager, reason required, audited).
- **COD cash confirmation is an extra admin tap per order** (or Shopify "mark as paid"). This is deliberate: delivered ≠ paid.
- **Guest checkouts** (no Shopify customer) don't earn.
- Customer-account extension styling is limited to Shopify's components (no custom fonts/colours); the fully branded experience is the `/apps/members` storefront page.
- The Shopify GraphQL field names were checked against the 2026-10 docs but not exercised against your store.
- The rate shown as "pending" uses the rate locked at order time; if the programme rates change, only new orders get the new rate.
- `customers/data_request` is recorded but must be answered manually.

## 10. Rollback

- **Worker**: `npx wrangler rollback` (or delete the Worker). The store is unaffected except codes/metafields already created.
- **Delivery Manager**: set `LOYALTY_BRIDGE` to anything but `on` → instantly inert. Or revert the merge commit.
- **Database**: run `supabase/rollback/008_…down.sql`, then `007_…down.sql` (007's rollback **deletes all loyalty data**; export first).
  The two new `orders` columns are kept by default (commented lines to drop them).
- **Shopify**: uninstall the app (removes webhooks, proxy, extension, function); delete any remaining `LC-…` discount codes.
