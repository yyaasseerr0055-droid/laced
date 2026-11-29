// Plain text helpers for reading customer messages (Egyptian Arabic, Arabic, English, Arabizi).
// Pure functions: no server-only imports so they can be tested anywhere.

/** Arabic-Indic and Persian digits -> 0-9 */
export function latinDigits(s: string): string {
  return s
    .replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06f0));
}

/** For comparing Arabic words: no diacritics, unified letter forms, lower case, latin digits. */
export function norm(s: string): string {
  return latinDigits(s)
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Egyptian mobile in any common spelling -> 01XXXXXXXXX, or null. */
export function toEgMobile(raw: string): string | null {
  let d = latinDigits(raw).replace(/\D/g, "");
  if (d.startsWith("0020")) d = d.slice(4);
  else if (d.startsWith("20") && d.length === 12) d = d.slice(2);
  if (d.length === 10 && d.startsWith("1")) d = "0" + d;
  return /^01[0125]\d{8}$/.test(d) ? d : null;
}

/** Every valid Egyptian mobile number in the text, in order, without repeats. */
export function findPhones(text: string): string[] {
  const t = latinDigits(text);
  const found: string[] = [];
  const re = /(?:\+|00)?\d[\d\s\-().]{8,18}\d/g;
  for (const m of t.matchAll(re)) {
    const p = toEgMobile(m[0]);
    if (p && !found.includes(p)) found.push(p);
  }
  return found;
}

const MAP_HOST = /(?:maps\.app\.goo\.gl|goo\.gl\/maps|google\.[a-z.]+\/maps|maps\.google\.|g\.co\/kgs|waze\.com|maps\.apple\.com|share\.google|what3words)/i;

/** Map links in the text (Google Maps, Waze, Apple Maps). */
export function findMapLinks(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/https?:\/\/[^\s<>"')\]]+/gi)) {
    const url = m[0].replace(/[.,;:!؟،]+$/, "");
    if (MAP_HOST.test(url) && !out.includes(url)) out.push(url);
  }
  return out;
}

const PRICE_WORDS = "(?:so3r|so3ar|se3r|el so3r|سعر|السعر|الاجمالي|الإجمالي|اجمالي|إجمالي|المطلوب|المبلغ|الحساب|كاش|price|total|cod|amount|cash)";
const CURRENCY = "(?:جنيه|جنية|ج\\.?\\s?م|جم|ج|egp|le|l\\.e|pounds?)";

/** Amounts in the text that are clearly prices (next to a price word or a currency). */
export function findPrices(text: string): number[] {
  const t = latinDigits(text).replace(/(\d),(\d{3})/g, "$1$2");
  const out: number[] = [];
  const push = (s: string) => {
    const n = Number(s);
    if (Number.isFinite(n) && n > 0 && n < 1_000_000 && !out.includes(n)) out.push(n);
  };
  for (const m of t.matchAll(new RegExp(`(\\d+(?:\\.\\d+)?)\\s*${CURRENCY}(?![\\p{L}])`, "giu"))) push(m[1]);
  for (const m of t.matchAll(new RegExp(`${PRICE_WORDS}\\s*[:：=\\-]?\\s*(\\d+(?:\\.\\d+)?)`, "giu"))) push(m[1]);
  return out;
}

export function findQuantity(text: string): number | null {
  const t = latinDigits(text);
  if (/قطعتين|قطعتان|زوجين|اتنين قطع|اثنين قطع/.test(t)) return 2;
  const m =
    t.match(/(\d{1,3})\s*(?:قطعة|قطع|حتة|حته|pcs?|pieces?|زوج|ازواج|أزواج|pairs?|وحدة|وحدات|units?)/i) ||
    t.match(/(?:الكمية|كمية|عدد|qty|quantity)\s*[:：=\-]?\s*(\d{1,3})/i) ||
    t.match(/(?:x|×)\s*(\d{1,3})\b/i);
  return m ? Math.min(999, Math.max(1, Number(m[1]))) : null;
}

function afterLabel(text: string, labels: string): string | null {
  const re = new RegExp(`(?:${labels})\\s*[:：\\-]\\s*([^\\n]+)`, "i");
  const m = text.match(re);
  return m ? m[1].trim() : null;
}

export function findName(text: string): string | null {
  const v = afterLabel(text, "الاسم|اسم العميل|اسم|name|customer name|customer");
  return v && !/\d{6,}/.test(latinDigits(v)) ? v.slice(0, 80) : null;
}

export function findAddress(text: string): string | null {
  const v = afterLabel(text, "العنوان|عنوان|address|addr");
  return v ? v.slice(0, 300) : null;
}

export type Baseline = {
  phones: string[];
  links: string[];
  prices: number[];
  quantity: number | null;
  name: string | null;
  address: string | null;
};

export function baseline(text: string): Baseline {
  return {
    phones: findPhones(text),
    links: findMapLinks(text),
    prices: findPrices(text),
    quantity: findQuantity(text),
    name: findName(text),
    address: findAddress(text),
  };
}

/** True if the text contains this number as a whole number (any digit script, commas ignored). */
export function textHasNumber(text: string, n: number): boolean {
  const t = latinDigits(text).replace(/(\d),(\d{3})/g, "$1$2");
  return new RegExp(`(?<![\\d.])${String(n).replace(".", "\\.")}(?![\\d])`).test(t);
}

/** Share of the words of `value` that also appear in `text` (0..1). Used to catch invented text. */
export function wordOverlap(value: string, text: string): number {
  const words = norm(value).split(" ").filter((w) => w.length > 1);
  if (words.length === 0) return 0;
  const hay = " " + norm(text) + " ";
  const hit = words.filter((w) => hay.includes(w)).length;
  return hit / words.length;
}

export type AreaRow = { id: string; name_ar: string; name_en: string; governorate: string | null };

/** Find the area mentioned in the given strings. Longest names first, so "مدينة نصر" beats "نصر". */
export function matchArea(areas: AreaRow[], ...sources: (string | null | undefined)[]): AreaRow | null {
  const hay = " " + sources.filter(Boolean).map((s) => norm(String(s))).join(" | ") + " ";
  const list = areas
    .flatMap((a) => [
      { a, n: norm(a.name_ar) },
      { a, n: norm(a.name_en) },
    ])
    .filter((x) => x.n.length > 1)
    .sort((x, y) => y.n.length - x.n.length);
  for (const { a, n } of list) if (hay.includes(" " + n + " ")) return a;
  return null;
}
