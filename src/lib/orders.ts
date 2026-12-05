import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toEgMobile } from "@/lib/textTools";

export const IMAGE_BUCKET = "order-images";
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const OK_TYPES = ["image/jpeg", "image/png", "image/webp"];

export type ItemInput = {
  product_name: string;
  description: string | null;
  variation: string | null;
  quantity: number;
  price: number;
  /** File to upload for this item (optional) */
  image?: File | null;
  /** Existing stored image path to keep (edit only) */
  keep_image_path?: string | null;
};

export type OrderInput = {
  customer_name: string;
  customer_phone: string;
  additional_phone: string | null;
  address: string;
  area_id: string | null;
  customer_location_link: string | null;
  notes: string | null;
  delivery_instructions: string | null;
  /** Optional online-store order number (e.g. Shopify "#1042"), used by the loyalty integration. */
  store_order_ref?: string | null;
  delivery_date: string | null;
};

export function cleanPhone(raw: string): string | null {
  const eg = toEgMobile(raw);
  if (eg) return eg;
  const d = raw.replace(/[^\d+]/g, "");
  // Allow other numbers (landlines / foreign) if they look like a phone number.
  return /^\+?\d{8,15}$/.test(d) ? d : null;
}

export function cleanItem(i: Partial<ItemInput>): ItemInput | null {
  const typed = String(i.product_name ?? "").trim().slice(0, 200);
  const variation = String(i.variation ?? "").trim().slice(0, 200) || null;
  const hasPhoto = !!(i.image && i.image.size > 0) || !!i.keep_image_path;
  // The product name is optional: a photo, a size/variation or a price is enough.
  if (!typed && !variation && !hasPhoto && !(Number(i.price) > 0)) return null;
  const name = typed || variation || "منتج";
  return {
    product_name: name,
    description: String(i.description ?? "").trim().slice(0, 1000) || null,
    variation,
    quantity: Math.min(999, Math.max(1, Math.floor(Number(i.quantity) || 1))),
    price: Math.min(10_000_000, Math.max(0, Number(i.price) || 0)),
    image: i.image && i.image.size > 0 ? i.image : null,
    keep_image_path: i.keep_image_path ?? null,
  };
}

export function validImage(f: File | null | undefined): string | null {
  if (!f || f.size === 0) return null;
  if (!OK_TYPES.includes(f.type)) return "type";
  if (f.size > MAX_IMAGE_BYTES) return "size";
  return null;
}

/** Insert the items of an order and upload their images. Returns an error code or null. */
export async function insertItems(db: SupabaseClient, orderId: string, items: ItemInput[]): Promise<string | null> {
  const base = Date.now();
  const rows = items.map((i, idx) => ({
    order_id: orderId,
    created_at: new Date(base + idx).toISOString(),
    product_name: i.product_name,
    description: i.description,
    variation: i.variation,
    quantity: i.quantity,
    price: i.price,
    image_path: i.keep_image_path && i.keep_image_path.startsWith(`${orderId}/`) ? i.keep_image_path : null,
  }));
  const { data, error } = await db.from("order_items").insert(rows).select("id");
  if (error || !data || data.length !== rows.length) return "save";

  // `select` returns rows in insertion order for a single multi-row insert.
  for (let idx = 0; idx < items.length; idx++) {
    const file = items[idx].image;
    if (!file || validImage(file)) continue;
    const itemId = data[idx].id as string;
    const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
    const path = `${orderId}/${itemId}.${ext}`;
    const up = await db.storage.from(IMAGE_BUCKET).upload(path, await file.arrayBuffer(), { contentType: file.type, upsert: true });
    if (!up.error) await db.from("order_items").update({ image_path: path }).eq("id", itemId);
  }
  return null;
}

export async function createOrderRecord(
  db: SupabaseClient,
  order: OrderInput,
  items: ItemInput[],
  courierId: string | null,
): Promise<{ id: string; error?: undefined } | { id?: undefined; error: string }> {
  const { data, error } = await db.from("orders").insert({ ...order, created_by: "admin" }).select("id").single();
  if (error || !data) return { error: "save" };
  const itemsError = await insertItems(db, data.id, items);
  if (itemsError) {
    await db.from("orders").delete().eq("id", data.id);
    return { error: itemsError };
  }
  if (courierId) {
    const { error: aErr } = await db.rpc("assign_order", { p_order_id: data.id, p_courier_id: courierId, p_actor_name: "admin" });
    if (aErr) return { id: data.id, error: undefined };
  }
  return { id: data.id };
}

export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true; // non-browser or same-origin GET-like navigation
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
