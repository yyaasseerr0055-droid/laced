import EmbeddedPostgres from "embedded-postgres";
import { readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

export const PORT = 54331;
const DIR = "/tmp/laced-test-pg";
let server: EmbeddedPostgres;

// Minimal stand-ins for objects that exist in every Supabase project.
const SUPABASE_STUBS = `
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create function public.rls_auto_enable() returns void language sql as 'select 1';
  grant usage on schema public to anon, authenticated, service_role;
  -- Supabase grants these by default on everything created in public:
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
`;

export async function setup() {
  rmSync(DIR, { recursive: true, force: true });
  server = new EmbeddedPostgres({
    databaseDir: DIR, user: "postgres", password: "postgres", port: PORT, persistent: false,
    initdbFlags: ["--encoding=UTF8", "--locale=C"], onLog: () => {}, onError: () => {},
  });
  await server.initialise();
  await server.start();
  const admin = new pg.Client({ host: "127.0.0.1", port: PORT, user: "postgres", password: "postgres", database: "postgres" });
  await admin.connect();
  await admin.query("create database laced_template");
  await admin.end();

  const c = new pg.Client({ host: "127.0.0.1", port: PORT, user: "postgres", password: "postgres", database: "laced_template" });
  await c.connect();
  await c.query(SUPABASE_STUBS);
  const dir = join(__dirname, "../../supabase/migrations");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    try { await c.query(readFileSync(join(dir, f), "utf8")); }
    catch (e) { throw new Error(`Migration ${f} failed: ${(e as Error).message}`); }
  }
  await c.end();
}

export async function teardown() {
  await server?.stop();
}
