export function money(value: number | string | null | undefined): string {
  const n = Number(value ?? 0);
  return n.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

export function dateLabel(value: string | Date | null | undefined, lang: "ar" | "en"): string {
  if (!value) return "";
  const d = typeof value === "string" ? new Date(value.length === 10 ? `${value}T12:00:00` : value) : value;
  return d.toLocaleDateString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "Africa/Cairo",
  });
}

export function dateTimeLabel(value: string | Date, lang: "ar" | "en"): string {
  const d = typeof value === "string" ? new Date(value) : value;
  return d.toLocaleString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Africa/Cairo",
  });
}

/** Egyptian number -> international digits without + (e.g. 01012345678 -> 201012345678) */
export function intlPhone(raw: string): string {
  let d = raw.replace(/[^\d]/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.startsWith("20")) return d;
  if (d.startsWith("0")) return "20" + d.slice(1);
  if (d.length === 10 && d.startsWith("1")) return "20" + d;
  return d;
}

export function telHref(raw: string): string {
  return `tel:+${intlPhone(raw)}`;
}

export function waHref(raw: string, message?: string): string {
  const q = message ? `?text=${encodeURIComponent(message)}` : "";
  return `https://wa.me/${intlPhone(raw)}${q}`;
}

export function waWebHref(raw: string, message?: string): string {
  const q = message ? `&text=${encodeURIComponent(message)}` : "";
  return `https://web.whatsapp.com/send?phone=${intlPhone(raw)}${q}`;
}

export function safeUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const v = raw.trim();
  if (!/^https?:\/\//i.test(v)) return null;
  return v;
}

export function cairoToday(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
}

export function cairoTomorrow(): string {
  return new Date(Date.now() + 86400000).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
}
