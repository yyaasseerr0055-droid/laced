import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ADMINS, FakeShopify, PgDb, dmCash, dmOrder, dmStatus, freshDatabase, makeApp, sendWebhook, sessionToken, shopifyOrder,
} from "./helpers";
import { runScheduled, sweepDeliveryOutbox, createRedemption } from "../src/services";

type Wallet = {
  member: boolean; available_minor: number; pending_minor: number; reserved_minor: number; lifetime_spend_minor: number;
  total_earned_minor: number; total_redeemed_minor: number; tier: { code: string; cashback_bps: number; free_shipping: boolean };
  next_tier: { code: string; remaining_minor: number } | null; open_redemption: { code: string } | null;
  transactions: { entry_type: string; amount_minor: number }[];
};

let ctx: Awaited<ReturnType<typeof freshDatabase>>;
let db: PgDb;
let shopify: FakeShopify;
let api: ReturnType<typeof makeApp>;

beforeEach(async () => {
  ctx = await freshDatabase();
  db = ctx.db;
  shopify = new FakeShopify();
  api = makeApp(db, shopify);
});
afterEach(async () => { await ctx.close(); });

const wallet = (customerId = 1001) => db.rpc<Wallet>("loyalty_wallet", { p_customer_id: customerId });
const deps = () => ({ db, shopify });

/** Full happy path: Shopify order webhook → Delivery Manager delivered → cash confirmed. */
async function deliveredPaidOrder(o: Parameters<typeof shopifyOrder>[0]) {
  const order = shopifyOrder(o);
  expect((await sendWebhook(api.request, "orders/create", order)).status).toBe(200);
  const dm = await dmOrder(db, String(order.name));
  await dmStatus(db, dm.id, "delivered");
  await dmCash(db, dm.id);
  await sweepDeliveryOutbox(deps());
  return { order, dm };
}
async function setTier(code: string, customerId = 1001) {
  await db.rpc("loyalty_ensure_account", { p_customer_id: customerId });
  await db.q(`update public.loyalty_accounts set tier_code = $1 where shopify_customer_id = $2`, [code, customerId]);
}
async function orderRow(shopifyId: number) {
  return (await db.q(`select * from public.loyalty_orders where shopify_order_id = $1`, [shopifyId]))[0];
}

describe("Cashback rates per tier (1–4)", () => {
  for (const [tier, expected] of [["silver", 25000], ["gold", 30000], ["platinum", 35000], ["black", 40000]] as const) {
    it(`${tier} earns the right cashback on EGP 5,000`, async () => {
      await setTier(tier);
      await deliveredPaidOrder({ items: 5000, customerId: 1001 });
      const w = await wallet();
      expect(w.available_minor).toBe(expected);
      expect(w.transactions[0]).toMatchObject({ entry_type: "cashback_earned", amount_minor: expected });
    });
  }
});

describe("Eligible amount", () => {
  it("5. uses the merchandise amount after discounts (5,000 − 500 → EGP 225 for Silver)", async () => {
    const { order } = await deliveredPaidOrder({ items: 5000, discount: 500 });
    expect((await wallet()).available_minor).toBe(22500);
    expect(Number((await orderRow(Number(order.id))).eligible_amount_minor)).toBe(450000);
  });

  it("6. excludes shipping, and VAT when prices include tax", async () => {
    const { order } = await deliveredPaidOrder({ items: 5000, shipping: 75 });
    const row = await orderRow(Number(order.id));
    expect(Number(row.shipping_minor)).toBe(7500);
    expect(Number(row.eligible_amount_minor)).toBe(500000);
    expect((await wallet()).available_minor).toBe(25000);

    // Tax-inclusive store: EGP 1,140 incl. 14% VAT (140) → eligible 1,000 → EGP 50
    const { order: o2 } = await deliveredPaidOrder({ items: 1140, taxesIncluded: true, tax: 140, customerId: 1002 });
    expect(Number((await orderRow(Number(o2.id))).eligible_amount_minor)).toBe(100000);
    expect((await wallet(1002)).available_minor).toBe(5000);
  });
});

describe("No cashback unless delivered AND paid", () => {
  it("7. cancelled order earns zero (and a cancel after crediting reverses it)", async () => {
    const order = shopifyOrder({ items: 3000, cancelled: true });
    await sendWebhook(api.request, "orders/create", order);
    expect((await wallet()).available_minor).toBe(0);

    const { order: o2 } = await deliveredPaidOrder({ items: 2000 });
    expect((await wallet()).available_minor).toBe(10000);
    await sendWebhook(api.request, "orders/cancelled", { ...o2, cancelled_at: "2026-12-03T00:00:00Z", updated_at: "2027-01-01T00:00:00Z" });
    const w = await wallet();
    expect(w.available_minor).toBe(0);
    expect(w.transactions[0]).toMatchObject({ entry_type: "cashback_reversed", amount_minor: -10000 });
  });

  it("8. failed delivery earns zero", async () => {
    const order = shopifyOrder({ items: 3000 });
    await sendWebhook(api.request, "orders/create", order);
    const dm = await dmOrder(db, String(order.name));
    await dmStatus(db, dm.id, "failed", { reasonKind: "failed" });
    await sweepDeliveryOutbox(deps());
    expect((await wallet()).available_minor).toBe(0);
    expect((await orderRow(Number(order.id))).cashback_status).toBe("ineligible");
  });

  it("9. paid but not yet delivered earns zero (shows as pending)", async () => {
    const order = shopifyOrder({ items: 3000, gateway: "Paymob", financial: "paid" });
    await sendWebhook(api.request, "orders/create", order);
    const w = await wallet();
    expect(w.available_minor).toBe(0);
    expect(w.pending_minor).toBe(15000);
  });

  it("10. delivered but unpaid COD earns zero", async () => {
    const order = shopifyOrder({ items: 3000 });
    await sendWebhook(api.request, "orders/create", order);
    const dm = await dmOrder(db, String(order.name));
    await dmStatus(db, dm.id, "delivered");
    await sweepDeliveryOutbox(deps());
    expect((await wallet()).available_minor).toBe(0);
    expect((await orderRow(Number(order.id))).ineligible_reason).toBe("awaiting_payment");
  });

  it("11. delivered and paid earns cashback; prepaid orders accept Shopify's paid status", async () => {
    await deliveredPaidOrder({ items: 3000 });
    expect((await wallet()).available_minor).toBe(15000);

    const prepaid = shopifyOrder({ items: 2000, gateway: "Paymob", financial: "paid", customerId: 1002 });
    await sendWebhook(api.request, "orders/create", prepaid);
    const dm = await dmOrder(db, String(prepaid.name));
    await dmStatus(db, dm.id, "delivered");
    await sweepDeliveryOutbox(deps());
    expect((await wallet(1002)).available_minor).toBe(10000);
  });

  it("courier undoing 'delivered' removes the cashback again", async () => {
    const { dm } = await deliveredPaidOrder({ items: 3000 });
    expect((await wallet()).available_minor).toBe(15000);
    await dmStatus(db, dm.id, "out_for_delivery", { courierId: dm.courierId });
    await sweepDeliveryOutbox(deps());
    expect((await wallet()).available_minor).toBe(0);
  });
});

describe("Idempotency and replay protection", () => {
  it("12. duplicate webhooks never issue duplicate cashback", async () => {
    const { order } = await deliveredPaidOrder({ items: 4000 });
    const r1 = await sendWebhook(api.request, "orders/paid", order, "same-event");
    const r2 = await sendWebhook(api.request, "orders/paid", order, "same-event");
    expect(await r1.json()).toMatchObject({ status: "processed" });
    expect(await r2.json()).toMatchObject({ status: "duplicate" });
    await sendWebhook(api.request, "orders/updated", order); // different event id, same state
    await sweepDeliveryOutbox(deps());
    const rows = await db.q(`select count(*)::int n from public.loyalty_ledger where entry_type = 'cashback_earned'`);
    expect(rows[0].n).toBe(1);
    expect((await wallet()).available_minor).toBe(20000);
  });

  it("replayed delivery-manager events are ignored and stale ones can't overwrite newer state", async () => {
    const { dm } = await deliveredPaidOrder({ items: 2000 });
    const events = await db.q(`select id, event_id, snapshot from public.delivery_events_outbox where order_id = $1 order by id`, [dm.id]);
    const first = events[0];
    // Re-send the very first (old) event with a fresh id → stale seq, state stays delivered+paid.
    await db.rpc("loyalty_apply_dm_state", { p_seq: Number(first.id), p: first.snapshot });
    expect((await wallet()).available_minor).toBe(10000);
  });

  it("rejects webhooks with a bad signature and delivery events with a bad signature", async () => {
    const r = await sendWebhook(api.request, "orders/create", shopifyOrder({ items: 100 }), undefined, "wrong-secret");
    expect(r.status).toBe(401);
    const d = await api.request("/hooks/delivery", { method: "POST", body: "{}", headers: { "X-Laced-Signature": "t=1,v1=abc" } });
    expect(d.status).toBe(401);
  });

  it("signed delivery pushes are accepted and processed exactly once", async () => {
    const { signDelivery } = await import("../src/deliverySignature");
    const order = shopifyOrder({ items: 2000 });
    await sendWebhook(api.request, "orders/create", order);
    const dm = await dmOrder(db, String(order.name));
    await dmStatus(db, dm.id, "delivered");
    await dmCash(db, dm.id);
    const evs = await db.rpc<{ seq: number; event_id: string; snapshot: unknown }[]>("pending_delivery_events_for_order", { p_order_id: dm.id });
    const body = JSON.stringify({ events: evs });
    const send = async () => api.request("/hooks/delivery", { method: "POST", body, headers: { "X-Laced-Signature": await signDelivery("delivery-secret", body) } });
    expect((await send()).status).toBe(200);
    expect((await send()).status).toBe(200);
    expect((await wallet()).available_minor).toBe(10000);
    expect((await db.rpc<unknown[]>("claim_delivery_events", { p_limit: 10 })).length).toBe(0);
  });
});

describe("Refunds", () => {
  it("13. a partial refund reverses the matching share of cashback", async () => {
    const { order } = await deliveredPaidOrder({ items: 4000 });
    expect((await wallet()).available_minor).toBe(20000);
    shopify.orders.set(Number(order.id), { ...order, current_subtotal_price: "2500.00", financial_status: "partially_refunded", updated_at: "2027-01-01T00:00:00Z" });
    await sendWebhook(api.request, "refunds/create", { id: 1, order_id: order.id });
    const w = await wallet();
    expect(w.available_minor).toBe(12500);
    expect(w.transactions[0]).toMatchObject({ entry_type: "cashback_reversed", amount_minor: -7500 });
    expect(w.lifetime_spend_minor).toBe(250000);
  });

  it("14. a full refund reverses all cashback and lifetime spending", async () => {
    const { order } = await deliveredPaidOrder({ items: 4000 });
    shopify.orders.set(Number(order.id), { ...order, current_subtotal_price: "0.00", financial_status: "refunded", updated_at: "2027-01-01T00:00:00Z" });
    await sendWebhook(api.request, "refunds/create", { id: 2, order_id: order.id });
    const w = await wallet();
    expect(w.available_minor).toBe(0);
    expect(w.lifetime_spend_minor).toBe(0);
    expect((await orderRow(Number(order.id))).cashback_status).toBe("reversed");
  });

  it("an older webhook arriving late cannot undo a newer refund", async () => {
    const { order } = await deliveredPaidOrder({ items: 4000 });
    shopify.orders.set(Number(order.id), { ...order, current_subtotal_price: "2000.00", updated_at: "2027-01-01T00:00:00Z" });
    await sendWebhook(api.request, "refunds/create", { id: 3, order_id: order.id });
    await sendWebhook(api.request, "orders/updated", order); // stale: original amounts, older updated_at
    expect((await wallet()).available_minor).toBe(10000);
  });
});

describe("Tiers", () => {
  it("15. upgrades exactly at the threshold, and only for later orders", async () => {
    await deliveredPaidOrder({ items: 4999.99 });
    let w = await wallet();
    expect(w.tier.code).toBe("silver");
    expect(w.next_tier?.remaining_minor).toBe(1);

    const { order: trigger } = await deliveredPaidOrder({ items: 0.01 });
    w = await wallet();
    expect(w.tier.code).toBe("gold");
    expect((await orderRow(Number(trigger.id))).cashback_rate_bps).toBe(500); // triggering order stays at Silver rate

    const { order: next } = await deliveredPaidOrder({ items: 1000 });
    expect((await orderRow(Number(next.id))).cashback_rate_bps).toBe(600);
    expect((await wallet()).available_minor).toBe(24999 + 0 + 6000);
  });

  it("16. never downgrades for inactivity; refunds below a threshold flag a review instead", async () => {
    const { order } = await deliveredPaidOrder({ items: 6000 });
    expect((await wallet()).tier.code).toBe("gold");
    await db.q(`update public.loyalty_accounts set updated_at = now() - interval '3 years'`);
    await runScheduled(deps());
    expect((await wallet()).tier.code).toBe("gold");

    shopify.orders.set(Number(order.id), { ...order, current_subtotal_price: "1000.00", updated_at: "2027-01-01T00:00:00Z" });
    await sendWebhook(api.request, "refunds/create", { id: 9, order_id: order.id });
    const acct = (await db.q(`select tier_code, tier_review_required from public.loyalty_accounts where shopify_customer_id = 1001`))[0];
    expect(acct).toEqual({ tier_code: "gold", tier_review_required: true });
    const audit = await db.q(`select action from public.loyalty_audit_logs where action = 'tier_review_flagged'`);
    expect(audit.length).toBe(1);
  });

  it("tier upgrades are pushed to the Shopify customer metafield for free shipping", async () => {
    await deliveredPaidOrder({ items: 15000 });
    await runScheduled(deps());
    expect(shopify.tiers.at(-1)).toEqual({ customerId: 1001, value: { tier: "platinum", free_shipping: true } });
    const w = await wallet();
    expect(w.tier.free_shipping).toBe(false); // not shown as active until the admin confirms the function is live
    await db.q(`update public.loyalty_settings set value = 'true' where key = 'free_shipping_enforced'`);
    expect((await wallet()).tier.free_shipping).toBe(true);
  });
});

describe("Redemption", () => {
  async function fund(minor: number, customerId = 1001) {
    const acct = await db.rpc<string>("loyalty_ensure_account", { p_customer_id: customerId });
    await db.rpc("loyalty_admin_adjust", { p_account: acct, p_amount_minor: minor, p_reason: "test funding",
      p_actor_email: "t@t", p_actor_id: null, p_idempotency_key: `fund-${customerId}-${minor}-${Math.random()}` });
    return acct;
  }

  it("17. enforces the minimum", async () => {
    await fund(50000);
    const r = await createRedemption(deps(), 1001, 9900, "k1");
    expect(r).toMatchObject({ ok: false, error: "below_minimum" });
  });

  it("18. enforces the 10% maximum through the code's minimum order value, and flags any breach", async () => {
    await fund(50000);
    const r = await createRedemption(deps(), 1001, 20000, "k2");
    expect(r.ok).toBe(true);
    expect(shopify.created[0]).toMatchObject({ amountMinor: 20000, minSubtotalMinor: 200000, customerId: 1001 });
    // If an order somehow used it on a smaller basket, the order is flagged for review.
    const code = shopify.created[0].code;
    await sendWebhook(api.request, "orders/create", shopifyOrder({ items: 1000, discount: 200, codes: [{ code, amount: 200 }] }));
    const flagged = await db.q(`select cap_violation from public.loyalty_orders where cap_violation`);
    expect(flagged.length).toBe(1);
  });

  it("19. cannot redeem more than the balance", async () => {
    await fund(15000);
    expect(await createRedemption(deps(), 1001, 20000, "k3")).toMatchObject({ ok: false, error: "insufficient_balance" });
  });

  it("20. two simultaneous redemptions cannot overspend", async () => {
    await fund(15000);
    const [a, b] = await Promise.all([createRedemption(deps(), 1001, 10000, "p1"), createRedemption(deps(), 1001, 10000, "p2")]);
    expect([a.ok, b.ok].filter(Boolean).length).toBe(1);
    const w = await wallet();
    expect(w.reserved_minor).toBe(10000);
    expect(w.available_minor).toBe(5000);
  });

  it("20b. truly overlapping transactions: the second waits for the first and is refused", async () => {
    await fund(15000);
    const a = await db.pool.connect();
    const b = await db.pool.connect();
    try {
      await a.query("begin");
      const ra = await a.query(`select public.loyalty_create_redemption(1001, 10000, 'LC-AAAAAAA', 'ov-a') r`);
      expect(ra.rows[0].r.ok).toBe(true);
      await b.query("begin");
      // B starts while A's reservation is still uncommitted.
      const pending = b.query(`select public.loyalty_create_redemption(1001, 10000, 'LC-BBBBBBB', 'ov-b') r`);
      const raced = await Promise.race([pending.then(() => "finished"), new Promise((r) => setTimeout(() => r("blocked"), 400))]);
      expect(raced).toBe("blocked"); // B is held by A's row lock
      await a.query("commit");
      const rb = await pending;
      await b.query("commit");
      expect(rb.rows[0].r.ok).toBe(false);
    } finally {
      a.release();
      b.release();
    }
    const w = await wallet();
    expect(w.reserved_minor).toBe(10000);
    expect(w.available_minor).toBe(5000);
  });

  it("wallet is only deducted when Shopify confirms the code was used", async () => {
    await fund(30000);
    const r = await createRedemption(deps(), 1001, 20000, "k4");
    let w = await wallet();
    expect([w.available_minor, w.reserved_minor, w.total_redeemed_minor]).toEqual([10000, 20000, 0]);
    const code = shopify.created[0].code;
    await sendWebhook(api.request, "orders/create", shopifyOrder({ items: 3000, discount: 200, codes: [{ code, amount: 200 }] }));
    w = await wallet();
    expect([w.available_minor, w.reserved_minor, w.total_redeemed_minor]).toEqual([10000, 0, 20000]);
    expect(r.ok).toBe(true);
    // Cashback on that order is earned on the amount actually paid (after LACED Cash).
    const row = (await db.q(`select eligible_amount_minor from public.loyalty_orders where shopify_order_name like '#%' order by created_at desc limit 1`))[0];
    expect(Number(row.eligible_amount_minor)).toBe(280000);
  });

  it("21. an expired code releases the reserved balance and is deleted in Shopify", async () => {
    await fund(20000);
    await createRedemption(deps(), 1001, 15000, "k5");
    expect((await wallet()).available_minor).toBe(5000);
    await db.q(`update public.loyalty_redemptions set expires_at = now() - interval '1 minute'`);
    await runScheduled(deps());
    const w = await wallet();
    expect(w.available_minor).toBe(20000);
    expect(w.open_redemption).toBeNull();
    expect(shopify.deleted.length).toBe(1);
  });

  it("releases the reservation if Shopify refuses to create the code", async () => {
    await fund(20000);
    shopify.failCreate = true;
    expect(await createRedemption(deps(), 1001, 15000, "k6")).toMatchObject({ ok: false, error: "shopify_unavailable" });
    expect((await wallet()).available_minor).toBe(20000);
  });

  it("a cancelled order gives back the LACED Cash spent on it", async () => {
    await fund(20000);
    await createRedemption(deps(), 1001, 10000, "k7");
    const code = shopify.created[0].code;
    const order = shopifyOrder({ items: 2000, discount: 100, codes: [{ code, amount: 100 }] });
    await sendWebhook(api.request, "orders/create", order);
    expect((await wallet()).available_minor).toBe(10000);
    await sendWebhook(api.request, "orders/cancelled", { ...order, cancelled_at: "2026-12-05T00:00:00Z", updated_at: "2027-01-01T00:00:00Z" });
    expect((await wallet()).available_minor).toBe(20000);
  });
});

describe("Access control", () => {
  it("22. a customer only ever sees their own wallet; forged tokens are rejected", async () => {
    await deliveredPaidOrder({ items: 2000, customerId: 1001 });
    await deliveredPaidOrder({ items: 6000, customerId: 2002 });
    const mine = await api.request("/api/customer/wallet", { headers: { Authorization: `Bearer ${await sessionToken(1001)}` } });
    expect((await mine.json() as Wallet).available_minor).toBe(10000);
    const forged = await api.request("/api/customer/wallet", { headers: { Authorization: `Bearer ${await sessionToken(2002, { secret: "attacker" })}` } });
    expect(forged.status).toBe(401);
    const expired = await api.request("/api/customer/wallet", { headers: { Authorization: `Bearer ${await sessionToken(2002, { exp: 1 })}` } });
    expect(expired.status).toBe(401);
    const alias = await api.request("/api/customer/wallet", { headers: { Authorization: `Bearer ${await sessionToken(1001, { dest: "https://laced-alias.myshopify.com" })}` } });
    expect(alias.status).toBe(200);
    const otherShop = await api.request("/api/customer/wallet", { headers: { Authorization: `Bearer ${await sessionToken(2002, { dest: "https://evil.myshopify.com" })}` } });
    expect(otherShop.status).toBe(401);
    // Customer 1001 cannot cancel customer 2002's code
    const r = await createRedemption(deps(), 2002, 10000, "c22");
    const code = (r as { redemption: { code: string } }).redemption.code;
    const cancel = await api.request(`/api/customer/redemptions/${code}`, { method: "DELETE", headers: { Authorization: `Bearer ${await sessionToken(1001)}` } });
    expect(await cancel.json()).toEqual({ ok: false });
    expect((await wallet(2002)).open_redemption?.code).toBe(code);
  });

  it("22b. the storefront page rejects tampered app-proxy requests", async () => {
    const { hmacSha256, toHex } = await import("../src/crypto");
    const ts = Math.floor(Date.now() / 1000);
    const params = { logged_in_customer_id: "1001", path_prefix: "/apps/members", shop: "laced-test.myshopify.com", timestamp: String(ts) };
    const msg = Object.keys(params).sort().map((k) => `${k}=${params[k as keyof typeof params]}`).join("");
    const sig = toHex(await hmacSha256("shpss_test_secret", msg));
    const ok = await api.request(`/proxy/api/wallet?${new URLSearchParams({ ...params, signature: sig })}`);
    expect(ok.status).toBe(200);
    const tampered = await api.request(`/proxy/api/wallet?${new URLSearchParams({ ...params, logged_in_customer_id: "2002", signature: sig })}`);
    expect(tampered.status).toBe(401);
    // POST without the page's CSRF token is refused even with a valid signature
    const post = await api.request(`/proxy/api/redeem?${new URLSearchParams({ ...params, signature: sig })}`, { method: "POST", body: JSON.stringify({ amount_minor: 10000 }) });
    expect(post.status).toBe(403);
  });

  it("23. only the owner can change programme settings", async () => {
    await db.q(`insert into public.loyalty_admins (email, role) values ('manager@laced.test','manager'), ('viewer@laced.test','viewer')`);
    const put = (token: string) => api.request("/admin/api/program", {
      method: "PUT", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ settings: { redemption_min_minor: 5000 } }),
    });
    expect((await put("token-viewer")).status).toBe(403);
    expect((await put("token-manager")).status).toBe(403);
    expect((await put("token-stranger")).status).toBe(403);
    expect((await put("not-a-token")).status).toBe(401);
    expect((await put("token-owner")).status).toBe(200);
    const s = await db.q(`select value from public.loyalty_settings where key = 'redemption_min_minor'`);
    expect(s[0].value).toBe(5000);
    const audit = await db.q(`select actor_email from public.loyalty_audit_logs where action = 'program_settings_changed'`);
    expect(audit[0].actor_email).toBe(ADMINS["token-owner"].email);
  });

  it("viewers cannot adjust wallets; managers can, with a reason, and it is audited", async () => {
    await db.q(`insert into public.loyalty_admins (email, role) values ('manager@laced.test','manager'), ('viewer@laced.test','viewer')`);
    const acct = await db.rpc<string>("loyalty_ensure_account", { p_customer_id: 1001 });
    const adj = (token: string, reason: string) => api.request(`/admin/api/customers/${acct}/adjust`, {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ amount_minor: 5000, reason, idempotency_key: reason }),
    });
    expect((await adj("token-viewer", "goodwill gesture")).status).toBe(403);
    expect((await adj("token-manager", "x")).status).toBe(400);
    expect((await adj("token-manager", "goodwill gesture")).status).toBe(200);
    expect((await wallet()).available_minor).toBe(5000);
    expect((await db.q(`select count(*)::int n from public.loyalty_audit_logs where action = 'wallet_adjusted'`))[0].n).toBe(1);
  });

  it("settings validation rejects an inconsistent programme", async () => {
    await expect(db.rpc("loyalty_admin_update_program", { p_settings: {}, p_tiers: [{ code: "gold", threshold_minor: 4000000 }], p_actor_email: "o", p_actor_id: null }))
      .rejects.toThrow(/increase/);
  });
});

describe("Integrity", () => {
  it("ledger and audit logs are append-only", async () => {
    await deliveredPaidOrder({ items: 1000 });
    await expect(db.q(`update public.loyalty_ledger set amount_minor = 999999`)).rejects.toThrow(/append-only/);
    await expect(db.q(`delete from public.loyalty_ledger`)).rejects.toThrow(/append-only/);
  });

  it("cached balances always reconcile with the ledger", async () => {
    await deliveredPaidOrder({ items: 3000 });
    await deliveredPaidOrder({ items: 9000, customerId: 3003 });
    expect(await db.rpc("loyalty_reconcile")).toEqual([]);
  });

  it("guest checkouts are recorded but earn nothing", async () => {
    const { order } = await deliveredPaidOrder({ items: 3000, customerId: null });
    expect((await orderRow(Number(order.id))).ineligible_reason).toBe("guest_checkout");
  });

  it("a delivery that arrives before the Shopify order is matched later", async () => {
    const order = shopifyOrder({ items: 3000 });
    const dm = await dmOrder(db, String(order.name));
    await dmStatus(db, dm.id, "delivered");
    await dmCash(db, dm.id);
    await sweepDeliveryOutbox(deps());
    expect((await db.rpc<unknown[]>("loyalty_admin_unmatched")).length).toBe(1);
    await sendWebhook(api.request, "orders/create", order);
    expect((await wallet()).available_minor).toBe(15000);
  });

  it("the existing Delivery Manager rules still apply (cash can't be confirmed before delivery)", async () => {
    const dm = await dmOrder(db, "#1");
    await expect(dmCash(db, dm.id)).rejects.toThrow(/only delivered/);
    await dmStatus(db, dm.id, "out_for_delivery", { courierId: dm.courierId });
    const [o] = await db.q(`select status from public.orders where id = $1`, [dm.id]);
    expect(o.status).toBe("out_for_delivery");
  });
});

describe("Migrations", () => {
  it("roll back cleanly and re-apply, leaving Delivery Manager data intact", async () => {
    const { readMigration } = await import("./helpers");
    const dm = await dmOrder(db, "#77");
    await deliveredPaidOrder({ items: 1000 });
    // Migrations run as the database owner (as in the Supabase SQL editor), the app as service_role.
    const owner = await db.pool.connect();
    await owner.query("reset role");
    const asOwner = (sql: string) => owner.query(sql);
    await asOwner(readMigration("rollback/008_delivery_events_outbox.down.sql"));
    await asOwner(readMigration("rollback/007_members_club_core.down.sql"));
    const left = await db.q(`select count(*)::int n from pg_proc where proname like 'loyalty\\_%'`);
    expect(left[0].n).toBe(0);
    expect((await db.q(`select to_regclass('public.loyalty_ledger') t`))[0].t).toBeNull();
    expect((await db.q(`select count(*)::int n from public.orders where id = $1`, [dm.id]))[0].n).toBe(1);
    // Courier flow still works after rollback.
    await dmStatus(db, dm.id, "out_for_delivery", { courierId: dm.courierId });
    await asOwner(readMigration("migrations/007_members_club_core.sql"));
    await asOwner(readMigration("migrations/008_delivery_events_outbox.sql"));
    await asOwner("set role service_role");
    owner.release();
    expect((await db.q(`select count(*)::int n from public.loyalty_tiers`))[0].n).toBe(4);
  });
});

describe("Webhook registration", () => {
  it("the scheduled job registers missing Shopify webhooks once", async () => {
    const d = { db, shopify, publicUrl: "https://mc.example.workers.dev" };
    const first = await runScheduled(d);
    expect((first.webhooks as { created: string[] }).created.length).toBe(7);
    const second = await runScheduled(d);
    expect((second.webhooks as { created: string[] }).created.length).toBe(0);
    expect(shopify.hooks[0]).toBe("ORDERS_CREATE@https://mc.example.workers.dev/webhooks/shopify");
  });
});

describe("No-sign-in experience", () => {
  async function proxyGet(path: string, extra: Record<string, string> = {}) {
    const { hmacSha256, toHex } = await import("../src/crypto");
    const params: Record<string, string> = { path_prefix: "/apps/members", shop: "laced-test.myshopify.com", timestamp: String(Math.floor(Date.now() / 1000)), ...extra };
    const msg = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("");
    const sig = toHex(await hmacSha256("shpss_test_secret", msg));
    return api.request(`${path}?${new URLSearchParams({ ...params, signature: sig })}`);
  }

  it("signed-out visitors see the full explainer with live tier rates", async () => {
    await db.q(`update public.loyalty_tiers set cashback_bps = 550 where code = 'silver'`);
    const res = await proxyGet("/proxy/");
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain("No sign-up");
    expect(html).toContain("5.50%");
    expect(html).toContain("From EGP 30,000");
  });

  it("a personal WhatsApp link opens the wallet without signing in; tampered links don't", async () => {
    await deliveredPaidOrder({ items: 2000, customerId: 1001 });
    const { makeMemberToken } = await import("../src/memberLink");
    const t = await makeMemberToken("csrf-secret", 1001);
    const ok = await proxyGet("/proxy/api/wallet", { t });
    expect(((await ok.json()) as Wallet).available_minor).toBe(10000);
    const forged = t.replace(/^1001\./, "2002.");
    expect((await proxyGet("/proxy/api/wallet", { t: forged })).status).toBe(401);
    const expired = await makeMemberToken("csrf-secret", 1001, -1);
    expect((await proxyGet("/proxy/api/wallet", { t: expired })).status).toBe(401);
  });

  it("admin gets a WhatsApp message with the personal link for recent cashback", async () => {
    await db.q(`insert into public.loyalty_admins (email, role) values ('manager@laced.test','manager'), ('viewer@laced.test','viewer')`);
    await deliveredPaidOrder({ items: 3000, customerId: 1001, name: "#1077" });
    const r = await api.request("/admin/api/recent-credits", { headers: { Authorization: "Bearer token-manager" } });
    const rows = (await r.json()) as { order_name: string; whatsapp_url: string; message: string; url: string }[];
    expect(rows[0].order_name).toBe("#1077");
    expect(rows[0].whatsapp_url).toMatch(/^https:\/\/wa\.me\/201000000001\?text=/);
    expect(rows[0].message).toContain("EGP 150");
    expect(rows[0].url).toMatch(/\/apps\/members\?t=1001\./);
    expect((await api.request("/admin/api/recent-credits", { headers: { Authorization: "Bearer token-viewer" } })).status).toBe(403);
  });

  it("a code used by someone else still spends the owner's LACED Cash (no free money)", async () => {
    const acct = await db.rpc<string>("loyalty_ensure_account", { p_customer_id: 1001 });
    await db.rpc("loyalty_admin_adjust", { p_account: acct, p_amount_minor: 20000, p_reason: "test funding", p_actor_email: "t", p_actor_id: null, p_idempotency_key: "f1" });
    await createRedemption(deps(), 1001, 10000, "share");
    const code = shopify.created[0].code;
    await sendWebhook(api.request, "orders/create", shopifyOrder({ items: 2000, discount: 100, customerId: 3003, codes: [{ code, amount: 100 }] }));
    expect((await wallet(1001)).available_minor).toBe(10000);
    const a = await db.q(`select action from public.loyalty_audit_logs where action = 'redemption_used_by_other_customer'`);
    expect(a.length).toBe(1);
  });
});
