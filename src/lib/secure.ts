import "server-only";

const enc = new TextEncoder();
const toHex = (b: ArrayBuffer | Uint8Array) =>
  Array.from(b instanceof Uint8Array ? b : new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");
const fromHex = (h: string) => new Uint8Array((h.match(/.{2}/g) ?? []).map((x) => parseInt(x, 16)));

export function randomToken(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(24)));
}

export function randomPin(): string {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 10000;
  return String(n).padStart(4, "0");
}

async function pbkdf2(pin: string, salt: Uint8Array, iterations: number) {
  const key = await crypto.subtle.importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"]);
  return crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, key, 256);
}

export async function hashPin(pin: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iterations = 10000;
  return `pbkdf2$${iterations}$${toHex(salt)}$${toHex(await pbkdf2(pin, salt, iterations))}`;
}

export async function checkPin(pin: string, stored: string | null): Promise<boolean> {
  if (!stored) return false;
  const [kind, it, salt, hash] = stored.split("$");
  if (kind !== "pbkdf2") return false;
  const got = toHex(await pbkdf2(pin, fromHex(salt), Number(it)));
  let diff = got.length ^ hash.length;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ (hash.charCodeAt(i) || 0);
  return diff === 0;
}

async function hmac(value: string) {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  const key = await crypto.subtle.importKey("raw", enc.encode(`courier-session:${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toHex(await crypto.subtle.sign("HMAC", key, enc.encode(value)));
}

export async function makeSession(courierId: string, days = 30): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + days * 86400;
  const body = `${courierId}.${exp}`;
  return `${body}.${await hmac(body)}`;
}

/** Returns the courier id if the session value is genuine and not expired. */
export async function readSession(value: string | undefined): Promise<string | null> {
  if (!value) return null;
  const [id, exp, sig] = value.split(".");
  if (!id || !exp || !sig) return null;
  if (Number(exp) < Date.now() / 1000) return null;
  const good = await hmac(`${id}.${exp}`);
  if (good.length !== sig.length) return null;
  let diff = 0;
  for (let i = 0; i < good.length; i++) diff |= good.charCodeAt(i) ^ sig.charCodeAt(i);
  return diff === 0 ? id : null;
}
