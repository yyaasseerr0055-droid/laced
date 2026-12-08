import { describe, expect, it } from "vitest";
import { cashbackMinor, formatEGP, minorToDecimal, toMinor } from "../src/money";
import { mapShopifyOrder, paymentMethod } from "../src/shopify/mapOrder";
import { verifySessionToken, verifyWebhook } from "../src/shopify/verify";
import { hmacSha256, toBase64 } from "../src/crypto";
import { cartDeliveryOptionsDiscountsGenerateRun } from "../shopify-app/extensions/tier-free-shipping/src/cart_delivery_options_discounts_generate_run.js";
import { dashboardLiquid } from "../src/ui/dashboard";
import { sessionToken, SECRET, CLIENT_ID, SHOP } from "./helpers";

describe("money", () => {
  it("parses decimals without floating point", () => {
    expect(toMinor("0.10")).toBe(10);
    expect(toMinor("1234.5")).toBe(123450);
    expect(toMinor("4999.99")).toBe(499999);
    expect(toMinor("0.005")).toBe(1);
    expect(() => toMinor("12,00")).toThrow();
    expect(minorToDecimal(15000)).toBe("150.00");
    expect(formatEGP(25000)).toBe("EGP 250");
    expect(formatEGP(700050)).toBe("EGP 7,000.50");
  });
  it("cashback rounds down to the piastre", () => {
    expect(cashbackMinor(500000, 500)).toBe(25000);
    expect(cashbackMinor(33333, 600)).toBe(1999);
  });
});

describe("order mapping", () => {
  it("detects COD vs prepaid", () => {
    expect(paymentMethod(["Cash on Delivery (COD)"])).toBe("cod");
    expect(paymentMethod(["Paymob"])).toBe("prepaid");
    expect(paymentMethod([])).toBe("unknown");
  });
  it("excludes gift cards and shipping tax correctly", () => {
    const s = mapShopifyOrder({
      id: 1, current_subtotal_price: "1640.00", taxes_included: true, current_total_tax: "154.00",
      shipping_lines: [{ tax_lines: [{ price: "14.00" }] }],
      line_items: [{ gift_card: true, price: "500.00", current_quantity: 1 }, { price: "1140.00", current_quantity: 1 }],
    });
    expect(s.eligible_minor).toBe(164000 - 50000 - 14000);
  });
});

describe("signatures", () => {
  it("verifies Shopify webhook HMAC", async () => {
    const body = new TextEncoder().encode('{"a":1}');
    const sig = toBase64(await hmacSha256(SECRET, body));
    expect(await verifyWebhook(body.buffer, sig, SECRET)).toBe(true);
    expect(await verifyWebhook(body.buffer, sig, "other")).toBe(false);
  });
  it("verifies session tokens (audience, shop, expiry)", async () => {
    const opts = { secret: SECRET, clientId: CLIENT_ID, shop: SHOP };
    expect(await verifySessionToken(await sessionToken(42), opts)).toEqual({ customerId: 42 });
    expect(await verifySessionToken(await sessionToken(42, { aud: "other-app" }), opts)).toBeNull();
    const t = await sessionToken(42);
    expect(await verifySessionToken(t.slice(0, -2) + "xx", opts)).toBeNull();
  });
});

describe("delivery status from Shopify", () => {
  const base = { id: 1, current_subtotal_price: "100.00", payment_gateway_names: ["Cash on Delivery (COD)"] };
  it("COD: fulfilled + paid = delivered; fulfilled alone = pending; no fulfilment data = unknown", () => {
    expect(mapShopifyOrder({ ...base, financial_status: "paid", fulfillment_status: "fulfilled", fulfillments: [{ status: "success" }] }).delivery_status).toBe("delivered");
    expect(mapShopifyOrder({ ...base, financial_status: "pending", fulfillment_status: "fulfilled", fulfillments: [{ status: "success" }] }).delivery_status).toBe("pending");
    expect(mapShopifyOrder({ ...base, financial_status: "paid" }).delivery_status).toBeUndefined();
  });
  it("prepaid: only a shipment marked delivered counts; cancelled fulfilments are ignored", () => {
    const pre = { ...base, payment_gateway_names: ["Paymob"], financial_status: "paid", fulfillment_status: "fulfilled" };
    expect(mapShopifyOrder({ ...pre, fulfillments: [{ status: "success" }] }).delivery_status).toBe("pending");
    expect(mapShopifyOrder({ ...pre, fulfillments: [{ status: "success", shipment_status: "delivered" }] }).delivery_status).toBe("delivered");
    expect(mapShopifyOrder({ ...pre, fulfillments: [{ status: "cancelled", shipment_status: "delivered" }] }).delivery_status).toBe("pending");
  });
});

describe("free shipping function", () => {
  const input = (m: unknown, classes = ["SHIPPING"]) => ({
    discount: { discountClasses: classes },
    cart: { buyerIdentity: { customer: { membership: m === undefined ? null : { jsonValue: m } } }, deliveryGroups: [{ id: "gid://shopify/CartDeliveryGroup/1" }] },
  });
  it("gives 100% off shipping only when the membership grants it", () => {
    const r = cartDeliveryOptionsDiscountsGenerateRun(input({ tier: "platinum", free_shipping: true }));
    expect(r.operations[0].deliveryDiscountsAdd.candidates[0].value.percentage.value).toBe("100.0");
    expect(cartDeliveryOptionsDiscountsGenerateRun(input({ tier: "gold", free_shipping: false })).operations).toEqual([]);
    expect(cartDeliveryOptionsDiscountsGenerateRun(input(undefined)).operations).toEqual([]);
    expect(cartDeliveryOptionsDiscountsGenerateRun(input({ free_shipping: true }, ["ORDER"])).operations).toEqual([]);
  });
});

describe("storefront page", () => {
  it("is wrapped in Liquid raw tags so the theme never interprets it", () => {
    const html = dashboardLiquid({ loggedIn: true, csrf: "1.abc" });
    expect(html.startsWith("{% raw %}")).toBe(true);
    expect(html.trimEnd().endsWith("{% endraw %}")).toBe(true);
    expect(html.slice(9, -12)).not.toMatch(/\{\{|\{%/);
  });
});

describe("derived secrets", () => {
  it("derive a stable CSRF secret from the service-role key (existing member links keep working); explicit value wins", async () => {
    const { withDerivedSecrets, deriveSecret, CSRF_LABEL } = await import("../src/derivedSecrets");
    const base = { SUPABASE_SERVICE_ROLE_KEY: "svc" } as never;
    const a = await withDerivedSecrets(base);
    expect(a.PROXY_CSRF_SECRET).toMatch(/^[0-9a-f]{64}$/);
    expect(a.PROXY_CSRF_SECRET).toBe(await deriveSecret("svc", CSRF_LABEL));
    expect(CSRF_LABEL).toBe("laced-members-club/proxy-csrf/v1");
    const c = await withDerivedSecrets({ SUPABASE_SERVICE_ROLE_KEY: "svc", PROXY_CSRF_SECRET: "y" } as never);
    expect(c.PROXY_CSRF_SECRET).toBe("y");
  });
});

describe("Shopify client", () => {
  it("calls fetch without rebinding `this` (Workers rejects that) and parses GraphQL", async () => {
    const { ShopifyAdmin } = await import("../src/shopify/admin");
    const seen: unknown[] = [];
    const fetchImpl = function (this: unknown, url: string, init?: RequestInit) {
      seen.push(this);
      if (url.endsWith("/oauth/access_token")) return Promise.resolve(new Response(JSON.stringify({ access_token: "t", expires_in: 86399 })));
      expect(JSON.parse(String(init?.body)).query).toContain("webhookSubscriptions");
      return Promise.resolve(new Response(JSON.stringify({ data: { webhookSubscriptions: { nodes: [{ topic: "ORDERS_CREATE", uri: "https://x/webhooks/shopify" }] } } })));
    } as unknown as typeof fetch;
    const api = new ShopifyAdmin({ shop: "dxgck7-gj.myshopify.com", clientId: "c", clientSecret: "s", fetchImpl });
    const r = await api.ensureWebhooks("https://x/webhooks/shopify", ["ORDERS_CREATE"]);
    expect(r).toEqual({ created: [], existing: ["ORDERS_CREATE"] });
    expect(seen.every((t) => t === undefined)).toBe(true);
  });
});

describe("member links", () => {
  it("formats Egyptian numbers for WhatsApp", async () => {
    const { waNumber } = await import("../src/memberLink");
    expect(waNumber("01012345678")).toBe("201012345678");
    expect(waNumber("+20 101 234 5678")).toBe("201012345678");
    expect(waNumber("1012345678")).toBe("201012345678");
    expect(waNumber("abc")).toBeNull();
  });
});

describe("WhatsApp templates", () => {
  it("never start or end with a variable (Meta rejects that)", async () => {
    const { TEMPLATES } = await import("../src/whatsapp");
    for (const t of Object.values(TEMPLATES)) {
      expect(t.body.trim()).not.toMatch(/^\{\{\d+\}\}/);
      expect(t.body.trim()).not.toMatch(/\{\{\d+\}\}$/);
      expect((t.body.match(/\{\{\d+\}\}/g) ?? []).length).toBe(t.example.length);
    }
  });
});
