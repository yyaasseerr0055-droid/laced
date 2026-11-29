"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin";
import { createServiceClient } from "@/lib/supabase";

type Item = { product_name: string; size: string | null; quantity: number; price: number };

function str(fd: FormData, k: string) {
  return String(fd.get(k) ?? "").trim();
}
function opt(fd: FormData, k: string) {
  const v = str(fd, k);
  return v === "" ? null : v;
}

function readItems(fd: FormData): Item[] {
  const names = fd.getAll("item_name").map(String);
  const sizes = fd.getAll("item_size").map(String);
  const qtys = fd.getAll("item_qty").map(String);
  const prices = fd.getAll("item_price").map(String);
  const out: Item[] = [];
  names.forEach((n, i) => {
    const name = n.trim();
    if (!name) return;
    out.push({
      product_name: name,
      size: (sizes[i] ?? "").trim() || null,
      quantity: Math.max(1, parseInt(qtys[i] ?? "1", 10) || 1),
      price: Math.max(0, Number(prices[i] ?? 0) || 0),
    });
  });
  return out;
}

function readOrder(fd: FormData) {
  return {
    customer_name: str(fd, "customer_name"),
    customer_phone: str(fd, "customer_phone"),
    address: str(fd, "address"),
    area_id: opt(fd, "area_id"),
    customer_location_link: opt(fd, "customer_location_link"),
    notes: opt(fd, "notes"),
    delivery_date: opt(fd, "delivery_date"),
  };
}

export async function createOrder(fd: FormData) {
  await requireAdmin();
  const order = readOrder(fd);
  const items = readItems(fd);
  if (!order.customer_name || !order.customer_phone || !order.address) redirect("/admin/orders/new?error=fields");
  if (items.length === 0) redirect("/admin/orders/new?error=items");

  const db = createServiceClient();
  const { data, error } = await db
    .from("orders")
    .insert({ ...order, created_by: "admin" })
    .select("id")
    .single();
  if (error || !data) redirect("/admin/orders/new?error=save");

  const { error: itemsError } = await db.from("order_items").insert(items.map((i) => ({ ...i, order_id: data.id })));
  if (itemsError) redirect("/admin/orders/new?error=save");

  const courier = opt(fd, "courier_id");
  if (courier) await db.rpc("assign_order", { p_order_id: data.id, p_courier_id: courier, p_actor_name: "admin" });

  revalidatePath("/admin", "layout");
  redirect(`/admin/orders/${data.id}`);
}

export async function updateOrder(id: string, fd: FormData) {
  await requireAdmin();
  const order = readOrder(fd);
  const items = readItems(fd);
  if (!order.customer_name || !order.customer_phone || !order.address) redirect(`/admin/orders/${id}/edit?error=fields`);
  if (items.length === 0) redirect(`/admin/orders/${id}/edit?error=items`);

  const db = createServiceClient();
  const { error } = await db.from("orders").update(order).eq("id", id);
  if (error) redirect(`/admin/orders/${id}/edit?error=save`);
  await db.from("order_items").delete().eq("order_id", id);
  const { error: itemsError } = await db.from("order_items").insert(items.map((i) => ({ ...i, order_id: id })));
  if (itemsError) redirect(`/admin/orders/${id}/edit?error=save`);

  revalidatePath("/admin", "layout");
  redirect(`/admin/orders/${id}`);
}

export async function assignOrder(id: string, fd: FormData) {
  await requireAdmin();
  const courier = str(fd, "courier_id");
  if (!courier) redirect(`/admin/orders/${id}`);
  const { error } = await createServiceClient().rpc("assign_order", {
    p_order_id: id,
    p_courier_id: courier,
    p_actor_name: "admin",
    p_note: opt(fd, "note"),
  });
  revalidatePath("/admin", "layout");
  redirect(`/admin/orders/${id}${error ? "?error=assign" : ""}`);
}

export async function changeStatus(id: string, fd: FormData) {
  await requireAdmin();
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
  redirect(`/admin/orders/${id}${error ? `?error=${encodeURIComponent(error.message)}` : ""}`);
}
