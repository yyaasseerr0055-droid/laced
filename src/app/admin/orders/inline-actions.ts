"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin";
import { createServiceClient } from "@/lib/supabase";

const QUICK = ["out_for_delivery", "delivered", "unavailable"];

export async function assignInline(orderId: string, courierId: string): Promise<boolean> {
  await requireAdmin();
  if (!orderId || !courierId) return false;
  const { error } = await createServiceClient().rpc("assign_order", {
    p_order_id: orderId, p_courier_id: courierId, p_actor_name: "admin", p_note: null,
  });
  revalidatePath("/admin", "layout");
  return !error;
}

/** Only statuses that need no extra details (no reason, no date) can be changed from the list. */
export async function statusInline(orderId: string, status: string): Promise<boolean> {
  await requireAdmin();
  if (!orderId || !QUICK.includes(status)) return false;
  const { error } = await createServiceClient().rpc("change_order_status", {
    p_order_id: orderId, p_new_status: status, p_actor_type: "admin", p_actor_name: "admin",
    p_reason_id: null, p_note: null, p_new_date: null,
  });
  revalidatePath("/admin", "layout");
  return !error;
}
