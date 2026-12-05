import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/** Every database operation is a call to a server-side SQL function (see migration 007/008). */
export interface Db {
  rpc<T = unknown>(fn: string, args?: Record<string, unknown>): Promise<T>;
}

export class SupabaseDb implements Db {
  private client: SupabaseClient;
  constructor(url: string, serviceKey: string) {
    this.client = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  async rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
    const { data, error } = await this.client.rpc(fn, args);
    if (error) throw new DbError(error.message, error.code);
    return data as T;
  }
  /** Used only to check an admin's Supabase login token. */
  async userFromToken(jwt: string): Promise<{ id: string; email: string } | null> {
    const { data, error } = await this.client.auth.getUser(jwt);
    if (error || !data.user?.email) return null;
    return { id: data.user.id, email: data.user.email };
  }
}

export class DbError extends Error {
  constructor(message: string, public code?: string) { super(message); }
}
