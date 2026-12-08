import "server-only";
import { createServiceClient } from "@/lib/supabase";

/**
 * Optional bridge to the LACED Members Club loyalty service.
 * Off unless LOYALTY_BRIDGE=on (set it only AFTER migration 008 is applied).
 * Every status / cash change is already written to delivery_events_outbox by a database trigger;
 * this just pushes it right away. If the push fails, the loyalty service collects it from the
 * outbox on its next scheduled run, so deliveries are never lost and couriers are never slowed down.
 */
export function bridgeEnabled(): boolean {
  return process.env.LOYALTY_BRIDGE === "on";
}

const enc = new TextEncoder();
async function sign(secret: string, body: string, t: number) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(`${t}.${body}`));
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmacHex(key: string, msg: string) {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", k, enc.encode(msg));
  return Array.from(new Uint8Array(mac), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function pushDeliveryEvents(orderId: string): Promise<void> {
  const url = process.env.LOYALTY_HOOK_URL;
  // Same derivation as the members-club Worker, so no extra secret has to be shared by hand.
  const base = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const secret = process.env.LOYALTY_HOOK_SECRET || (base ? await hmacHex(base, "laced-members-club/delivery-hook/v1") : "");
  if (!bridgeEnabled() || !url || !secret) return;
  try {
    const { data } = await createServiceClient().rpc("pending_delivery_events_for_order", { p_order_id: orderId });
    if (!Array.isArray(data) || data.length === 0) return;
    const body = JSON.stringify({ events: data });
    const t = Math.floor(Date.now() / 1000);
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Laced-Signature": `t=${t},v1=${await sign(secret, body, t)}` },
      body,
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Safe to ignore: the outbox keeps the event until the loyalty service confirms it.
  }
}
