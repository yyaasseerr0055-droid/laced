import type { Db } from "./db";
import { formatEgpPlain, makeMemberToken, waNumber } from "./memberLink";

/**
 * Automatic WhatsApp messages, sent through YCloud (an official Meta provider that supports
 * "coexistence": the same number keeps working in the WhatsApp Business app on the phone).
 * Business-initiated WhatsApp messages must use templates approved by Meta; their texts are below.
 */

export type TemplateDef = {
  name: string;
  category: "UTILITY" | "MARKETING";
  body: string;            // {{1}}, {{2}} … are filled per message
  example: string[];       // sample values Meta needs for approval
};

export const LANGUAGE = "en";

export const TEMPLATES: Record<"order_placed" | "cashback_credited" | "welcome_back", TemplateDef> = {
  order_placed: {
    name: "laced_order_cashback",
    category: "UTILITY",
    body: "Hi {{1}} 👋\nWe've received your LACED order {{2}}.\nOnce it's delivered and paid, you'll get EGP {{3}} in LACED Cash to use as a discount on your next order.\nYour wallet: {{4}}\n\nThank you for shopping with LACED.",
    example: ["Nour", "#1077", "199.95", "https://laced-cai.myshopify.com/apps/members?t=1"],
  },
  cashback_credited: {
    name: "laced_cashback_credited",
    category: "UTILITY",
    body: "Hi {{1}}, your order {{2}} has been delivered ✦\nEGP {{3}} in LACED Cash was added to your wallet. Your balance is now EGP {{4}}.\nUse it as a discount on your next order: {{5}}\n\nThank you for shopping with LACED.",
    example: ["Nour", "#1077", "199.95", "450", "https://laced-cai.myshopify.com/apps/members?t=1"],
  },
  welcome_back: {
    name: "laced_welcome_back",
    category: "MARKETING",
    body: "Hi {{1}}, you have EGP {{2}} in LACED Cash — a gift for your past LACED orders ✦\nUse it as a discount on your next order. Valid until {{3}}.\nSee your balance: {{4}}\n\nSee you soon at LACED.",
    example: ["Nour", "300", "6 February 2027", "https://laced-cai.myshopify.com/apps/members?t=1"],
  },
};

export interface WhatsAppSender {
  send(to: string, template: string, language: string, params: string[]): Promise<{ id: string }>;
  createTemplate?(t: TemplateDef, language: string): Promise<{ name: string; status: string }>;
}

type FetchFn = typeof fetch;

export class YCloudSender implements WhatsAppSender {
  constructor(private cfg: { apiKey: string; from: string; wabaId?: string; fetchImpl?: FetchFn }) {}
  private fetch(input: string, init?: RequestInit) {
    const f = this.cfg.fetchImpl ?? globalThis.fetch; // unbound: Workers rejects a rebound fetch
    return f(input, init);
  }
  async send(to: string, template: string, language: string, params: string[]) {
    // Queued endpoint: YCloud retries delivery and skips people who unsubscribed or blocked the number.
    const res = await this.fetch("https://api.ycloud.com/v2/whatsapp/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": this.cfg.apiKey },
      body: JSON.stringify({
        from: this.cfg.from, to: `+${to}`, type: "template", filterUnsubscribed: true, filterBlocked: true,
        template: { name: template, language: { code: language },
          components: [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }] },
      }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      id?: string; status?: string; errorMessage?: string; message?: string; error?: { message?: string };
    };
    if (!res.ok || body.status === "failed") {
      const err = new Error(body.errorMessage || body.error?.message || body.message || `YCloud ${res.status}`) as Error & { retry?: boolean };
      err.retry = res.status === 429 || res.status >= 500;
      // Template still waiting for Meta's approval, or the YCloud wallet is empty: keep the message and retry later.
      if (/status:\s*PENDING|template is unavailable|template not found|balance is insufficient|insufficient balance/i.test(err.message)) (err as Error & { wait?: boolean }).wait = true;
      throw err;
    }
    return { id: String(body.id ?? "") };
  }
  async createTemplate(t: TemplateDef, language: string) {
    if (!this.cfg.wabaId) throw new Error("WHATSAPP_WABA_ID is not set");
    const res = await this.fetch("https://api.ycloud.com/v2/whatsapp/templates", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": this.cfg.apiKey },
      body: JSON.stringify({
        wabaId: this.cfg.wabaId, name: t.name, language, category: t.category,
        components: [{ type: "BODY", text: t.body, example: { body_text: [t.example] } }],
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { name?: string; status?: string; message?: string; error?: { message?: string } };
    if (!res.ok) throw new Error(body.error?.message || body.message || `YCloud ${res.status}`);
    return { name: body.name ?? t.name, status: body.status ?? "PENDING" };
  }
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function messageDate(iso: string) {
  const d = new Date(new Date(iso).getTime() + 2 * 3600_000); // Cairo
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export type Due = {
  id: number; kind: keyof typeof TEMPLATES; attempts: number; customer_id: number; first_name: string | null; phone: string | null;
  order_name: string | null; order_cashback_minor: number; credited_minor: number; balance_minor: number;
  order_cancelled: boolean | null; expiring: { amount_minor: number; expires_at: string } | null; account_status: string;
};

/** Builds the template parameters, or a reason not to send. */
export async function buildMessage(n: Due, o: { secret: string; storeUrl: string }) {
  const to = waNumber(n.phone);
  if (!to) return { skip: "no valid phone number" } as const;
  if (n.account_status !== "active") return { skip: "account not active" } as const;
  const name = (n.first_name ?? "").trim() || "there";
  const link = async (days: number) =>
    `${o.storeUrl.replace(/\/$/, "")}/apps/members?t=${await makeMemberToken(o.secret, Number(n.customer_id), days)}`;
  const t = TEMPLATES[n.kind];
  if (n.kind === "order_placed") {
    if (n.order_cancelled) return { skip: "order cancelled" } as const;
    if (!(n.order_cashback_minor > 0)) return { skip: "no cashback on this order" } as const;
    return { to, template: t.name, params: [name, n.order_name ?? "", formatEgpPlain(n.order_cashback_minor), await link(30)] };
  }
  if (n.kind === "cashback_credited") {
    if (!(n.credited_minor > 0)) return { skip: "cashback was reversed" } as const;
    return { to, template: t.name, params: [name, n.order_name ?? "", formatEgpPlain(n.credited_minor), formatEgpPlain(n.balance_minor), await link(30)] };
  }
  if (!n.expiring || !(n.expiring.amount_minor > 0)) return { skip: "nothing left to spend" } as const;
  const days = Math.max(1, Math.ceil((Date.parse(n.expiring.expires_at) - Date.now()) / 86400_000) + 1);
  return { to, template: t.name, params: [name, formatEgpPlain(n.expiring.amount_minor), messageDate(n.expiring.expires_at), await link(days)] };
}

export async function sendDueNotifications(db: Db, sender: WhatsAppSender | null, o: { secret: string; storeUrl: string; limit?: number }) {
  if (!sender) return { skipped: "whatsapp not configured" };
  const due = await db.rpc<Due[]>("loyalty_notifications_claim", { p_limit: o.limit ?? 20 });
  let sent = 0, skipped = 0, failed = 0;
  for (const n of due) {
    try {
      const m = await buildMessage(n, o);
      if ("skip" in m) {
        await db.rpc("loyalty_notification_done", { p_id: n.id, p_status: "skipped", p_provider_id: null, p_to: null, p_error: m.skip });
        skipped++;
        continue;
      }
      const r = await sender.send(m.to, m.template, LANGUAGE, m.params);
      await db.rpc("loyalty_notification_done", { p_id: n.id, p_status: "sent", p_provider_id: r.id, p_to: m.to, p_error: null });
      sent++;
    } catch (e) {
      const err = e as Error & { retry?: boolean; wait?: boolean };
      await db.rpc("loyalty_notification_done", {
        p_id: n.id, p_status: err.wait ? "wait" : err.retry === false ? "failed" : "retry", p_provider_id: null, p_to: null, p_error: String(err.message).slice(0, 500),
      });
      failed++;
    }
  }
  return { sent, skipped, failed };
}
