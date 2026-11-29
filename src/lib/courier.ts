import "server-only";
import { cookies } from "next/headers";
import { createServiceClient } from "@/lib/supabase";
import { readSession } from "@/lib/secure";

export type Courier = {
  id: string; name: string; language: "ar" | "en"; active: boolean; phone: string | null;
  pin_hash: string | null; pin_failed_count: number; pin_locked_until: string | null;
};

export const COURIER_COOKIE = "cs";

export async function getCourierByToken(token: string): Promise<Courier | null> {
  if (!/^[0-9a-f]{20,80}$/.test(token)) return null;
  const { data } = await createServiceClient()
    .from("couriers")
    .select("id,name,language,active,phone,pin_hash,pin_failed_count,pin_locked_until")
    .eq("access_token", token)
    .maybeSingle();
  return (data as Courier | null) ?? null;
}

/** The courier for this link, but only if they are active AND have entered the PIN on this device. */
export async function getCourierSession(token: string): Promise<Courier | null> {
  const courier = await getCourierByToken(token);
  if (!courier || !courier.active) return null;
  const id = await readSession((await cookies()).get(COURIER_COOKIE)?.value);
  return id === courier.id ? courier : null;
}
