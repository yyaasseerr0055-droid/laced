import { minorToDecimal } from "../money";
import type { ShopifyOrderPayload } from "./mapOrder";

export const SHOPIFY_API_VERSION = "2026-10";

export interface ShopifyApi {
  createRedemptionDiscount(input: {
    code: string; customerId: number; amountMinor: number; minSubtotalMinor: number; endsAt: string;
  }): Promise<{ id: string }>;
  deleteDiscount(id: string): Promise<void>;
  findDiscountIdByCode(code: string): Promise<string | null>;
  setCustomerTier(customerId: number, value: { tier: string; free_shipping: boolean }): Promise<void>;
  fetchOrder(orderId: number): Promise<ShopifyOrderPayload>;
  listOrders(sinceIso: string, after: string | null, pageSize?: number): Promise<{ orders: ShopifyOrderPayload[]; nextCursor: string | null }>;
  ensureWebhooks(uri: string, topics: string[]): Promise<{ created: string[]; existing: string[] }>;
}

export const WEBHOOK_TOPICS = [
  "ORDERS_CREATE", "ORDERS_UPDATED", "ORDERS_PAID", "ORDERS_CANCELLED",
  "REFUNDS_CREATE", "CUSTOMERS_CREATE", "CUSTOMERS_UPDATE",
];

type Config = { shop: string; clientId?: string; clientSecret?: string; staticToken?: string; fetchImpl?: typeof fetch };

let cached: { token: string; expires: number; shop: string } | null = null;

/**
 * Server-side Admin GraphQL client. Credentials never leave the Worker.
 * Auth: client credentials grant (apps created in the Dev Dashboard, 2026+), or a static
 * Admin API token from an older custom app if one already exists.
 */
export class ShopifyAdmin implements ShopifyApi {
  constructor(private cfg: Config) {
    if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(cfg.shop)) throw new Error("SHOPIFY_SHOP must be your-store.myshopify.com");
  }

  // Call fetch unbound: Cloudflare Workers throws "Illegal invocation" if global fetch gets another `this`.
  private fetch(input: string, init?: RequestInit) {
    const f = this.cfg.fetchImpl ?? globalThis.fetch;
    return f(input, init);
  }

  private async token(): Promise<string> {
    if (this.cfg.staticToken) return this.cfg.staticToken;
    const now = Date.now();
    if (cached && cached.shop === this.cfg.shop && cached.expires - 300_000 > now) return cached.token;
    if (!this.cfg.clientId || !this.cfg.clientSecret) throw new Error("Shopify credentials are not configured");
    const res = await this.fetch(`https://${this.cfg.shop}/admin/oauth/access_token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "client_credentials", client_id: this.cfg.clientId, client_secret: this.cfg.clientSecret,
      }),
    });
    if (!res.ok) throw new Error(`Shopify token request failed (${res.status})`);
    const body = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!body.access_token) throw new Error("Shopify token response had no access_token");
    cached = { token: body.access_token, expires: now + (body.expires_in ?? 3600) * 1000, shop: this.cfg.shop };
    return body.access_token;
  }

  async graphql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 4; attempt++) {
      const res = await this.fetch(`https://${this.cfg.shop}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": await this.token() },
        body: JSON.stringify({ query, variables }),
      });
      if (res.status === 401) { cached = null; lastErr = new Error("Shopify 401"); continue; }
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`Shopify ${res.status}`);
        await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
        continue;
      }
      const body = (await res.json()) as { data?: T; errors?: { message: string; extensions?: { code?: string } }[] };
      if (body.errors?.length) {
        if (body.errors.some((e) => e.extensions?.code === "THROTTLED")) {
          lastErr = new Error("Shopify throttled");
          await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
          continue;
        }
        throw new Error(`Shopify GraphQL error: ${body.errors.map((e) => e.message).join("; ")}`);
      }
      return body.data as T;
    }
    throw lastErr instanceof Error ? lastErr : new Error("Shopify request failed");
  }

  async createRedemptionDiscount(i: { code: string; customerId: number; amountMinor: number; minSubtotalMinor: number; endsAt: string }) {
    const data = await this.graphql<{ discountCodeBasicCreate: { codeDiscountNode: { id: string } | null; userErrors: { field: string[]; message: string }[] } }>(
      `mutation CreateLacedCash($input: DiscountCodeBasicInput!) {
        discountCodeBasicCreate(basicCodeDiscount: $input) {
          codeDiscountNode { id }
          userErrors { field message }
        }
      }`,
      {
        input: {
          title: `LACED Cash ${i.code}`,
          code: i.code,
          startsAt: new Date().toISOString(),
          endsAt: i.endsAt,
          // Not locked to a login: guests can use it. The owner's wallet is charged whoever uses it.
          context: { all: "ALL" },
          customerGets: {
            value: { discountAmount: { amount: minorToDecimal(i.amountMinor), appliesOnEachItem: false } },
            items: { all: true },
          },
          minimumRequirement: { subtotal: { greaterThanOrEqualToSubtotal: minorToDecimal(i.minSubtotalMinor) } },
          usageLimit: 1,
          appliesOncePerCustomer: true,
          // MVP rule: LACED Cash can't be combined with promotional codes. Free shipping may still apply.
          combinesWith: { orderDiscounts: false, productDiscounts: false, shippingDiscounts: true },
        },
      },
    );
    const r = data.discountCodeBasicCreate;
    if (!r.codeDiscountNode || r.userErrors.length) {
      throw new Error(`Discount not created: ${r.userErrors.map((e) => e.message).join("; ") || "unknown error"}`);
    }
    return { id: r.codeDiscountNode.id };
  }

  async deleteDiscount(id: string) {
    const data = await this.graphql<{ discountCodeDelete: { deletedCodeDiscountId: string | null; userErrors: { message: string }[] } }>(
      `mutation DeleteLacedCash($id: ID!) { discountCodeDelete(id: $id) { deletedCodeDiscountId userErrors { message } } }`,
      { id },
    );
    const errs = data.discountCodeDelete.userErrors;
    if (errs.length && !errs.some((e) => /not exist|not found/i.test(e.message))) {
      throw new Error(`Discount not deleted: ${errs.map((e) => e.message).join("; ")}`);
    }
  }

  async findDiscountIdByCode(code: string) {
    const data = await this.graphql<{ codeDiscountNodeByCode: { id: string } | null }>(
      `query FindCode($code: String!) { codeDiscountNodeByCode(code: $code) { id } }`, { code },
    );
    return data.codeDiscountNodeByCode?.id ?? null;
  }

  /** App-owned metafield ($app namespace): only this app can write it; the checkout function reads it. */
  async setCustomerTier(customerId: number, value: { tier: string; free_shipping: boolean }) {
    const data = await this.graphql<{ metafieldsSet: { userErrors: { message: string }[] } }>(
      `mutation SetTier($m: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $m) { userErrors { message } } }`,
      { m: [{ ownerId: `gid://shopify/Customer/${customerId}`, namespace: "$app", key: "membership", type: "json", value: JSON.stringify(value) }] },
    );
    if (data.metafieldsSet.userErrors.length) throw new Error(data.metafieldsSet.userErrors.map((e) => e.message).join("; "));
  }

  /** Creates any missing webhook subscriptions pointing at this Worker (safe to repeat). */
  async ensureWebhooks(uri: string, topics: string[]) {
    const data = await this.graphql<{ webhookSubscriptions: { nodes: { topic: string; uri: string }[] } }>(
      `query Hooks { webhookSubscriptions(first: 100) { nodes { topic uri } } }`,
    );
    const existing = new Set(data.webhookSubscriptions.nodes.filter((n) => n.uri === uri).map((n) => n.topic));
    const created: string[] = [];
    for (const topic of topics) {
      if (existing.has(topic)) continue;
      const r = await this.graphql<{ webhookSubscriptionCreate: { userErrors: { message: string }[] } }>(
        `mutation Hook($topic: WebhookSubscriptionTopic!, $sub: WebhookSubscriptionInput!) {
          webhookSubscriptionCreate(topic: $topic, webhookSubscription: $sub) { webhookSubscription { id } userErrors { message } }
        }`,
        { topic, sub: { uri, format: "JSON" } },
      );
      const errs = r.webhookSubscriptionCreate.userErrors;
      if (errs.length && !errs.some((e) => /already been taken|already exists/i.test(e.message))) {
        throw new Error(`Webhook ${topic}: ${errs.map((e) => e.message).join("; ")}`);
      }
      created.push(topic);
    }
    return { created, existing: [...existing] };
  }

  /** Fresh order state (used after refunds). Mapped to the same shape as the webhook payload. */
  async fetchOrder(orderId: number): Promise<ShopifyOrderPayload> {
    const data = await this.graphql<{ order: GqlOrder | null }>(
      `query Order($id: ID!) { order(id: $id) { ${ORDER_FIELDS} } }`, { id: `gid://shopify/Order/${orderId}` },
    );
    if (!data.order) throw new Error(`Order ${orderId} not found in Shopify`);
    return gqlOrderToPayload(data.order);
  }

  /** One page of past orders, oldest first (needs read_all_orders for anything older than 60 days). */
  async listOrders(sinceIso: string, after: string | null, pageSize = 50) {
    const data = await this.graphql<{ orders: { nodes: GqlOrder[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } }>(
      `query Past($q: String!, $after: String, $n: Int!) {
        orders(first: $n, after: $after, query: $q, sortKey: CREATED_AT) {
          nodes { ${ORDER_FIELDS} }
          pageInfo { hasNextPage endCursor }
        }
      }`,
      { q: `created_at:>='${sinceIso.slice(0, 10)}'`, after, n: Math.max(1, Math.min(pageSize, 50)) },
    );
    return {
      orders: data.orders.nodes.map(gqlOrderToPayload),
      nextCursor: data.orders.pageInfo.hasNextPage ? data.orders.pageInfo.endCursor : null,
    };
  }
}

type M = { shopMoney: { amount: string } } | null;
type GqlOrder = {
  legacyResourceId: string; name: string; createdAt: string; updatedAt: string; cancelledAt: string | null;
  displayFinancialStatus: string | null; paymentGatewayNames: string[]; taxesIncluded: boolean; currencyCode: string;
  phone: string | null; email: string | null;
  currentSubtotalPriceSet: M; currentTotalTaxSet: M; currentTotalDiscountsSet: M; totalShippingPriceSet: M;
  shippingLines: { nodes: { taxLines: { priceSet: M }[] }[] };
  lineItems: { nodes: { isGiftCard: boolean; currentQuantity: number; originalUnitPriceSet: M }[] };
  shippingAddress: { phone: string | null } | null;
  customer: null | { legacyResourceId: string; firstName: string | null; lastName: string | null;
    defaultEmailAddress: { emailAddress: string } | null; defaultPhoneNumber: { phoneNumber: string } | null };
  displayFulfillmentStatus: string | null;
  fulfillments: { status: string | null; displayStatus: string | null }[];
};

// Kept small enough that a page of 50 orders stays well under Shopify's query cost limit.
const ORDER_FIELDS = `
  legacyResourceId name createdAt updatedAt cancelledAt displayFinancialStatus paymentGatewayNames taxesIncluded currencyCode
  phone email
  currentSubtotalPriceSet { shopMoney { amount } }
  currentTotalTaxSet { shopMoney { amount } }
  currentTotalDiscountsSet { shopMoney { amount } }
  totalShippingPriceSet { shopMoney { amount } }
  shippingLines(first: 3) { nodes { taxLines { priceSet { shopMoney { amount } } } } }
  lineItems(first: 10) { nodes { isGiftCard currentQuantity originalUnitPriceSet { shopMoney { amount } } } }
  shippingAddress { phone }
  customer { legacyResourceId firstName lastName defaultEmailAddress { emailAddress } defaultPhoneNumber { phoneNumber } }
  displayFulfillmentStatus
  fulfillments(first: 10) { status displayStatus }
`;

export function gqlOrderToPayload(o: GqlOrder): ShopifyOrderPayload {
  const amt = (m: M) => m?.shopMoney.amount ?? "0";
  return {
    id: o.legacyResourceId, name: o.name, created_at: o.createdAt, updated_at: o.updatedAt, cancelled_at: o.cancelledAt,
    financial_status: o.displayFinancialStatus?.toLowerCase() ?? null, payment_gateway_names: o.paymentGatewayNames,
    taxes_included: o.taxesIncluded, currency: o.currencyCode,
    phone: o.phone, email: o.email,
    shipping_address: o.shippingAddress ? { phone: o.shippingAddress.phone } : null,
    current_subtotal_price: amt(o.currentSubtotalPriceSet), current_total_tax: amt(o.currentTotalTaxSet),
    current_total_discounts: amt(o.currentTotalDiscountsSet),
    total_shipping_price_set: { shop_money: { amount: amt(o.totalShippingPriceSet) } },
    shipping_lines: o.shippingLines.nodes.map((s) => ({ tax_lines: s.taxLines.map((t) => ({ price: amt(t.priceSet) })) })),
    line_items: o.lineItems.nodes.map((l) => ({ gift_card: l.isGiftCard, current_quantity: l.currentQuantity, price: amt(l.originalUnitPriceSet) })),
    customer: o.customer ? {
      id: o.customer.legacyResourceId, first_name: o.customer.firstName, last_name: o.customer.lastName,
      email: o.customer.defaultEmailAddress?.emailAddress ?? null, phone: o.customer.defaultPhoneNumber?.phoneNumber ?? null,
    } : null,
    fulfillment_status: o.displayFulfillmentStatus?.toLowerCase() ?? null,
    fulfillments: o.fulfillments.map((f) => ({ status: f.status?.toLowerCase() ?? null, shipment_status: f.displayStatus?.toLowerCase() ?? null })),
  };
}
