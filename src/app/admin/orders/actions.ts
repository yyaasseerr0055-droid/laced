"use server";

import { redirect } from "next/navigation";
import { after } from "next/server";
import { bridgeEnabled, pushDeliveryEvents } from "@/lib/deliveryEvents";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin";
import { createServiceClient } from "@/lib/supabase";
import { safeUrl } from "@/lib/format";
import {
  IMAGE_BUCKET, cleanItem, cleanPhone, createOrderRecord, insertItems, validImage,
  type ItemInput, type OrderInput,
} from "@/lib/orders";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const opt = (fd: FormData, k: string) => str(fd, k) || null;

function readItems(fd: FormData, orderId?: string): { items: ItemInput[]; removedPaths: string[]; badImage: boolean } {
  const names = fd.getAll("item_name").map(String);
  const descs = fd.getAll("item_description").map(String);
  const vars = fd.getAll("item_variation").map(String);
  const qtys = fd.getAll("item_qty").map(String);
  const prices = fd.getAll("item_price").map(String);
  const images = fd.getAll("item_image");
  const keeps = fd.getAll("item_keep").map(String);
  const paths = fd.getAll("item_path").map(String);
  const items: ItemInput[] = [];
  const removedPaths: string[] = [];
  let badImage = false;
  names.forEach((n, i) => {
    const file = images[i] && typeof images[i] !== "string" ? (images[i] as File) : null;
    if (validImage(file)) badImage = true;
    const existing = paths[i] || null;
    const keep = keeps[i] === "1" && !!existing && !!orderId && existing.startsWith(`${orderId}/`) && !(file && file.size > 0);
    const it = cleanItem({
      product_name: n, description: descs[i], variation: vars[i], quantity: Number(qtys[i]), price: Number(prices[i]),
      image: file, keep_image_path: keep ? existing : null,
    });
    if (!it) { if (existing) removedPaths.push(existing); return; }
    if (existing && !keep) removedPaths.push(existing);
    items.push(it);
  });
  return { items, removedPaths, badImage };
}

function readOrder(fd: FormData): { order: OrderInput; phoneOk: boolean } {
  const phone = cleanPhone(str(fd, "customer_phone"));
  const p2raw = str(fd, "additional_phone");
  const p2 = p2raw ? cleanPhone(p2raw) : null;
  return {
    phoneOk: !!phone && (!p2raw || !!p2),
    order: {
      customer_name: str(fd, "customer_name").slice(0, 120),
      customer_phone: phone ?? str(fd, "customer_phone"),
      additional_phone: p2,
      address: str(fd, "address").slice(0, 500),
      area_id: opt(fd, "area_id"),
      customer_location_link: safeUrl(str(fd, "customer_location_link")),
      notes: opt(fd, "notes")?.slice(0, 500) ?? null,
      delivery_instructions: opt(fd, "delivery_instructions")?.slice(0, 500) ?? null,
      delivery_date: opt(fd, "delivery_date"),
      ...(bridgeEnabled() ? { store_order_ref: opt(fd, "store_order_ref")?.replace(/\s+/g, "").slice(0, 40) ?? null } : {}),
    },
  };
}

export type FormResult = { error?: string } | undefined;

export async function createOrder(fd: FormData): Promise<FormResult> {
  await requireAdmin();
  const { order, phoneOk } = readOrder(fd);
  const { items, badImage } = readItems(fd);
  if (!order.customer_name || !order.customer_phone || !order.address) return { error: "fields" };
  if (!phoneOk) return { error: "phone" };
  if (items.length === 0) return { error: "items" };
  if (badImage) return { error: "image" };

  const db = createServiceClient();
  const res = await createOrderRecord(db, order, items, opt(fd, "courier_id"));
  if (!res.id) return { error: "save" };

  revalidatePath("/admin", "layout");
  redirect(`/admin/orders/${res.id}?ok=created`);
}

export async function updateOrder(id: string, fd: FormData): Promise<FormResult> {
  await requireAdmin();
  const { order, phoneOk } = readOrder(fd);
  const { items, removedPaths, badImage } = readItems(fd, id);
  if (!order.customer_name || !order.customer_phone || !order.address) return { error: "fields" };
  if (!phoneOk) return { error: "phone" };
  if (items.length === 0) return { error: "items" };
  if (badImage) return { error: "image" };

  const db = createServiceClient();
  after(() => pushDeliveryEvents(id));
  const { error } = await db.from("orders").update(order).eq("id", id);
  if (error) return { error: "save" };
  await db.from("order_items").delete().eq("order_id", id);
  const itemsError = await insertItems(db, id, items);
  if (itemsError) return { error: "save" };
  if (removedPaths.length) await db.storage.from(IMAGE_BUCKET).remove(removedPaths.filter((p) => p.startsWith(`${id}/`)));

  revalidatePath("/admin", "layout");
  redirect(`/admin/orders/${id}?ok=updated`);
}

/** Assign or reassign. `back` lets the orders list reuse this without leaving the page. */
export async function assignOrder(id: string, back: string | null, fd: FormData) {
  await requireAdmin();
  const courier = str(fd, "courier_id");
  const dest = back && back.startsWith("/admin") ? back : `/admin/orders/${id}`;
  const sep = dest.includes("?") ? "&" : "?";
  if (!courier) redirect(dest);
  const { error } = await createServiceClient().rpc("assign_order", {
    p_order_id: id,
    p_courier_id: courier,
    p_actor_name: "admin",
    p_note: opt(fd, "note"),
  });
  revalidatePath("/admin", "layout");
  redirect(`${dest}${sep}${error ? "err=assign" : "ok=assigned"}`);
}

export async function changeStatus(id: string, back: string | null, fd: FormData) {
  await requireAdmin();
  after(() => pushDeliveryEvents(id));
  const status = str(fd, "status");
  const { error } = await createServiceClient().rpc("change_order_status", {
    p_order_id: id,
    p_new_status: status,
    p_actor_type: "admin",
    p_actor_name: "admin",
    p_reason_id: opt(fd, "reason_id"),
    p_note: opt(fd, "note"),
    p_new_date: opt(fd, "new_date"),
  });
  revalidatePath("/admin", "layout");
  const dest = back && back.startsWith("/admin") ? back : `/admin/orders/${id}`;
  const sep = dest.includes("?") ? "&" : "?";
  redirect(`${dest}${sep}${error ? "err=status" : "ok=status"}`);
}

/** Admin confirms the courier's cash for a delivered order was received (or undoes it). */
export async function confirmPayment(id: string, confirmed: boolean) {
  await requireAdmin();
  if (!bridgeEnabled()) redirect(`/admin/orders/${id}`);
  after(() => pushDeliveryEvents(id));
  const { error } = await createServiceClient().rpc("confirm_order_payment", {
    p_order_id: id, p_confirmed: confirmed, p_actor_name: "admin",
  });
  revalidatePath("/admin", "layout");
  redirect(`/admin/orders/${id}?${error ? "err=payment" : "ok=payment"}`);
}
