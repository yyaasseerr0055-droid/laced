import { hmacSha256, safeEqual, toHex } from "./crypto";

/**
 * Server-to-server signature between the Delivery Manager and the loyalty service.
 * Header: X-Laced-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>
 */
export async function signDelivery(secret: string, body: string, t = Math.floor(Date.now() / 1000)): Promise<string> {
  return `t=${t},v1=${toHex(await hmacSha256(secret, `${t}.${body}`))}`;
}

export async function verifyDelivery(
  secret: string, body: string, header: string | null, nowSeconds = Math.floor(Date.now() / 1000), tolerance = 300,
): Promise<boolean> {
  if (!secret || !header) return false;
  const parts = Object.fromEntries(header.split(",").map((kv) => kv.trim().split("=") as [string, string]));
  const t = Number(parts.t);
  if (!Number.isFinite(t) || Math.abs(nowSeconds - t) > tolerance || !parts.v1) return false;
  return safeEqual(toHex(await hmacSha256(secret, `${t}.${body}`)), parts.v1);
}
