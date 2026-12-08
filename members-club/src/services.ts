import type { Db } from "./db";
import { randomCode } from "./crypto";
import { mapShopifyOrder, type EngineSettings, type ShopifyOrderPayload } from "./shopify/mapOrder";
import { WEBHOOK_TOPICS, type ShopifyApi } from "./shopify/admin";

export type Deps = { db: Db; shopify: ShopifyApi | null; log?: (msg: string, extra?: unknown) => void; publicUrl?: string };

const ORDER_TOPICS = new Set(["orders/create", "orders/updated", "orders/paid", "orders/cancelled", "orders/edited"]);

async function settings(db: Db): Promise<EngineSettings> {
  return db.rpc<EngineSettings>("loyalty_engine_settings");
}

/** Webhook processing. Replays of the same event id are acknowledged without doing anything. */
export async function processShopifyWebhook(
  deps: Deps, topic: string, eventId: string, payload: Record<string, unknown>,
): Promise<{ status: "processed" | "duplicate" | "ignored"; result?: unknown }> {
  const begin = await deps.db.rpc<{ id: number; duplicate: boolean }>("loyalty_begin_event", {
    p_source: "shopify", p_external_id: eventId, p_type: topic, p_payload: payload,
  });
  if (begin.duplicate) return { status: "duplicate" };
  try {
    let result: unknown = null;
    let status: "processed" | "ignored" = "processed";
    if (ORDER_TOPICS.has(topic)) {
      const snap = mapShopifyOrder(payload as ShopifyOrderPayload, await settings(deps.db));
      result = await deps.db.rpc("loyalty_apply_order_snapshot", { p: snap });
    } else if (topic === "refunds/create") {
      const orderId = Number((payload as { order_id?: number }).order_id);
      if (!deps.shopify) throw new Error("Shopify API not configured; cannot refresh refunded order");
      const fresh = await deps.shopify.fetchOrder(orderId);
      const snap = mapShopifyOrder(fresh, await settings(deps.db));
      result = await deps.db.rpc("loyalty_apply_order_snapshot", { p: snap });
    } else if (topic === "customers/create" || topic === "customers/update") {
      const c = payload as { id: number; email?: string; phone?: string; first_name?: string; last_name?: string };
      result = await deps.db.rpc("loyalty_ensure_account", {
        p_customer_id: Number(c.id), p_email: c.email ?? null, p_phone: c.phone ?? null,
        p_first_name: c.first_name ?? null, p_last_name: c.last_name ?? null,
      });
    } else if (topic === "customers/redact") {
      const id = Number((payload as { customer?: { id?: number } }).customer?.id);
      if (id > 0) await deps.db.rpc("loyalty_redact_customer", { p_customer_id: id });
    } else {
      // customers/data_request and shop/redact: recorded in loyalty_events for the merchant to action.
      status = "ignored";
    }
    await deps.db.rpc("loyalty_finish_event", { p_id: begin.id, p_status: status, p_error: null });
    return { status, result };
  } catch (e) {
    await deps.db.rpc("loyalty_finish_event", { p_id: begin.id, p_status: "failed", p_error: String((e as Error).message) });
    throw e;
  }
}

export type DeliveryEvent = { event_id: string; seq: number; snapshot: Record<string, unknown> };

export async function processDeliveryEvent(deps: Deps, ev: DeliveryEvent) {
  if (!/^[0-9a-f-]{36}$/i.test(ev.event_id) || !Number.isSafeInteger(ev.seq) || ev.seq <= 0) {
    throw new Error("invalid delivery event");
  }
  const begin = await deps.db.rpc<{ id: number; duplicate: boolean }>("loyalty_begin_event", {
    p_source: "delivery_manager", p_external_id: ev.event_id, p_type: "delivery_state", p_payload: ev,
  });
  if (begin.duplicate) return { status: "duplicate" as const };
  try {
    const result = await deps.db.rpc("loyalty_apply_dm_state", { p_seq: ev.seq, p: ev.snapshot });
    await deps.db.rpc("loyalty_finish_event", { p_id: begin.id, p_status: "processed", p_error: null });
    return { status: "processed" as const, result };
  } catch (e) {
    await deps.db.rpc("loyalty_finish_event", { p_id: begin.id, p_status: "failed", p_error: String((e as Error).message) });
    throw e;
  }
}

export type RedemptionError =
  | "no_account" | "account_suspended" | "program_disabled" | "whole_pounds_only" | "below_minimum"
  | "open_redemption_exists" | "insufficient_balance" | "shopify_unavailable";

/**
 * 1) reserve the amount in the database (row-locked, balance-checked),
 * 2) create a single-use, customer-locked Shopify code with a minimum subtotal that enforces the cap,
 * 3) activate it — or release the reservation if Shopify refused.
 */
export async function createRedemption(deps: Deps, customerId: number, amountMinor: number, idempotencyKey: string) {
  if (!Number.isSafeInteger(amountMinor)) return { ok: false as const, error: "whole_pounds_only" as RedemptionError };
  const key = `${customerId}:${String(idempotencyKey).slice(0, 80)}`;
  const res = await deps.db.rpc<{
    ok: boolean; error?: RedemptionError; replayed?: boolean; min_minor?: number; available_minor?: number;
    redemption?: { id: string; code: string; amount_minor: number; min_subtotal_minor: number; expires_at: string; status: string };
  }>("loyalty_create_redemption", {
    p_customer_id: customerId, p_amount_minor: amountMinor, p_code: randomCode(), p_idempotency_key: key,
  });
  if (!res.ok || !res.redemption) return { ok: false as const, error: res.error!, detail: res };
  const r = res.redemption;
  if (res.replayed && r.status !== "pending") return { ok: true as const, redemption: r };
  if (!deps.shopify) {
    await deps.db.rpc("loyalty_fail_redemption", { p_id: r.id, p_error: "Shopify API not configured" });
    return { ok: false as const, error: "shopify_unavailable" as RedemptionError };
  }
  try {
    const d = await deps.shopify.createRedemptionDiscount({
      code: r.code, customerId, amountMinor: r.amount_minor, minSubtotalMinor: r.min_subtotal_minor, endsAt: r.expires_at,
    });
    const active = await deps.db.rpc<typeof r>("loyalty_activate_redemption", { p_id: r.id, p_discount_id: d.id });
    return { ok: true as const, redemption: active };
  } catch (e) {
    deps.log?.("redemption_shopify_failed", String((e as Error).message));
    await deps.db.rpc("loyalty_fail_redemption", { p_id: r.id, p_error: String((e as Error).message) });
    return { ok: false as const, error: "shopify_unavailable" as RedemptionError };
  }
}

export async function cancelRedemption(deps: Deps, customerId: number, code: string) {
  const r = await deps.db.rpc<{ ok: boolean; shopify_discount_id?: string; id?: string }>("loyalty_cancel_redemption", {
    p_customer_id: customerId, p_code: code,
  });
  if (r.ok && r.shopify_discount_id && deps.shopify) {
    try {
      await deps.shopify.deleteDiscount(r.shopify_discount_id);
      await deps.db.rpc("loyalty_mark_discount_deleted", { p_id: r.id });
    } catch (e) {
      deps.log?.("discount_delete_failed", String((e as Error).message)); // retried by the scheduled job
    }
  }
  return { ok: r.ok };
}

/** Pull delivery events straight from the outbox (safety net for missed pushes). */
export async function sweepDeliveryOutbox(deps: Deps, limit = 100) {
  const events = await deps.db.rpc<DeliveryEvent[]>("claim_delivery_events", { p_limit: limit });
  let ok = 0, failed = 0;
  for (const ev of events) {
    try {
      await processDeliveryEvent(deps, { event_id: ev.event_id, seq: Number(ev.seq), snapshot: ev.snapshot });
      await deps.db.rpc("mark_delivery_event", { p_event_id: ev.event_id, p_error: null });
      ok++;
    } catch (e) {
      await deps.db.rpc("mark_delivery_event", { p_event_id: ev.event_id, p_error: String((e as Error).message) });
      failed++;
    }
  }
  return { ok, failed };
}

/** Scheduled job (every few minutes). Each step is independent and safe to repeat. */
export async function runScheduled(deps: Deps) {
  const out: Record<string, unknown> = {};
  const step = async (name: string, fn: () => Promise<unknown>) => {
    try { out[name] = await fn(); } catch (e) { out[name] = { error: String((e as Error).message) }; deps.log?.(`cron_${name}_failed`, e); }
  };

  await step("webhooks", async () => {
    if (!deps.shopify || !deps.publicUrl) return { skipped: true };
    return deps.shopify.ensureWebhooks(`${deps.publicUrl.replace(/\/$/, "")}/webhooks/shopify`, WEBHOOK_TOPICS);
  });
  await step("delivery_outbox", () => sweepDeliveryOutbox(deps));
  await step("credit_due", () => deps.db.rpc("loyalty_credit_due"));
  await step("expire_redemptions", async () => {
    const list = await deps.db.rpc<{ id: string; code: string; shopify_discount_id: string | null }[]>("loyalty_expire_redemptions");
    if (!deps.shopify) return { pending_deletes: list.length };
    let deleted = 0;
    for (const r of list) {
      const id = r.shopify_discount_id ?? (await deps.shopify.findDiscountIdByCode(r.code));
      if (id) await deps.shopify.deleteDiscount(id);
      await deps.db.rpc("loyalty_mark_discount_deleted", { p_id: r.id });
      deleted++;
    }
    return { deleted };
  });
  await step("tier_sync", async () => {
    if (!deps.shopify) return { skipped: true };
    const list = await deps.db.rpc<{ account_id: string; shopify_customer_id: number; tier: string; free_shipping: boolean }[]>(
      "loyalty_tier_sync_pending", { p_limit: 50 });
    for (const a of list) {
      await deps.shopify.setCustomerTier(Number(a.shopify_customer_id), { tier: a.tier, free_shipping: a.free_shipping });
      await deps.db.rpc("loyalty_mark_tier_synced", { p_account: a.account_id, p_tier: a.tier });
    }
    return { synced: list.length };
  });
  return out;
}
