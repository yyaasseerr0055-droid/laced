"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { pushDeliveryEvents } from "@/lib/deliveryEvents";
import { createServiceClient } from "@/lib/supabase";
import { checkPin, makeSession } from "@/lib/secure";
import { COURIER_COOKIE, getCourierByToken, getCourierSession } from "@/lib/courier";
import { safeUrl } from "@/lib/format";

export async function verifyPin(token: string, fd: FormData) {
  const courier = await getCourierByToken(token);
  if (!courier || !courier.active) redirect(`/c/${token}`);
  const pin = String(fd.get("pin") ?? "").replace(/\D/g, "").slice(0, 4);
  const db = createServiceClient();

  if (courier.pin_locked_until && new Date(courier.pin_locked_until) > new Date()) redirect(`/c/${token}?e=locked`);

  if (pin.length === 4 && (await checkPin(pin, courier.pin_hash))) {
    await db.from("couriers").update({ pin_failed_count: 0, pin_locked_until: null }).eq("id", courier.id);
    (await cookies()).set(COURIER_COOKIE, await makeSession(courier.id), {
      httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 30,
    });
    redirect(`/c/${token}`);
  }

  const failed = courier.pin_failed_count + 1;
  if (failed >= 5) {
    await db.from("couriers").update({ pin_failed_count: 0, pin_locked_until: new Date(Date.now() + 15 * 60000).toISOString() }).eq("id", courier.id);
    redirect(`/c/${token}?e=locked`);
  }
  await db.from("couriers").update({ pin_failed_count: failed }).eq("id", courier.id);
  redirect(`/c/${token}?e=pin`);
}

export async function lockApp(token: string) {
  (await cookies()).delete(COURIER_COOKIE);
  redirect(`/c/${token}`);
}

export async function setCourierLanguage(token: string, lang: "ar" | "en") {
  const courier = await getCourierSession(token);
  if (!courier) redirect(`/c/${token}`);
  await createServiceClient().from("couriers").update({ language: lang }).eq("id", courier.id);
  revalidatePath(`/c/${token}`);
}

export async function saveLocation(token: string, orderId: string, tab: string, fd: FormData) {
  const courier = await getCourierSession(token);
  if (!courier) redirect(`/c/${token}`);
  const value = String(fd.get("value") ?? "").trim().slice(0, 1000);
  const patch = safeUrl(value) ? { customer_location_link: value } : { courier_notes: value || null };
  await createServiceClient().from("orders").update(patch).eq("id", orderId).eq("courier_id", courier.id);
  redirect(`/c/${token}?tab=${tab}&saved=${orderId}`);
}

export async function courierStatus(token: string, orderId: string, tab: string, fd: FormData) {
  const courier = await getCourierSession(token);
  if (!courier) redirect(`/c/${token}`);
  after(() => pushDeliveryEvents(orderId));
  const { error } = await createServiceClient().rpc("change_order_status", {
    p_order_id: orderId,
    p_new_status: String(fd.get("status") ?? ""),
    p_actor_type: "courier",
    p_actor_id: courier.id,
    p_actor_name: courier.name,
    p_reason_id: String(fd.get("reason_id") ?? "") || null,
    p_note: String(fd.get("note") ?? "").trim().slice(0, 500) || null,
    p_new_date: String(fd.get("new_date") ?? "") || null,
  });
  revalidatePath(`/c/${token}`);
  redirect(`/c/${token}?tab=${tab}${error ? "&err=1" : ""}`);
}
