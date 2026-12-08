export interface Env {
  // Plain settings (wrangler.jsonc "vars")
  SUPABASE_URL: string;
  SUPABASE_PUBLISHABLE_KEY: string;   // used only by the admin login page (browser-safe key)
  SHOPIFY_SHOP: string;                // your-store.myshopify.com (used for API calls)
  SHOPIFY_SHOP_ALIASES?: string;       // other .myshopify.com names of the same store, comma-separated
  SHOPIFY_CLIENT_ID: string;           // app client id (not secret)
  OWNER_EMAIL: string;                 // always has the "owner" role in the admin panel
  PUBLIC_STORE_URL?: string;           // https://laced... (links in the dashboard)
  PUBLIC_WORKER_URL?: string;          // this Worker's own https address (for webhook registration)
  WHATSAPP_FROM?: string;              // the WhatsApp number messages are sent from, e.g. +2010…
  WHATSAPP_WABA_ID?: string;           // WhatsApp Business Account id (only for submitting templates)

  // Secrets (wrangler secret put …) — never in code or in the browser
  SUPABASE_SERVICE_ROLE_KEY: string;
  SHOPIFY_CLIENT_SECRET: string;       // signs webhooks, app proxy requests, session tokens
  SHOPIFY_ADMIN_TOKEN?: string;        // optional: static token from an older custom app
  PROXY_CSRF_SECRET: string;           // optional: derived from the service-role key when not set
  YCLOUD_API_KEY?: string;             // optional: enables automatic WhatsApp messages

  // Optional Cloudflare rate limiter binding
  RATE_LIMITER?: { limit(opts: { key: string }): Promise<{ success: boolean }> };
}
