import { Hono, type Context } from "hono";
import type { Db } from "./db";
import type { Env } from "./env";
import type { ShopifyApi } from "./shopify/admin";
import { verifyAppProxy, verifySessionToken, verifyWebhook } from "./shopify/verify";
import { hmacSha256, safeEqual, toHex } from "./crypto";
import { cancelRedemption, createRedemption, importFetchPage, processShopifyWebhook, sendNotifications, type Deps } from "./services";
import { LANGUAGE, TEMPLATES, type WhatsAppSender } from "./whatsapp";
import { dashboardLiquid, type PublicProgram } from "./ui/dashboard";
import { adminHtml } from "./ui/admin";
import { makeMemberToken, verifyMemberToken, waNumber, walletMessage } from "./memberLink";

export type AppDeps = {
  db: Db;
  shopify: ShopifyApi | null;
  authAdmin: (jwt: string) => Promise<{ id: string; email: string } | null>;
  now?: () => number; // ms
  log?: (msg: string, extra?: unknown) => void;
  missing?: string[]; // names of settings that are not configured yet (no values)
  whatsapp?: WhatsAppSender | null;
};

type Role = "owner" | "manager" | "viewer";

/** A store can have more than one .myshopify.com name; accept all configured ones. */
export function shopNames(env: Env): string[] {
  return [env.SHOPIFY_SHOP, ...(env.SHOPIFY_SHOP_ALIASES ?? "").split(",")]
    .map((s) => s.trim().toLowerCase()).filter(Boolean);
}
const RANK: Record<Role, number> = { viewer: 1, manager: 2, owner: 3 };

type HonoEnv = { Bindings: Env; Variables: { customerId: number; admin: { id: string; email: string; role: Role } } };

const json = (c: Context, body: unknown, status = 200) =>
  c.json(body as object, status as 200, { "Cache-Control": "no-store" });

export function buildApp(deps: AppDeps) {
  const app = new Hono<HonoEnv>();
  const now = () => (deps.now ? deps.now() : Date.now());
  const svc: Deps = { db: deps.db, shopify: deps.shopify, log: deps.log, whatsapp: deps.whatsapp ?? null };
  const notifyDeps = (c: Context<HonoEnv>): Deps => ({
    ...svc, linkSecret: c.env.PROXY_CSRF_SECRET, storeUrl: c.env.PUBLIC_STORE_URL || `https://${c.env.SHOPIFY_SHOP}`,
  });
  /** Send new WhatsApp messages right away (after the response); the cron is the safety net. */
  const sendSoon = (c: Context<HonoEnv>) => {
    if (!deps.whatsapp) return;
    let ctx: ExecutionContext | undefined;
    try { ctx = c.executionCtx as ExecutionContext; } catch { return; }
    ctx.waitUntil(sendNotifications(notifyDeps(c), 10).catch((e) => deps.log?.("whatsapp_send_failed", String(e))));
  };

  async function limited(c: Context<HonoEnv>, key: string): Promise<boolean> {
    const rl = c.env?.RATE_LIMITER;
    if (!rl) return false;
    try { return !(await rl.limit({ key })).success; } catch { return false; }
  }

  app.onError((err, c) => {
    deps.log?.("unhandled_error", String(err?.message ?? err));
    return json(c, { error: "server_error" }, 500);
  });

  app.get("/health", (c) => json(c, deps.missing?.length ? { ok: false, missing: deps.missing } : { ok: true }));

  // ------------------------------------------------------------------ Shopify webhooks
  app.post("/webhooks/shopify", async (c) => {
    const raw = await c.req.arrayBuffer();
    if (!(await verifyWebhook(raw, c.req.header("x-shopify-hmac-sha256") ?? null, c.env.SHOPIFY_CLIENT_SECRET))) {
      return json(c, { error: "invalid_signature" }, 401);
    }
    const shop = c.req.header("x-shopify-shop-domain");
    if (shop && !shopNames(c.env).includes(shop.toLowerCase())) return json(c, { error: "unknown_shop" }, 401);
    const topic = c.req.header("x-shopify-topic") ?? "";
    const eventId = c.req.header("x-shopify-event-id") ?? c.req.header("x-shopify-webhook-id") ?? "";
    if (!topic || !eventId) return json(c, { error: "missing_headers" }, 400);
    let payload: Record<string, unknown>;
    try { payload = JSON.parse(new TextDecoder().decode(raw)); } catch { return json(c, { error: "bad_json" }, 400); }
    try {
      const r = await processShopifyWebhook(svc, topic, eventId, payload);
      sendSoon(c);
      return json(c, { ok: true, status: r.status });
    } catch (e) {
      deps.log?.("webhook_failed", { topic, eventId, error: String((e as Error).message) });
      return json(c, { error: "processing_failed" }, 500); // Shopify retries
    }
  });

  // ------------------------------------------------------------------ Customer API (customer account extension)
  const customerApi = new Hono<HonoEnv>();
  customerApi.use("*", async (c, next) => {
    c.header("Access-Control-Allow-Origin", "*"); // bearer tokens only, no cookies
    c.header("Access-Control-Allow-Headers", "Authorization, Content-Type");
    c.header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    if (c.req.method === "OPTIONS") return c.body(null, 204);
    const auth = c.req.header("authorization") ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
    const v = token ? await verifySessionToken(token, {
      secret: c.env.SHOPIFY_CLIENT_SECRET, clientId: c.env.SHOPIFY_CLIENT_ID, shop: shopNames(c.env),
      nowSeconds: Math.floor(now() / 1000),
    }) : null;
    if (!v) return json(c, { error: "unauthorized" }, 401);
    if (await limited(c, `cust:${v.customerId}`)) return json(c, { error: "rate_limited" }, 429);
    c.set("customerId", v.customerId);
    await next();
  });
  customerApi.get("/wallet", async (c) => json(c, await deps.db.rpc("loyalty_wallet", { p_customer_id: c.get("customerId") })));
  customerApi.post("/redemptions", async (c) => {
    const b = await c.req.json().catch(() => ({})) as { amount_minor?: unknown; idempotency_key?: unknown };
    const r = await createRedemption(svc, c.get("customerId"), Number(b.amount_minor), String(b.idempotency_key ?? crypto.randomUUID()));
    return json(c, r, r.ok ? 200 : 422);
  });
  customerApi.delete("/redemptions/:code", async (c) =>
    json(c, await cancelRedemption(svc, c.get("customerId"), c.req.param("code"))));
  app.route("/api/customer", customerApi);

  // ------------------------------------------------------------------ Storefront page via Shopify app proxy
  // Shopify forwards /apps/members/* to /proxy/* with a signed query string.
  const proxy = new Hono<HonoEnv>();
  async function csrfFor(secret: string, customerId: number, exp: number) {
    return toHex(await hmacSha256(secret, `csrf.${customerId}.${exp}`));
  }
  proxy.use("*", async (c, next) => {
    const v = await verifyAppProxy(new URL(c.req.url), c.env.SHOPIFY_CLIENT_SECRET, Math.floor(now() / 1000));
    if (!v.ok || (v.shop && !shopNames(c.env).includes(v.shop.toLowerCase()))) return c.text("Invalid signature", 401);
    let customerId = v.customerId;
    if (customerId === null) {
      // Personal WhatsApp link (?t=...) opens the wallet without signing in.
      customerId = await verifyMemberToken(c.env.PROXY_CSRF_SECRET, new URL(c.req.url).searchParams.get("t"), Math.floor(now() / 1000));
    }
    if (customerId === null) {
      if (c.req.method === "GET" && !c.req.path.includes("/api/")) {
        const program = await deps.db.rpc<PublicProgram>("loyalty_public_program").catch(() => null);
        return c.body(dashboardLiquid({ loggedIn: false, program }), 200, { "Content-Type": "application/liquid", "Cache-Control": "no-store" });
      }
      return json(c, { error: "login_required" }, 401);
    }
    if (await limited(c, `cust:${customerId}`)) return json(c, { error: "rate_limited" }, 429);
    c.set("customerId", customerId);
    await next();
  });
  const memberPage = async (c: Context<HonoEnv>) => {
    const exp = Math.floor(now() / 1000) + 3600;
    const token = `${exp}.${await csrfFor(c.env.PROXY_CSRF_SECRET, c.get("customerId"), exp)}`;
    const program = await deps.db.rpc<PublicProgram>("loyalty_public_program").catch(() => null);
    return c.body(dashboardLiquid({ loggedIn: true, csrf: token, program }), 200, {
      "Content-Type": "application/liquid", "Cache-Control": "no-store",
    });
  };
  proxy.get("/", memberPage);
  proxy.get("/api/wallet", async (c) => json(c, await deps.db.rpc("loyalty_wallet", { p_customer_id: c.get("customerId") })));
  async function checkCsrf(c: Context<HonoEnv>, token: unknown) {
    const [exp, sig] = String(token ?? "").split(".");
    if (!exp || !sig || Number(exp) < now() / 1000) return false;
    return safeEqual(await csrfFor(c.env.PROXY_CSRF_SECRET, c.get("customerId"), Number(exp)), sig);
  }
  proxy.post("/api/redeem", async (c) => {
    const b = await c.req.json().catch(() => ({})) as { amount_minor?: unknown; idempotency_key?: unknown; csrf?: unknown };
    if (!(await checkCsrf(c, b.csrf))) return json(c, { error: "invalid_session" }, 403);
    const r = await createRedemption(svc, c.get("customerId"), Number(b.amount_minor), String(b.idempotency_key ?? crypto.randomUUID()));
    return json(c, r, r.ok ? 200 : 422);
  });
  proxy.post("/api/cancel", async (c) => {
    const b = await c.req.json().catch(() => ({})) as { code?: unknown; csrf?: unknown };
    if (!(await checkCsrf(c, b.csrf))) return json(c, { error: "invalid_session" }, 403);
    return json(c, await cancelRedemption(svc, c.get("customerId"), String(b.code ?? "")));
  });
  // Shopify may forward the page as /proxy, /proxy/ or /proxy/<anything>: always show the member page.
  proxy.get("*", (c) => (c.req.path.includes("/api/") ? c.notFound() : memberPage(c)));
  app.route("/proxy", proxy);

  // ------------------------------------------------------------------ Admin panel
  app.get("/admin", (c) => c.html(adminHtml({ supabaseUrl: c.env.SUPABASE_URL, publishableKey: c.env.SUPABASE_PUBLISHABLE_KEY }), 200, {
    "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self' https://*.supabase.co; frame-ancestors 'none'",
    "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer",
  }));

  const admin = new Hono<HonoEnv>();
  admin.use("*", async (c, next) => {
    const auth = c.req.header("authorization") ?? "";
    const user = auth.startsWith("Bearer ") ? await deps.authAdmin(auth.slice(7)) : null;
    if (!user) return json(c, { error: "unauthorized" }, 401);
    const owner = (c.env.OWNER_EMAIL ?? "").trim().toLowerCase();
    const role: Role | null = owner && user.email.toLowerCase() === owner
      ? "owner" : await deps.db.rpc<Role | null>("loyalty_admin_role", { p_email: user.email });
    if (!role) return json(c, { error: "forbidden" }, 403);
    if (await limited(c, `admin:${user.email}`)) return json(c, { error: "rate_limited" }, 429);
    c.set("admin", { ...user, role });
    await next();
  });
  const need = (c: Context<HonoEnv>, role: Role) => RANK[c.get("admin").role] >= RANK[role];
  const forbidden = (c: Context<HonoEnv>) => json(c, { error: "forbidden" }, 403);
  const body = async <T>(c: Context<HonoEnv>) => (await c.req.json().catch(() => ({}))) as T;
  const fail = (c: Context<HonoEnv>, e: unknown) => json(c, { error: String((e as Error).message) }, 400);

  admin.get("/me", (c) => json(c, { email: c.get("admin").email, role: c.get("admin").role }));
  admin.get("/overview", async (c) => json(c, await deps.db.rpc("loyalty_admin_overview")));
  admin.get("/customers", async (c) => json(c, await deps.db.rpc("loyalty_admin_search", { p_query: c.req.query("q") ?? "" })));
  admin.get("/customers/:id", async (c) => json(c, await deps.db.rpc("loyalty_admin_customer", { p_account: c.req.param("id") })));
  admin.post("/customers/:id/adjust", async (c) => {
    if (!need(c, "manager")) return forbidden(c);
    const b = await body<{ amount_minor: number; reason: string; idempotency_key: string }>(c);
    if (!Number.isSafeInteger(b.amount_minor) || b.amount_minor === 0) return json(c, { error: "amount_minor must be a non-zero whole number of piastres" }, 400);
    try {
      return json(c, await deps.db.rpc("loyalty_admin_adjust", {
        p_account: c.req.param("id"), p_amount_minor: b.amount_minor, p_reason: b.reason, p_actor_email: c.get("admin").email,
        p_actor_id: c.get("admin").id, p_idempotency_key: String(b.idempotency_key || crypto.randomUUID()),
      }));
    } catch (e) { return fail(c, e); }
  });
  admin.post("/customers/:id/tier", async (c) => {
    if (!need(c, "owner")) return forbidden(c);
    const b = await body<{ tier: string; reason: string }>(c);
    try {
      return json(c, await deps.db.rpc("loyalty_admin_set_tier", {
        p_account: c.req.param("id"), p_tier: b.tier, p_reason: b.reason, p_actor_email: c.get("admin").email, p_actor_id: c.get("admin").id,
      }));
    } catch (e) { return fail(c, e); }
  });
  admin.post("/customers/:id/status", async (c) => {
    if (!need(c, "owner")) return forbidden(c);
    const b = await body<{ status: string; reason: string }>(c);
    if (!["active", "suspended"].includes(b.status)) return json(c, { error: "invalid status" }, 400);
    try {
      return json(c, await deps.db.rpc("loyalty_admin_set_account_status", {
        p_account: c.req.param("id"), p_status: b.status, p_reason: b.reason, p_actor_email: c.get("admin").email, p_actor_id: c.get("admin").id,
      }));
    } catch (e) { return fail(c, e); }
  });
  admin.get("/orders", async (c) => json(c, await deps.db.rpc("loyalty_admin_order_lookup", { p_query: c.req.query("q") ?? "" })));
  admin.post("/orders/:id/confirm", async (c) => {
    if (!need(c, "manager")) return forbidden(c);
    const b = await body<{ delivery?: string | null; payment?: boolean | null; reason: string }>(c);
    try {
      return json(c, await deps.db.rpc("loyalty_admin_confirm_order", {
        p_order: c.req.param("id"), p_delivery: b.delivery ?? null, p_payment: typeof b.payment === "boolean" ? b.payment : null,
        p_reason: b.reason, p_actor_email: c.get("admin").email, p_actor_id: c.get("admin").id,
      }));
    } catch (e) { return fail(c, e); }
  });
  admin.get("/program", async (c) => json(c, await deps.db.rpc("loyalty_admin_program")));
  admin.put("/program", async (c) => {
    if (!need(c, "owner")) return forbidden(c);
    const b = await body<{ settings?: Record<string, unknown>; tiers?: unknown[] }>(c);
    try {
      return json(c, await deps.db.rpc("loyalty_admin_update_program", {
        p_settings: b.settings ?? {}, p_tiers: b.tiers ?? [], p_actor_email: c.get("admin").email, p_actor_id: c.get("admin").id,
      }));
    } catch (e) { return fail(c, e); }
  });
  admin.post("/admins", async (c) => {
    if (!need(c, "owner")) return forbidden(c);
    const b = await body<{ email: string; role: Role | null }>(c);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(b.email ?? "") || (b.role !== null && !(b.role in RANK))) return json(c, { error: "invalid input" }, 400);
    return json(c, await deps.db.rpc("loyalty_admin_set_admin", {
      p_email: b.email, p_role: b.role, p_actor_email: c.get("admin").email, p_actor_id: c.get("admin").id,
    }));
  });
  async function linkFor(c: Context<HonoEnv>, acct: { shopify_customer_id: number; first_name: string | null; phone: string | null; ledger_balance_minor: number }, order?: { order_name?: string | null; cashback_credited_minor?: number }) {
    const store = (c.env.PUBLIC_STORE_URL || `https://${c.env.SHOPIFY_SHOP}`).replace(/\/$/, "");
    const url = `${store}/apps/members?t=${await makeMemberToken(c.env.PROXY_CSRF_SECRET, Number(acct.shopify_customer_id), 30, Math.floor(now() / 1000))}`;
    const message = walletMessage({ firstName: acct.first_name, orderName: order?.order_name, earnedMinor: order?.cashback_credited_minor, balanceMinor: Number(acct.ledger_balance_minor), url });
    const wa = waNumber(acct.phone);
    return { url, message, whatsapp_url: wa ? `https://wa.me/${wa}?text=${encodeURIComponent(message)}` : null };
  }
  admin.get("/customers/:id/link", async (c) => {
    if (!need(c, "manager")) return forbidden(c);
    const d = await deps.db.rpc<{ account?: { shopify_customer_id: number; first_name: string | null; phone: string | null; ledger_balance_minor: number } } | null>(
      "loyalty_admin_customer", { p_account: c.req.param("id") });
    if (!d?.account) return json(c, { error: "not found" }, 404);
    return json(c, await linkFor(c, d.account));
  });
  admin.get("/recent-credits", async (c) => {
    if (!need(c, "manager")) return forbidden(c);
    const rows = await deps.db.rpc<{ shopify_customer_id: number; first_name: string | null; phone: string | null; ledger_balance_minor: number; order_name: string; cashback_credited_minor: number }[]>(
      "loyalty_admin_recent_credits", { p_days: Number(c.req.query("days") ?? 14) || 14 });
    return json(c, await Promise.all(rows.map(async (r) => ({ ...r, ...(await linkFor(c, r, r)) }))));
  });
  admin.get("/reconcile", async (c) => json(c, await deps.db.rpc("loyalty_reconcile")));

  // ---- Past orders (owner only): fetch → preview → apply → optional WhatsApp → expires automatically
  const isoDate = (v: unknown) => {
    const d = new Date(String(v ?? ""));
    if (isNaN(d.getTime()) || d.getTime() > now() || d.getTime() < Date.UTC(2015, 0, 1)) throw new Error("invalid date");
    return d.toISOString();
  };
  admin.get("/import", async (c) => {
    if (!need(c, "owner")) return forbidden(c);
    return json(c, await deps.db.rpc("loyalty_import_overview"));
  });
  admin.post("/import/fetch", async (c) => {
    if (!need(c, "owner")) return forbidden(c);
    const b = await body<{ since: string; cursor?: string | null }>(c);
    try { return json(c, await importFetchPage(svc, isoDate(b.since), b.cursor ?? null)); } catch (e) { return fail(c, e); }
  });
  admin.get("/import/preview", async (c) => {
    if (!need(c, "owner")) return forbidden(c);
    try {
      return json(c, await deps.db.rpc("loyalty_import_preview", { p_since: isoDate(c.req.query("since")), p_rule: c.req.query("rule") ?? "" }));
    } catch (e) { return fail(c, e); }
  });
  admin.post("/import/start", async (c) => {
    if (!need(c, "owner")) return forbidden(c);
    const b = await body<{ since: string; rule: string; expiry_days?: number; confirm?: string }>(c);
    if (b.confirm !== "CONFIRM") return json(c, { error: "type CONFIRM to apply" }, 400);
    try {
      return json(c, await deps.db.rpc("loyalty_import_start", {
        p_since: isoDate(b.since), p_rule: b.rule, p_expiry_days: Number(b.expiry_days ?? 60), p_actor: c.get("admin").email,
      }));
    } catch (e) { return fail(c, e); }
  });
  admin.post("/import/apply", async (c) => {
    if (!need(c, "owner")) return forbidden(c);
    const b = await body<{ run: string }>(c);
    try { return json(c, await deps.db.rpc("loyalty_import_apply", { p_run: b.run, p_limit: 150 })); } catch (e) { return fail(c, e); }
  });
  admin.post("/import/welcome", async (c) => {
    if (!need(c, "owner")) return forbidden(c);
    const b = await body<{ run: string; confirm?: string }>(c);
    if (b.confirm !== "SEND") return json(c, { error: "type SEND to queue the messages" }, 400);
    try {
      const r = await deps.db.rpc("loyalty_import_queue_welcome", { p_run: b.run, p_actor: c.get("admin").email });
      sendSoon(c);
      return json(c, r);
    } catch (e) { return fail(c, e); }
  });

  // ---- WhatsApp
  admin.get("/notifications", async (c) => {
    const r = await deps.db.rpc<Record<string, unknown>>("loyalty_admin_notifications", { p_limit: 100 });
    return json(c, { ...r, configured: Boolean(deps.whatsapp), templates: Object.values(TEMPLATES), language: LANGUAGE });
  });
  admin.post("/notifications/templates", async (c) => {
    if (!need(c, "owner")) return forbidden(c);
    if (!deps.whatsapp?.createTemplate) return json(c, { error: "WhatsApp is not configured" }, 400);
    const out = [];
    for (const t of Object.values(TEMPLATES)) {
      try { out.push(await deps.whatsapp.createTemplate(t, LANGUAGE)); }
      catch (e) { out.push({ name: t.name, error: String((e as Error).message) }); }
    }
    return json(c, out);
  });
  admin.post("/notifications/send", async (c) => {
    if (!need(c, "manager")) return forbidden(c);
    return json(c, await sendNotifications(notifyDeps(c), 50));
  });
  app.route("/admin/api", admin);

  return app;
}
