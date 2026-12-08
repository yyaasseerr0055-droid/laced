import { buildApp } from "./app";
import { SupabaseDb, type Db } from "./db";
import type { Env } from "./env";
import { ShopifyAdmin } from "./shopify/admin";
import { runScheduled } from "./services";
import { withDerivedSecrets } from "./derivedSecrets";

function deps(env: Env) {
  const missing = ["SUPABASE_SERVICE_ROLE_KEY", "SHOPIFY_CLIENT_SECRET"]
    .filter((k) => !env[k as keyof Env]);
  // Start even when a secret is missing, so /health can report it instead of crashing every request.
  const db: SupabaseDb | Db = env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY
    ? new SupabaseDb(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY)
    : { rpc: async () => { throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set"); } };
  let shopify: ShopifyAdmin | null = null;
  try {
    if (env.SHOPIFY_SHOP && (env.SHOPIFY_ADMIN_TOKEN || (env.SHOPIFY_CLIENT_ID && env.SHOPIFY_CLIENT_SECRET))) {
      shopify = new ShopifyAdmin({
        shop: env.SHOPIFY_SHOP, clientId: env.SHOPIFY_CLIENT_ID, clientSecret: env.SHOPIFY_CLIENT_SECRET,
        staticToken: env.SHOPIFY_ADMIN_TOKEN,
      });
    }
  } catch (e) {
    console.error("shopify_config_invalid", String((e as Error).message));
  }
  const log = (msg: string, extra?: unknown) => console.log(JSON.stringify({ msg, extra }));
  const authAdmin = async (jwt: string) => (db instanceof SupabaseDb ? db.userFromToken(jwt) : null);
  return { db, shopify, log, authAdmin, missing, publicUrl: env.PUBLIC_WORKER_URL };
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const full = await withDerivedSecrets(env);
    return buildApp(deps(full)).fetch(request, full, ctx);
  },
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    const d = deps(env);
    ctx.waitUntil(runScheduled(d).then((r) => d.log("cron", r)));
  },
} satisfies ExportedHandler<Env>;
