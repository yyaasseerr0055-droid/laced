"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin";
import { createServiceClient } from "@/lib/supabase";
import { hashPin, randomPin, randomToken } from "@/lib/secure";

export type CourierResult = {
  ok?: boolean;
  error?: string;
  name?: string;
  phone?: string | null;
  lang?: "ar" | "en";
  link?: string;
  pin?: string;
  note?: "pin" | "link" | "created";
};

async function origin() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

export async function createCourier(_prev: CourierResult, fd: FormData): Promise<CourierResult> {
  await requireAdmin();
  const name = String(fd.get("name") ?? "").trim();
  const phone = String(fd.get("phone") ?? "").trim() || null;
  const language = fd.get("language") === "en" ? "en" : "ar";
  if (!name) return { error: "name" };
  const pin = randomPin();
  const { data, error } = await createServiceClient()
    .from("couriers")
    .insert({ name, phone, language, pin_hash: await hashPin(pin) })
    .select("id,access_token")
    .single();
  if (error || !data) return { error: "save" };
  revalidatePath("/admin/couriers");
  return { ok: true, name, phone, lang: language, link: `${await origin()}/c/${data.access_token}`, pin, note: "created" };
}

export async function resetPin(id: string, _prev: CourierResult, _fd: FormData): Promise<CourierResult> {
  await requireAdmin();
  void _fd;
  const pin = randomPin();
  const { data, error } = await createServiceClient()
    .from("couriers")
    .update({ pin_hash: await hashPin(pin), pin_failed_count: 0, pin_locked_until: null })
    .eq("id", id)
    .select("name,phone,language,access_token")
    .single();
  if (error || !data) return { error: "save" };
  return { ok: true, name: data.name, phone: data.phone, lang: data.language, link: `${await origin()}/c/${data.access_token}`, pin, note: "pin" };
}

export async function newLink(id: string, _prev: CourierResult, _fd: FormData): Promise<CourierResult> {
  await requireAdmin();
  void _fd;
  const pin = randomPin();
  const { data, error } = await createServiceClient()
    .from("couriers")
    .update({ access_token: randomToken(), pin_hash: await hashPin(pin), pin_failed_count: 0, pin_locked_until: null })
    .eq("id", id)
    .select("name,phone,language,access_token")
    .single();
  if (error || !data) return { error: "save" };
  return { ok: true, name: data.name, phone: data.phone, lang: data.language, link: `${await origin()}/c/${data.access_token}`, pin, note: "link" };
}

export async function toggleCourier(id: string, active: boolean) {
  await requireAdmin();
  await createServiceClient().from("couriers").update({ active }).eq("id", id);
  revalidatePath("/admin/couriers");
}
