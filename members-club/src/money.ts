// All money is handled as integer piastres (1 EGP = 100). Never use floating point for amounts.

const DECIMAL = /^(-)?(\d+)(?:\.(\d+))?$/;

/** Parse a decimal amount like "1234.50" (as Shopify sends it) into integer piastres. */
export function toMinor(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === "") return 0;
  const text = typeof value === "number" ? numberToPlain(value) : String(value).trim();
  const m = DECIMAL.exec(text);
  if (!m) throw new Error(`Invalid money amount: ${text}`);
  const [, neg, whole, fracRaw = ""] = m;
  // Round half-up on the third decimal if one is ever present.
  const frac = (fracRaw + "000").slice(0, 3);
  let minor = Number(whole) * 100 + Number(frac.slice(0, 2));
  if (Number(frac[2]) >= 5) minor += 1;
  if (!Number.isSafeInteger(minor)) throw new Error("Amount too large");
  return neg ? -minor : minor;
}

function numberToPlain(n: number): string {
  if (!Number.isFinite(n)) throw new Error("Invalid money amount");
  // Numbers only ever come from trusted config; render without exponent.
  return n.toFixed(2);
}

/** 15000 -> "150.00" (for Shopify API inputs). */
export function minorToDecimal(minor: number): string {
  if (!Number.isSafeInteger(minor)) throw new Error("Amount must be an integer number of piastres");
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(minor);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** 25000 -> "EGP 250"; 25050 -> "EGP 250.50". */
export function formatEGP(minor: number): string {
  const abs = Math.abs(minor);
  const pounds = Math.floor(abs / 100).toLocaleString("en-US");
  const pia = abs % 100;
  return `${minor < 0 ? "-" : ""}EGP ${pounds}${pia ? "." + String(pia).padStart(2, "0") : ""}`;
}

/** Cashback = eligible × rate, rounded down to the piastre (same rule as the database). */
export function cashbackMinor(eligibleMinor: number, rateBps: number): number {
  if (eligibleMinor <= 0 || rateBps <= 0) return 0;
  return Math.floor((eligibleMinor * rateBps) / 10000);
}
