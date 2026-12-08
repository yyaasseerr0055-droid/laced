import { hmacSha256, toHex } from "./crypto";
import type { Env } from "./env";

/**
 * DELIVERY_HOOK_SECRET and PROXY_CSRF_SECRET are optional. When not set, each is derived from the
 * Supabase service-role key (which both this Worker and the Delivery Manager already hold) with a
 * distinct label, so nobody has to invent or remember extra secrets. Setting them explicitly still wins.
 */
export const DELIVERY_LABEL = "laced-members-club/delivery-hook/v1";
export const CSRF_LABEL = "laced-members-club/proxy-csrf/v1";

export async function deriveSecret(base: string, label: string): Promise<string> {
  return toHex(await hmacSha256(base, label));
}

export async function withDerivedSecrets(env: Env): Promise<Env> {
  const base = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || (env.DELIVERY_HOOK_SECRET && env.PROXY_CSRF_SECRET)) return env;
  return {
    ...env,
    DELIVERY_HOOK_SECRET: env.DELIVERY_HOOK_SECRET || (await deriveSecret(base, DELIVERY_LABEL)),
    PROXY_CSRF_SECRET: env.PROXY_CSRF_SECRET || (await deriveSecret(base, CSRF_LABEL)),
  };
}
