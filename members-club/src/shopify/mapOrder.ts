import { toMinor } from "../money";

/** Subset of the Shopify order webhook payload (REST shape) that the loyalty engine uses. */
export type ShopifyOrderPayload = {
  id: number | string;
  name?: string;
  created_at?: string;
  updated_at?: string;
  cancelled_at?: string | null;
  financial_status?: string | null;
  currency?: string;
  taxes_included?: boolean;
  payment_gateway_names?: string[];
  subtotal_price?: string;
  current_subtotal_price?: string;
  total_tax?: string;
  current_total_tax?: string;
  total_discounts?: string;
  current_total_discounts?: string;
  total_line_items_price?: string;
  total_shipping_price_set?: { shop_money?: { amount?: string } };
  shipping_lines?: { tax_lines?: { price?: string }[] }[];
  line_items?: { gift_card?: boolean; price?: string; quantity?: number; current_quantity?: number }[];
  discount_codes?: { code: string; amount?: string; type?: string }[];
  email?: string | null;
  phone?: string | null;
  shipping_address?: { phone?: string | null } | null;
  billing_address?: { phone?: string | null } | null;
  customer?: { id: number | string; email?: string | null; phone?: string | null; first_name?: string | null; last_name?: string | null } | null;
  fulfillment_status?: string | null;
  fulfillments?: { status?: string | null; shipment_status?: string | null }[];
};

export type EngineSettings = { exclude_included_tax?: boolean; cod_gateway_pattern?: string };

export type OrderSnapshot = {
  shopify_order_id: number;
  name: string | null;
  created_at: string | null;
  updated_at: string | null;
  cancelled_at: string | null;
  financial_status: string | null;
  payment_method: "cod" | "prepaid" | "unknown";
  currency: string;
  customer: { id: number; email: string | null; phone: string | null; first_name: string | null; last_name: string | null } | null;
  gross_minor?: number;
  discounts_minor?: number;
  shipping_minor?: number;
  tax_excluded_minor: number;
  eligible_minor: number;
  discount_codes: { code: string; amount_minor: number }[];
  /** From Shopify only: "delivered" or "pending". Omitted when the payload carries no fulfilment data. */
  delivery_status?: "delivered" | "pending";
};

const PAID = new Set(["paid", "partially_refunded", "refunded", "partially_paid"]);

/**
 * Delivery comes from Shopify alone:
 *  - a fulfilment whose shipment status is "delivered" (carrier tracking or "Mark as delivered"), or
 *  - a cash-on-delivery order that is fully fulfilled AND marked paid — for COD the money is only
 *    collected at the door, so "paid" on a shipped COD order means it was delivered.
 * A prepaid order that is only fulfilled (shipped) is not treated as delivered.
 */
export function deliveryStatus(o: ShopifyOrderPayload, method: OrderSnapshot["payment_method"]): OrderSnapshot["delivery_status"] {
  if (o.fulfillments === undefined && o.fulfillment_status === undefined) return undefined;
  const live = (o.fulfillments ?? []).filter((f) => !["cancelled", "error", "failure"].includes(String(f.status ?? "")));
  if (live.some((f) => String(f.shipment_status ?? "").toLowerCase() === "delivered")) return "delivered";
  if (method === "cod" && o.fulfillment_status === "fulfilled" && PAID.has(String(o.financial_status ?? ""))) return "delivered";
  return "pending";
}

export function paymentMethod(gateways: string[] | undefined, pattern = "(cash|cod)"): OrderSnapshot["payment_method"] {
  const names = (gateways ?? []).filter(Boolean);
  if (names.length === 0) return "unknown";
  let re: RegExp;
  try { re = new RegExp(pattern, "i"); } catch { re = /(cash|cod)/i; }
  return names.some((n) => re.test(n)) ? "cod" : "prepaid";
}

/**
 * Eligible net merchandise = current subtotal (after discounts, edits and refunds)
 *   − gift-card lines − VAT included in item prices (when configured) .
 * Shipping is never part of the subtotal, so it is excluded by construction.
 */
export function mapShopifyOrder(o: ShopifyOrderPayload, s: EngineSettings = {}): OrderSnapshot {
  const id = Number(o.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error("Order payload has no valid id");
  const subtotal = toMinor(o.current_subtotal_price ?? o.subtotal_price ?? "0");

  const giftCards = (o.line_items ?? [])
    .filter((l) => l.gift_card)
    .reduce((sum, l) => sum + toMinor(l.price ?? "0") * Math.max(0, l.current_quantity ?? l.quantity ?? 0), 0);

  let taxExcluded = 0;
  if (o.taxes_included && s.exclude_included_tax !== false) {
    const totalTax = toMinor(o.current_total_tax ?? o.total_tax ?? "0");
    const shippingTax = (o.shipping_lines ?? [])
      .flatMap((l) => l.tax_lines ?? [])
      .reduce((sum, t) => sum + toMinor(t.price ?? "0"), 0);
    taxExcluded = Math.max(0, totalTax - shippingTax);
  }

  const eligible = Math.max(0, subtotal - giftCards - taxExcluded);
  const c = o.customer;
  const snapshot: OrderSnapshot = {
    shopify_order_id: id,
    name: o.name ?? null,
    created_at: o.created_at ?? null,
    updated_at: o.updated_at ?? null,
    cancelled_at: o.cancelled_at ?? null,
    financial_status: o.financial_status ?? null,
    payment_method: paymentMethod(o.payment_gateway_names, s.cod_gateway_pattern),
    currency: o.currency ?? "EGP",
    customer: c && c.id
      ? {
          id: Number(c.id),
          email: c.email ?? o.email ?? null,
          // Most COD customers only give a phone in the shipping address.
          phone: c.phone || o.phone || o.shipping_address?.phone || o.billing_address?.phone || null,
          first_name: c.first_name ?? null,
          last_name: c.last_name ?? null,
        }
      : null,
    tax_excluded_minor: taxExcluded,
    eligible_minor: eligible,
    discount_codes: (o.discount_codes ?? [])
      .filter((d) => d && d.code)
      .map((d) => ({ code: d.code.toUpperCase(), amount_minor: toMinor(d.amount ?? "0") })),
  };
  const delivery = deliveryStatus(o, snapshot.payment_method);
  if (delivery) snapshot.delivery_status = delivery;
  if (o.total_line_items_price !== undefined) snapshot.gross_minor = toMinor(o.total_line_items_price);
  const disc = o.current_total_discounts ?? o.total_discounts;
  if (disc !== undefined) snapshot.discounts_minor = toMinor(disc);
  const ship = o.total_shipping_price_set?.shop_money?.amount;
  if (ship !== undefined) snapshot.shipping_minor = toMinor(ship);
  return snapshot;
}
