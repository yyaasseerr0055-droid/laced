import { buildApp } from "./app";
import { SupabaseDb } from "./db";
import type { Env } from "./env";
import { ShopifyAdmin } from "./shopify/admin";
import { runScheduled } from "./services";

function deps(env: Env) {
  const db = new SupabaseDb(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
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
  return { db, shopify, log, authAdmin: (jwt: string) => db.userFromToken(jwt) };
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    return buildApp(deps(env)).fetch(request, env, ctx);
  },
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    const d = deps(env);
    ctx.waitUntil(runScheduled(d).then((r) => d.log("cron", r)));
  },
} satisfies ExportedHandler<Env>;
