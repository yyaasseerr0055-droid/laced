import pg from "pg";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Db } from "../src/db";
import type { ShopifyApi } from "../src/shopify/admin";
import type { ShopifyOrderPayload } from "../src/shopify/mapOrder";
import { buildApp } from "../src/app";
import { hmacSha256, toBase64 } from "../src/crypto";
import type { Env } from "../src/env";

const PORT = 54331;
let counter = 0;

export async function freshDatabase() {
  const name = `t_${process.pid}_${Date.now()}_${counter++}`;
  const admin = new pg.Client({ host: "127.0.0.1", port: PORT, user: "postgres", password: "postgres", database: "postgres" });
  await admin.connect();
  await admin.query(`create database ${name} template laced_template`);
  await admin.end();
  const pool = new pg.Pool({ host: "127.0.0.1", port: PORT, user: "postgres", password: "postgres", database: name, max: 10 });
  // Run everything as Supabase's service_role (what the live apps use), not as superuser.
  pool.on("connect", (c) => { c.query("set role service_role"); });
  return { pool, db: new PgDb(pool), close: () => pool.end() };
}

/** Same calling convention as supabase-js .rpc(): named arguments, JSON for objects. */
export class PgDb implements Db {
  constructor(public pool: pg.Pool) {}
  async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    const keys = Object.keys(args);
    const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as r`;
    const vals = keys.map((k) => {
      const v = args[k];
      return v === null || v === undefined ? null : typeof v === "object" ? JSON.stringify(v) : v;
    });
    const res = await this.pool.query(sql, vals);
    return normalise(res.rows[0]?.r) as T;
  }
  async q(sql: string, vals: unknown[] = []) {
    return (await this.pool.query(sql, vals)).rows;
  }
}
// pg returns bigint columns inside jsonb as numbers already; plain bigint as strings.
function normalise(v: unknown) { return typeof v === "string" && /^-?\d+$/.test(v) ? Number(v) : v; }

export class FakeShopify implements ShopifyApi {
  created: { code: string; customerId: number; amountMinor: number; minSubtotalMinor: number; endsAt: string }[] = [];
  deleted: string[] = [];
  tiers: { customerId: number; value: { tier: string; free_shipping: boolean } }[] = [];
  orders = new Map<number, ShopifyOrderPayload>();
  failCreate = false;
  async createRedemptionDiscount(i: FakeShopify["created"][number]) {
    if (this.failCreate) throw new Error("Shopify down");
    this.created.push(i);
    return { id: `gid://shopify/DiscountCodeNode/${this.created.length}` };
  }
  async deleteDiscount(id: string) { this.deleted.push(id); }
  async findDiscountIdByCode() { return null; }
  async setCustomerTier(customerId: number, value: { tier: string; free_shipping: boolean }) { this.tiers.push({ customerId, value }); }
  hooks: string[] = [];
  async ensureWebhooks(uri: string, topics: string[]) {
    const created = topics.filter((t) => !this.hooks.includes(`${t}@${uri}`));
    this.hooks.push(...created.map((t) => `${t}@${uri}`));
    return { created, existing: [] };
  }
  past: ShopifyOrderPayload[] = [];
  async listOrders(sinceIso: string, after: string | null, pageSize = 50) {
    const list = this.past.filter((o) => String(o.created_at) >= sinceIso.slice(0, 10)).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
    const start = after ? Number(after) : 0;
    const end = start + Math.min(pageSize, 2); // tiny pages so paging is exercised
    return { orders: list.slice(start, end), nextCursor: end < list.length ? String(end) : null };
  }
  async fetchOrder(id: number) {
    const o = this.orders.get(id);
    if (!o) throw new Error("not found");
    return o;
  }
}

export class FakeWhatsApp {
  sent: { to: string; template: string; language: string; params: string[] }[] = [];
  fail: string | null = null;
  async send(to: string, template: string, language: string, params: string[]) {
    if (this.fail) { const e = new Error(this.fail) as Error & { retry?: boolean }; e.retry = false; throw e; }
    this.sent.push({ to, template, language, params });
    return { id: `msg-${this.sent.length}` };
  }
}

export const SECRET = "shpss_test_secret";
export const SHOP = "laced-test.myshopify.com";
export const CLIENT_ID = "client-123";

export const ENV: Env = {
  SUPABASE_URL: "http://localhost", SUPABASE_PUBLISHABLE_KEY: "pk", SHOPIFY_SHOP: SHOP, SHOPIFY_CLIENT_ID: CLIENT_ID,
  OWNER_EMAIL: "owner@laced.test", SHOPIFY_SHOP_ALIASES: "laced-alias.myshopify.com", SUPABASE_SERVICE_ROLE_KEY: "x", SHOPIFY_CLIENT_SECRET: SECRET,
  PROXY_CSRF_SECRET: "csrf-secret",
};

export const ADMINS: Record<string, { id: string; email: string }> = {
  "token-owner": { id: "00000000-0000-0000-0000-000000000001", email: "owner@laced.test" },
  "token-manager": { id: "00000000-0000-0000-0000-000000000002", email: "manager@laced.test" },
  "token-viewer": { id: "00000000-0000-0000-0000-000000000003", email: "viewer@laced.test" },
  "token-stranger": { id: "00000000-0000-0000-0000-000000000004", email: "stranger@laced.test" },
};

export function makeApp(db: Db, shopify: ShopifyApi | null, whatsapp: FakeWhatsApp | null = null) {
  const app = buildApp({ db, shopify, whatsapp, authAdmin: async (t) => ADMINS[t] ?? null });
  return { app, request: (path: string, init?: RequestInit) => app.request(path, init, ENV) };
}

let orderSeq = 5000;
let updatedSeq = 0;
export function shopifyOrder(o: {
  id?: number; customerId?: number | null; items: number; discount?: number; shipping?: number; gateway?: string;
  financial?: string; cancelled?: boolean; name?: string; codes?: { code: string; amount: number }[];
  taxesIncluded?: boolean; tax?: number;
  /** "fulfilled" = shipped; "delivered" = a fulfilment with shipment status delivered; "cancelled" = fulfilment cancelled */
  fulfilment?: "fulfilled" | "delivered" | "cancelled";
  createdAt?: string; phone?: string | null;
}): ShopifyOrderPayload {
  const id = o.id ?? orderSeq++;
  const egp = (n: number) => n.toFixed(2);
  const subtotal = o.items - (o.discount ?? 0);
  return {
    id, name: o.name ?? `#${id}`, created_at: o.createdAt ?? "2026-12-01T10:00:00Z",
    updated_at: new Date(Date.UTC(2026, 11, 1, 10, 0, updatedSeq++)).toISOString(),
    cancelled_at: o.cancelled ? "2026-12-02T10:00:00Z" : null,
    financial_status: o.financial ?? "pending", currency: "EGP", taxes_included: o.taxesIncluded ?? false,
    payment_gateway_names: [o.gateway ?? "Cash on Delivery (COD)"],
    total_line_items_price: egp(o.items), subtotal_price: egp(subtotal), current_subtotal_price: egp(subtotal),
    total_discounts: egp(o.discount ?? 0), current_total_tax: egp(o.tax ?? 0),
    total_shipping_price_set: { shop_money: { amount: egp(o.shipping ?? 0) } },
    shipping_lines: [], line_items: [{ gift_card: false, price: egp(o.items), quantity: 1, current_quantity: 1 }],
    discount_codes: (o.codes ?? []).map((c) => ({ code: c.code, amount: egp(c.amount), type: "fixed_amount" })),
    fulfillment_status: o.fulfilment && o.fulfilment !== "cancelled" ? "fulfilled" : null,
    fulfillments: o.fulfilment === undefined ? [] : [{
      status: o.fulfilment === "cancelled" ? "cancelled" : "success",
      shipment_status: o.fulfilment === "delivered" ? "delivered" : null,
    }],
    customer: o.customerId === null ? null : { id: o.customerId ?? 1001, email: "member@example.com", phone: o.phone === undefined ? "+201000000001" : o.phone, first_name: "Nour", last_name: "Adel" },
  };
}

let webhookSeq = 0;
export async function sendWebhook(request: ReturnType<typeof makeApp>["request"], topic: string, payload: unknown, eventId?: string, secret = SECRET) {
  const body = JSON.stringify(payload);
  const hmac = toBase64(await hmacSha256(secret, body));
  return request("/webhooks/shopify", {
    method: "POST", body,
    headers: { "Content-Type": "application/json", "X-Shopify-Hmac-Sha256": hmac, "X-Shopify-Topic": topic,
      "X-Shopify-Shop-Domain": SHOP, "X-Shopify-Event-Id": eventId ?? `evt-${webhookSeq++}-${Math.random()}` },
  });
}

export async function sessionToken(customerId: number, opts: { secret?: string; exp?: number; aud?: string; dest?: string } = {}) {
  const b64 = (s: string) => Buffer.from(s).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const h = b64(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const p = b64(JSON.stringify({
    iss: `https://${SHOP}`, dest: opts.dest ?? `https://${SHOP}`, aud: opts.aud ?? CLIENT_ID,
    sub: `gid://shopify/Customer/${customerId}`, exp: opts.exp ?? now + 300, nbf: now - 5, iat: now, jti: String(Math.random()),
  }));
  const sig = Buffer.from(await hmacSha256(opts.secret ?? SECRET, `${h}.${p}`)).toString("base64url");
  return `${h}.${p}.${sig}`;
}

/** Delivery Manager side (only to prove its data and rules are untouched): a real DM order + courier. */
export async function dmOrder(db: PgDb) {
  const [courier] = await db.q(`insert into public.couriers (name) values ('Courier') returning id`);
  const [order] = await db.q(
    `insert into public.orders (customer_name, customer_phone, address, cod_amount)
     values ('Nour', '01000000001', 'Zamalek', 5000) returning id, order_number`);
  await db.q(`select public.assign_order($1, $2, 'admin')`, [order.id, courier.id]);
  return { id: order.id as string, courierId: courier.id as string };
}
export async function dmStatus(db: PgDb, id: string, status: string, courierId?: string) {
  await db.q(`select public.change_order_status($1, $2, $3, $4, 'tester', null)`,
    [id, status, courierId ? "courier" : "admin", courierId ?? null]);
}

export function readMigration(name: string) {
  return readFileSync(join(__dirname, "../../supabase", name), "utf8");
}
