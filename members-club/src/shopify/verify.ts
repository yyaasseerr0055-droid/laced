import { base64UrlDecode, hmacSha256, safeEqual, toBase64, toHex } from "../crypto";

/** Shopify webhook: X-Shopify-Hmac-Sha256 = base64(HMAC-SHA256(raw body, app client secret)). */
export async function verifyWebhook(rawBody: ArrayBuffer, header: string | null, secret: string): Promise<boolean> {
  if (!header || !secret) return false;
  return safeEqual(toBase64(await hmacSha256(secret, rawBody)), header.trim());
}

/**
 * Shopify app proxy signature: all query params except `signature`, sorted by key,
 * joined as key=value (repeated keys joined with ","), concatenated without separators,
 * hex HMAC-SHA256 with the app client secret. Also rejects stale timestamps (replay).
 */
export async function verifyAppProxy(
  url: URL, secret: string, nowSeconds = Math.floor(Date.now() / 1000), maxAgeSeconds = 300,
): Promise<{ ok: boolean; customerId: number | null; shop: string | null }> {
  const fail = { ok: false, customerId: null, shop: null };
  const signature = url.searchParams.get("signature");
  if (!signature || !secret) return fail;
  const grouped = new Map<string, string[]>();
  for (const [k, v] of url.searchParams) {
    if (k === "signature") continue;
    grouped.set(k, [...(grouped.get(k) ?? []), v]);
  }
  const message = [...grouped.keys()].sort().map((k) => `${k}=${grouped.get(k)!.join(",")}`).join("");
  const expected = toHex(await hmacSha256(secret, message));
  if (!safeEqual(expected, signature)) return fail;
  const ts = Number(url.searchParams.get("timestamp"));
  if (!Number.isFinite(ts) || Math.abs(nowSeconds - ts) > maxAgeSeconds) return fail;
  const raw = url.searchParams.get("logged_in_customer_id");
  const customerId = raw && /^\d+$/.test(raw) ? Number(raw) : null;
  return { ok: true, customerId, shop: url.searchParams.get("shop") };
}

/**
 * Customer account UI extension session token (JWT, HS256, signed with the app client secret).
 * Returns the numeric customer id from `sub` when valid.
 */
export async function verifySessionToken(
  token: string, opts: { secret: string; clientId: string; shop: string | string[]; nowSeconds?: number },
): Promise<{ customerId: number } | null> {
  const parts = token.split(".");
  if (parts.length !== 3 || !opts.secret) return null;
  const [h, p, sig] = parts;
  let header: { alg?: string }, claims: Record<string, unknown>;
  try {
    header = JSON.parse(new TextDecoder().decode(base64UrlDecode(h)));
    claims = JSON.parse(new TextDecoder().decode(base64UrlDecode(p)));
  } catch {
    return null;
  }
  if (header.alg !== "HS256") return null;
  const expected = toBase64(await hmacSha256(opts.secret, `${h}.${p}`))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  if (!safeEqual(expected, sig)) return null;
  const now = opts.nowSeconds ?? Math.floor(Date.now() / 1000);
  const leeway = 10;
  if (typeof claims.exp !== "number" || claims.exp + leeway < now) return null;
  if (typeof claims.nbf === "number" && claims.nbf - leeway > now) return null;
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(opts.clientId)) return null;
  const dest = String(claims.dest ?? "").replace(/^https?:\/\//, "").replace(/\/$/, "");
  const shops = (Array.isArray(opts.shop) ? opts.shop : [opts.shop]).map((s) => s.toLowerCase());
  if (!shops.includes(dest.toLowerCase())) return null;
  const m = /^gid:\/\/shopify\/Customer\/(\d+)$/.exec(String(claims.sub ?? ""));
  if (!m) return null;
  return { customerId: Number(m[1]) };
}
