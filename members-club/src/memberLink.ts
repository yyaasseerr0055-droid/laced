import { hmacSha256, safeEqual, toHex } from "./crypto";

/**
 * Personal wallet link: lets a member open their LACED Cash page from WhatsApp without signing in.
 * Token = "<customerId>.<expiry>.<hmac>" — it can only show that member's wallet and create a code from it.
 */
const LABEL = "laced-member-link/v1";

export async function makeMemberToken(secret: string, customerId: number, days = 30, nowSeconds = Math.floor(Date.now() / 1000)) {
  const exp = nowSeconds + days * 86400;
  const sig = toHex(await hmacSha256(secret, `${LABEL}.${customerId}.${exp}`)).slice(0, 32);
  return `${customerId}.${exp}.${sig}`;
}

export async function verifyMemberToken(secret: string, token: string | null, nowSeconds = Math.floor(Date.now() / 1000)) {
  const m = /^(\d{1,20})\.(\d{9,11})\.([0-9a-f]{32})$/.exec(token ?? "");
  if (!m || !secret) return null;
  const [, id, exp, sig] = m;
  if (Number(exp) < nowSeconds) return null;
  const expected = toHex(await hmacSha256(secret, `${LABEL}.${id}.${exp}`)).slice(0, 32);
  return safeEqual(expected, sig) ? Number(id) : null;
}

/** Egyptian mobile numbers → wa.me format (2010…); returns null if it doesn't look like a phone. */
export function waNumber(phone: string | null | undefined): string | null {
  let d = String(phone ?? "").replace(/\D/g, "");
  if (!d) return null;
  if (d.startsWith("0020")) d = d.slice(2);
  if (d.startsWith("01") && d.length === 11) d = "20" + d.slice(1);
  if (d.startsWith("1") && d.length === 10) d = "20" + d;
  return d.length >= 11 && d.length <= 15 ? d : null;
}

export function formatEgpPlain(minor: number) {
  const a = Math.abs(minor), c = a % 100;
  return `${Math.floor(a / 100).toLocaleString("en-US")}${c ? "." + String(c).padStart(2, "0") : ""}`;
}

export function walletMessage(o: { firstName?: string | null; orderName?: string | null; earnedMinor?: number | null; balanceMinor: number; url: string }) {
  const hi = o.firstName ? `أهلاً ${o.firstName} 👋` : "أهلاً 👋";
  const earned = o.earnedMinor && o.earnedMinor > 0
    ? `مبروك! أوردرك${o.orderName ? " " + o.orderName : ""} من LACED وصل، وكسبت EGP ${formatEgpPlain(o.earnedMinor)} LACED Cash 🎉`
    : "ده رصيد الـ LACED Cash بتاعك.";
  return [hi, earned, `رصيدك دلوقتي: EGP ${formatEgpPlain(o.balanceMinor)}`,
    "تقدر تستخدمه كخصم في أوردرك الجاي، من غير أي تسجيل، من هنا:", o.url].join("\n");
}
