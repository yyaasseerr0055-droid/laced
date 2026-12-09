import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FakeShopify, FakeWhatsApp, PgDb, freshDatabase, makeApp, sendWebhook, shopifyOrder } from "./helpers";
import { createRedemption, sendNotifications } from "../src/services";

let ctx: Awaited<ReturnType<typeof freshDatabase>>;
let db: PgDb;
let shopify: FakeShopify;
let wa: FakeWhatsApp;
let api: ReturnType<typeof makeApp>;

beforeEach(async () => {
  ctx = await freshDatabase();
  db = ctx.db;
  shopify = new FakeShopify();
  wa = new FakeWhatsApp();
  api = makeApp(db, shopify, wa);
});
afterEach(async () => { await ctx.close(); });

type Wallet = { available_minor: number; tier: { code: string }; expiring: { amount_minor: number; expires_at: string } | null };
const wallet = (id = 1001) => db.rpc<Wallet>("loyalty_wallet", { p_customer_id: id });
const deps = () => ({ db, shopify, whatsapp: wa, linkSecret: "csrf-secret", storeUrl: "https://laced.test" });
const owner = { Authorization: "Bearer token-owner", "Content-Type": "application/json" };
const post = (path: string, body: unknown) => api.request(`/admin/api${path}`, { method: "POST", headers: owner, body: JSON.stringify(body) });
const get = (path: string) => api.request(`/admin/api${path}`, { headers: owner });
const count = async (sql: string) => (await db.q(`select count(*)::int n from ${sql}`))[0].n as number;

async function liveDeliveredPaid(o: Parameters<typeof shopifyOrder>[0]) {
  const order = shopifyOrder(o);
  await sendWebhook(api.request, "orders/create", order);
  await sendWebhook(api.request, "orders/paid", shopifyOrder({ ...o, id: Number(order.id), financial: "paid", fulfilment: "fulfilled" }));
  return order;
}

describe("Automatic WhatsApp messages", () => {
  it("order placed → 'you'll earn' message; delivered + paid → 'you got' message; each only once", async () => {
    const order = await liveDeliveredPaid({ items: 3000 });
    await sendWebhook(api.request, "orders/updated", shopifyOrder({ items: 3000, id: Number(order.id), financial: "paid", fulfilment: "fulfilled" }));
    const r = await sendNotifications(deps());
    expect(r).toMatchObject({ sent: 2, skipped: 0, failed: 0 });
    expect(wa.sent.map((m) => m.template)).toEqual(["laced_order_cashback", "laced_cashback_credited"]);
    expect(wa.sent[0]).toMatchObject({ to: "201000000001", language: "en" });
    expect(wa.sent[0].params.slice(0, 3)).toEqual(["Nour", `#${order.id}`, "150"]);
    expect(wa.sent[0].params[3]).toMatch(/^https:\/\/laced\.test\/apps\/members\?t=1001\./);
    expect(wa.sent[1].params.slice(0, 4)).toEqual(["Nour", `#${order.id}`, "150", "150"]);
    expect(await sendNotifications(deps())).toMatchObject({ sent: 0 });
  });

  it("customers without a phone are skipped; failures are recorded", async () => {
    await sendWebhook(api.request, "orders/create", shopifyOrder({ items: 2000, phone: null }));
    expect(await sendNotifications(deps())).toMatchObject({ skipped: 1 });
    wa.fail = "template not approved";
    await sendWebhook(api.request, "orders/create", shopifyOrder({ items: 2000, customerId: 1002 }));
    expect(await sendNotifications(deps())).toMatchObject({ failed: 1 });
    const [n] = await db.q(`select status, last_error from public.loyalty_notifications order by id desc limit 1`);
    expect(n).toMatchObject({ status: "failed", last_error: "template not approved" });
  });

  it("waits (instead of failing) while Meta is still reviewing the template", async () => {
    await sendWebhook(api.request, "orders/create", shopifyOrder({ items: 2000 }));
    const realSend = wa.send.bind(wa);
    wa.send = async () => { const e = new Error("The template is unavailable, status: PENDING") as Error & { retry?: boolean; wait?: boolean }; e.retry = false; e.wait = true; throw e; };
    expect(await sendNotifications(deps())).toMatchObject({ failed: 1 });
    const [n] = await db.q(`select status, attempts, not_before > now() + interval '25 minutes' as later from public.loyalty_notifications`);
    expect(n).toMatchObject({ status: "pending", attempts: 0, later: true });
    wa.send = realSend;
    await db.q(`update public.loyalty_notifications set not_before = now()`);
    expect(await sendNotifications(deps())).toMatchObject({ sent: 1 });
  });

  it("nothing is sent until WhatsApp is connected, and stale messages are not sent late", async () => {
    await sendWebhook(api.request, "orders/create", shopifyOrder({ items: 2000 }));
    expect(await sendNotifications({ db, shopify, whatsapp: null })).toMatchObject({ skipped: "whatsapp not configured" });
    await db.q(`update public.loyalty_notifications set created_at = now() - interval '2 days'`);
    expect(await sendNotifications(deps())).toMatchObject({ sent: 0 });
    expect(await count(`public.loyalty_notifications where status = 'skipped'`)).toBe(1);
  });
});

describe("Cashback on past orders", () => {
  function seedPast() {
    shopify.past = [
      shopifyOrder({ id: 101, items: 2000, financial: "paid", fulfilment: "fulfilled", createdAt: "2024-03-01T10:00:00Z" }),
      shopifyOrder({ id: 102, items: 4000, financial: "paid", fulfilment: "fulfilled", createdAt: "2024-06-01T10:00:00Z" }),
      shopifyOrder({ id: 103, items: 1000, financial: "paid", fulfilment: "fulfilled", cancelled: true, createdAt: "2024-07-01T10:00:00Z" }),
      shopifyOrder({ id: 104, items: 3000, financial: "pending", fulfilment: "fulfilled", customerId: 1002, createdAt: "2025-02-01T10:00:00Z" }),
      shopifyOrder({ id: 105, items: 5000, financial: "paid", fulfilment: "fulfilled", customerId: null, createdAt: "2025-03-01T10:00:00Z" }),
      shopifyOrder({ id: 106, items: 9000, financial: "paid", fulfilment: "fulfilled", customerId: 1003, createdAt: "2021-01-01T10:00:00Z" }),
    ];
  }
  async function fetchAll(since = "2023-12-08") {
    let cursor: string | null = null;
    do {
      const r = await post("/import/fetch", { since, cursor });
      expect(r.status).toBe(200);
      cursor = ((await r.json()) as { next_cursor: string | null }).next_cursor;
    } while (cursor);
  }
  async function applyAll(rule: string) {
    const s = await post("/import/start", { since: "2023-12-08", rule, expiry_days: 60, confirm: "CONFIRM" });
    expect(s.status).toBe(200);
    const run = (await s.json()) as { id: string };
    let done = false;
    while (!done) done = ((await (await post("/import/apply", { run: run.id })).json()) as { done: boolean }).done;
    return run.id;
  }

  it("copies orders from Shopify page by page and previews the cost without crediting anything", async () => {
    seedPast();
    await fetchAll();
    expect(await count("public.loyalty_import_orders")).toBe(5); // 2021 order is outside the window
    const safe = (await (await get("/import/preview?since=2023-12-08&rule=paid_fulfilled")).json()) as Record<string, unknown>;
    // 2,000 @5% = 100, then 4,000 @5% = 200 (still Silver before it) → EGP 300; ends Gold
    expect(safe).toMatchObject({ orders: 2, customers: 1, cashback_minor: 30000, resulting_tiers: { gold: 1 } });
    const wide = (await (await get("/import/preview?since=2023-12-08&rule=fulfilled")).json()) as Record<string, unknown>;
    expect(wide).toMatchObject({ orders: 3, customers: 2, cashback_minor: 45000, customers_with_phone: 2 });
    expect(await count("public.loyalty_ledger")).toBe(0);
    expect((await get("/import/preview?since=2023-12-08&rule=x")).status).toBe(200); // unknown rule → nothing counts
    expect((await api.request("/admin/api/import", { headers: { Authorization: "Bearer token-viewer" } })).status).toBe(403);
  });

  it("applies in date order (tiers progress), sends no per-order messages, and shows the expiry", async () => {
    seedPast();
    await fetchAll();
    expect((await post("/import/start", { since: "2023-12-08", rule: "fulfilled", confirm: "no" })).status).toBe(400);
    await applyAll("fulfilled");
    const w = await wallet(1001);
    expect(w.available_minor).toBe(30000);
    expect(w.tier.code).toBe("gold");
    expect(w.expiring?.amount_minor).toBe(30000);
    expect((await wallet(1002)).available_minor).toBe(15000);
    expect(await count("public.loyalty_orders where historical")).toBe(3);
    expect(await count("public.loyalty_notifications")).toBe(0);
    // A second import can't start while this one is live
    expect((await post("/import/start", { since: "2023-12-08", rule: "fulfilled", confirm: "CONFIRM" })).status).toBe(400);
    // Re-fetching doesn't import anything twice
    await fetchAll();
    expect(await count("public.loyalty_import_candidates('2023-12-08', 'fulfilled')")).toBe(0);
  });

  it("welcome-back WhatsApp: one per member, only after confirmation, with amount and expiry date", async () => {
    seedPast();
    await fetchAll();
    const run = await applyAll("fulfilled");
    expect((await post("/import/welcome", { run, confirm: "" })).status).toBe(400);
    const q = await post("/import/welcome", { run, confirm: "SEND" });
    expect(await q.json()).toMatchObject({ queued: 2 });
    expect(await (await post("/import/welcome", { run, confirm: "SEND" })).json()).toMatchObject({ queued: 0 });
    await sendNotifications(deps());
    const msgs = wa.sent.filter((m) => m.template === "laced_welcome_back");
    expect(msgs.length).toBe(2);
    expect(msgs.map((m) => m.params[1]).sort()).toEqual(["150", "300"]);
    expect(msgs[0].params[2]).toMatch(/^\d{1,2} \S+ \d{4}$/);
  });

  it("unused past-orders cash expires; what was spent, and newly earned cashback, are kept", async () => {
    seedPast();
    await fetchAll();
    const run = await applyAll("fulfilled");
    // 1001 spends EGP 100 of the gift
    await createRedemption({ db, shopify }, 1001, 10000, "spend");
    const code = shopify.created[0].code;
    await liveDeliveredPaid({ items: 2000, discount: 100, codes: [{ code, amount: 100 }], customerId: 1001 });
    // 1002 earns new cashback on a live order (5% of 2,000 = 100)
    await liveDeliveredPaid({ items: 2000, customerId: 1002 });
    const before1001 = (await wallet(1001)).available_minor; // 300 − 100 + 6% of 1,900 = 314
    expect(before1001).toBe(31400);
    expect((await wallet(1001)).expiring?.amount_minor).toBe(20000);

    await db.q(`update public.loyalty_import_runs set expires_at = now() - interval '1 minute' where id = $1`, [run]);
    expect(await db.rpc("loyalty_expire_imports")).toMatchObject({ accounts: 2, amount_minor: 35000 });
    expect((await wallet(1001)).available_minor).toBe(11400);
    expect((await wallet(1002)).available_minor).toBe(10000);
    expect((await wallet(1001)).expiring).toBeNull();
    expect(await db.rpc("loyalty_reconcile")).toEqual([]);
    expect(await db.rpc("loyalty_expire_imports")).toMatchObject({ accounts: 0 });
  });
});
