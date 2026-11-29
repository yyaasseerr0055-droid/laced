import "server-only";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import {
  baseline, latinDigits, matchArea, textHasNumber, toEgMobile, wordOverlap, findMapLinks, findPhones,
  type AreaRow,
} from "@/lib/textTools";

export const AI_MODEL = "@cf/meta/llama-4-scout-17b-16e-instruct";

import type { Draft, DraftItem, Flag } from "@/lib/quick.types";
export type { Draft, DraftItem, Flag };

type AiItem = { name?: string; description?: string; variation?: string; quantity?: number; price?: number; image_index?: number | null };
type AiOut = {
  customer_name?: string; phone?: string; additional_phone?: string; governorate?: string; area?: string; address?: string;
  location_link?: string; delivery_instructions?: string; notes?: string; total_price?: number | null;
  items?: AiItem[]; images?: { index: number; kind: string }[];
};

const SCHEMA = {
  type: "object",
  properties: {
    customer_name: { type: "string" },
    phone: { type: "string" },
    additional_phone: { type: "string" },
    governorate: { type: "string" },
    area: { type: "string" },
    address: { type: "string" },
    location_link: { type: "string" },
    delivery_instructions: { type: "string" },
    notes: { type: "string" },
    total_price: { type: ["number", "null"] },
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" }, description: { type: "string" }, variation: { type: "string" },
          quantity: { type: "number" }, price: { type: "number" }, image_index: { type: ["number", "null"] },
        },
        required: ["name"],
      },
    },
    images: {
      type: "array",
      items: { type: "object", properties: { index: { type: "number" }, kind: { type: "string", enum: ["product_photo", "chat_screenshot", "other"] } }, required: ["index", "kind"] },
    },
  },
  required: ["items"],
};

const SYSTEM = `You read delivery order details from a customer's message and/or images. The text may be Egyptian Arabic, Modern Arabic, English, or Arabizi (Arabic written with Latin letters and numbers, e.g. "3ayz", "el 3enwan"). Images may be chat screenshots or product photos.

Return ONLY a JSON object with these fields. Use an empty string for any text you cannot find, and omit unknown numbers. NEVER guess or invent a value. If something is not clearly written, leave it empty.
- customer_name: the customer's name
- phone: the main phone number exactly as written
- additional_phone: a second phone number if present
- governorate: e.g. Cairo or Giza, only if stated
- area: the neighbourhood / district name, only if stated
- address: street, building, floor, apartment, landmarks
- location_link: a map link, only if written in the text
- delivery_instructions: anything the courier must do on delivery (call before arrival, leave with the doorman, time windows, ...)
- notes: any other useful note
- total_price: the total amount to collect, only if stated
- items: one entry per product: name, description (short), variation (size/colour/model), quantity (default 1), price (per unit; if only a total for the whole order is stated and there is one product, use total / quantity)
- images: for each attached image (index starts at 0) say kind = "product_photo" (a photo of a product), "chat_screenshot" (a screenshot with text/chat), or "other". For product photos, set image_index on the matching item in items.
Keep names and addresses in the original language. Do not translate.`;

function parseJson(raw: unknown): AiOut | null {
  if (raw && typeof raw === "object") return raw as AiOut;
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  const tryParse = (x: string) => { try { return JSON.parse(x) as AiOut; } catch { return null; } };
  return tryParse(s) ?? tryParse(s.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim()) ?? (() => {
    const a = s.indexOf("{"), b = s.lastIndexOf("}");
    return a >= 0 && b > a ? tryParse(s.slice(a, b + 1)) : null;
  })();
}

async function runAi(text: string, images: string[]): Promise<AiOut | null> {
  const { env } = getCloudflareContext();
  const ai = (env as unknown as { AI?: { run: (m: string, i: unknown) => Promise<unknown> } }).AI;
  if (!ai) return null;
  const content: unknown[] = [];
  content.push({ type: "text", text: text.trim() ? `Customer message:\n"""\n${text.slice(0, 4000)}\n"""` : "There is no text. Read the images." });
  images.forEach((url, i) => {
    content.push({ type: "text", text: `Image ${i}:` });
    content.push({ type: "image_url", image_url: { url } });
  });
  const res = (await ai.run(AI_MODEL, {
    messages: [{ role: "system", content: SYSTEM }, { role: "user", content }],
    response_format: { type: "json_schema", json_schema: SCHEMA },
    max_tokens: 900,
    temperature: 0,
  })) as { response?: unknown } | string;
  const raw = typeof res === "string" ? res : res?.response;
  return parseJson(raw);
}

const money = (v: unknown): number | null => {
  const n = Number(latinDigits(String(v ?? "")).replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
};
const str = (v: unknown, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Turns text + images into an editable draft. AI suggestions are checked against the real text; nothing is invented. */
export async function analyzeOrder(text: string, images: string[], areas: AreaRow[]): Promise<Draft> {
  const base = baseline(text);
  const hasImages = images.length > 0;
  const warnings: string[] = [];
  let ai: AiOut | null = null;
  let aiUsed = false;

  try {
    ai = await runAi(text, images);
    aiUsed = !!ai;
  } catch (e) {
    console.error("quick-add AI failed", e instanceof Error ? e.message : e);
  }
  if (!ai) warnings.push("ai_unavailable");

  const flags: Record<string, Flag> = {};
  const a: AiOut = ai ?? {};

  // --- phones: must appear in the text; image-only numbers are kept but marked uncertain
  const aiPhone = a.phone ? toEgMobile(a.phone) ?? "" : "";
  const aiPhone2 = a.additional_phone ? toEgMobile(a.additional_phone) ?? "" : "";
  let phone = "";
  let phone2 = "";
  const inText = (p: string) => base.phones.includes(p);
  if (base.phones.length) {
    phone = aiPhone && inText(aiPhone) ? aiPhone : base.phones[0];
    phone2 = aiPhone2 && inText(aiPhone2) && aiPhone2 !== phone ? aiPhone2 : base.phones.find((p) => p !== phone) ?? "";
  } else if (aiPhone && hasImages) {
    phone = aiPhone; flags.customer_phone = "uncertain";
    if (aiPhone2 && aiPhone2 !== aiPhone) phone2 = aiPhone2;
  }
  if (!phone) flags.customer_phone = flags.customer_phone ?? "missing";

  // --- name
  let name = str(a.customer_name, 80);
  if (name && text.trim() && wordOverlap(name, text) < 0.6) {
    if (!hasImages) name = "";
    else flags.customer_name = "uncertain";
  } else if (name && !text.trim()) flags.customer_name = "uncertain";
  if (!name && base.name) name = base.name;
  if (!name) flags.customer_name = "missing";

  // --- address
  let address = str(a.address, 300);
  if (address && text.trim() && wordOverlap(address, text) < 0.5) {
    if (!hasImages) address = "";
    else flags.address = "uncertain";
  } else if (address && !text.trim()) flags.address = "uncertain";
  if (!address && base.address) address = base.address;
  if (!address) flags.address = "missing";

  // --- area (matched against our own list, never invented)
  const area = matchArea(areas, a.area, a.address, address, text);
  if (!area) flags.area_id = "missing";

  // --- location link: only from the text
  const link = findMapLinks(text)[0] ?? "";

  // --- items
  const aiItems = Array.isArray(a.items) ? a.items.slice(0, 20) : [];
  let items: DraftItem[] = aiItems
    .map((it) => ({
      name: str(it.name, 200), description: str(it.description, 400), variation: str(it.variation, 120),
      quantity: Math.min(999, Math.max(1, Math.round(Number(it.quantity) || 1))),
      price: money(it.price),
      image_index: Number.isInteger(it.image_index) && (it.image_index as number) >= 0 && (it.image_index as number) < images.length ? (it.image_index as number) : null,
    }))
    .filter((it) => it.name);

  if (items.length === 0) {
    items = [{ name: "", description: "", variation: "", quantity: base.quantity ?? 1, price: base.prices[0] ?? null, image_index: null }];
    flags["items.0.name"] = "missing";
    if (items[0].price != null && base.prices.length === 1) { /* price came straight from the text */ }
  }

  const total = money(a.total_price) ?? (base.prices.length === 1 ? base.prices[0] : null);
  items.forEach((it, i) => {
    if (!it.name) flags[`items.${i}.name`] = "missing";
    if (items.length === 1 && base.quantity && base.quantity !== it.quantity && text.trim()) it.quantity = base.quantity;
    if (it.price == null) {
      // single product + a total in the message -> use it (marked uncertain when it came only from an image)
      if (items.length === 1 && total != null) {
        it.price = Math.round((total / it.quantity) * 100) / 100;
        if (!textHasNumber(text, total)) flags[`items.${i}.price`] = "uncertain";
      } else flags[`items.${i}.price`] = "missing";
    } else {
      const lineTotal = it.price * it.quantity;
      const seen = textHasNumber(text, it.price) || textHasNumber(text, lineTotal) || (total != null && textHasNumber(text, total));
      if (!seen) flags[`items.${i}.price`] = "uncertain";
    }
    if (it.name && text.trim() && wordOverlap(it.name, text) < 0.5 && !hasImages) flags[`items.${i}.name`] = "uncertain";
  });

  // total in the message vs sum of items
  const sum = items.reduce((s, it) => s + (it.price ?? 0) * it.quantity, 0);
  if (total != null && sum > 0 && Math.abs(total - sum) > 0.5) warnings.push("total_mismatch");

  // --- images kinds
  const kinds = new Map<number, Draft["images"][number]["kind"]>();
  (a.images ?? []).forEach((x) => {
    if (Number.isInteger(x.index) && x.index >= 0 && x.index < images.length) {
      kinds.set(x.index, x.kind === "product_photo" || x.kind === "chat_screenshot" ? x.kind : "other");
    }
  });
  const imgs: Draft["images"] = images.map((_, index) => ({ index, kind: kinds.get(index) ?? "other" }));
  // If there is exactly one product and one product photo, attach it.
  const photos = imgs.filter((x) => x.kind === "product_photo");
  items.forEach((it) => { if (it.image_index != null && imgs[it.image_index]?.kind === "chat_screenshot") it.image_index = null; });
  if (items.length === 1 && items[0].image_index == null && photos.length === 1) items[0].image_index = photos[0].index;

  return {
    customer_name: name,
    customer_phone: phone,
    additional_phone: phone2,
    area_id: area?.id ?? null,
    address,
    location_link: link,
    delivery_instructions: str(a.delivery_instructions, 400),
    notes: str(a.notes, 400),
    items,
    total_in_message: total,
    flags,
    images: imgs,
    aiUsed,
    warnings,
  };
}

export { findPhones };
