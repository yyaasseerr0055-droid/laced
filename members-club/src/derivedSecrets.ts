import { hmacSha256, toHex } from "./crypto";
import type { Env } from "./env";

/**
 * PROXY_CSRF_SECRET is optional. When not set, it is derived from the Supabase service-role key with a
 * fixed label, so nobody has to invent or remember an extra secret. Setting it explicitly still wins.
 */
export const CSRF_LABEL = "laced-members-club/proxy-csrf/v1";

export async function deriveSecret(base: string, label: string): Promise<string> {
  return toHex(await hmacSha256(base, label));
}

export async function withDerivedSecrets(env: Env): Promise<Env> {
  const base = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!base || env.PROXY_CSRF_SECRET) return env;
  return {
    ...env,
    PROXY_CSRF_SECRET: env.PROXY_CSRF_SECRET || (await deriveSecret(base, CSRF_LABEL)),
  };
}
