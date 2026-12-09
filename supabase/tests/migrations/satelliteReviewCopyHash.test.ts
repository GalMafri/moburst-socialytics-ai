// @vitest-environment node
// 20261210090200_satellite_review_copy_hash.sql. A Satellite review keeps the hash of the copy it saw
// (satellite_post_reviews.copy_hash), so only a copy edit or a new design sets an approval aside, never a move or
// any other write that moves calendar_posts.updated_at.
//
// Applied to PGlite on top of 20261210090000_satellite_sites.sql and the few tables that builds on, twice as a
// rerun would.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const FILE = "20261210090200_satellite_review_copy_hash.sql";
const migration = (name: string) => readFileSync(join(functionsDir, "..", "migrations", name), "utf8");
const CLIENT = "00000000-0000-4000-8000-000000000001";
const POST = "00000000-0000-4000-8000-000000000010";

const SETUP = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create function public.is_moburst_staff() returns boolean language sql stable as $$ select false $$;
create function public.is_oauth_session() returns boolean language sql stable as $$ select false $$;
create table public.clients (id uuid primary key, name text not null);
create table public.calendar_posts (id uuid primary key default gen_random_uuid(), client_id uuid);
create table public.app_settings (id uuid primary key default gen_random_uuid(), key text not null unique, value text not null, updated_at timestamptz default now());
create table public.scheduled_jobs (id uuid primary key default gen_random_uuid(), kind text not null, client_id uuid, dedupe_key text not null unique,
  status text not null default 'queued', payload jsonb,
  constraint scheduled_jobs_kind_check check (kind = any (array['dispatch','week_plan']::text[])));
`;

let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(SETUP);
  await db.exec(migration("20261210090000_satellite_sites.sql"));
  await db.exec(migration(FILE));
  await db.exec(migration(FILE));
  await db.query("insert into public.clients (id, name) values ($1, 'Harbor Lane')", [CLIENT]);
  await db.query("insert into public.calendar_posts (id, client_id) values ($1, $2)", [POST, CLIENT]);
}, 60_000);
afterAll(async () => { await db.close(); });

describe(FILE, () => {
  it("adds copy_hash to satellite_post_reviews as optional text, once", async () => {
    const { rows } = await db.query<{ data_type: string; is_nullable: string }>(
      "select data_type, is_nullable from information_schema.columns where table_schema = 'public' and table_name = 'satellite_post_reviews' and column_name = 'copy_hash'");
    expect(rows).toEqual([{ data_type: "text", is_nullable: "YES" }]);
  });

  it("keeps a review with the hash of the copy it saw, beside copy_at", async () => {
    const hash = "a".repeat(64);
    await db.query("insert into public.satellite_post_reviews (client_id, post_id, decision, iteration_id, copy_hash, copy_at) values ($1, $2, 'approved', null, $3, now())", [CLIENT, POST, hash]);
    const { rows } = await db.query<{ copy_hash: string; has_copy_at: boolean }>("select copy_hash, copy_at is not null as has_copy_at from public.satellite_post_reviews where post_id = $1", [POST]);
    expect(rows).toEqual([{ copy_hash: hash, has_copy_at: true }]);
  });
});
