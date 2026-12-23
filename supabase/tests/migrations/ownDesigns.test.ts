// @vitest-environment node
// 20261223200000_own_designs.sql on PGlite, applied twice: the source rule takes an upload and still refuses
// anything unknown, the new columns are there, and a finished video fits the bucket.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const migration = readFileSync(join(functionsDir, "..", "migrations", "20261223200000_own_designs.sql"), "utf8");
let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    create function public.is_oauth_session() returns boolean language sql stable as $$ select false $$;
    create schema storage;
    create table storage.buckets (id text primary key, file_size_limit bigint);
    insert into storage.buckets values ('generated-media', 52428800), ('report-decks', 52428800);
    create table public.post_iterations (id serial primary key, source text default 'calendar',
      constraint post_iterations_source_check check (source = any (array['calendar', 'ad_hoc', 'regeneration', 'claude'])));
    create table public.scheduled_posts (id serial primary key);`);
  await db.exec(migration);
  await db.exec(migration);
}, 30_000);
afterAll(async () => { await db.close(); });

describe("own designs", () => {
  it("takes an upload beside every source there was, and nothing else", async () => {
    for (const source of ["calendar", "ad_hoc", "regeneration", "claude", "upload"]) await db.query("insert into public.post_iterations (source, uploaded_by_name, document_url) values ($1, 'Dana', 'x')", [source]);
    await expect(db.query("insert into public.post_iterations (source) values ('elsewhere')")).rejects.toThrow(/post_iterations_source_check/);
  });
  it("keeps the large files Sprout is reading out of every person's reach", async () => {
    await db.exec("insert into public.sprout_large_files (customer_id, media_url, submission_id) values ('1', 'a.mp4', 'sub-1')");
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`set role ${role}`);
      await expect(db.query("select * from public.sprout_large_files")).rejects.toThrow(/permission denied/);
      await db.exec("reset role");
    }
    await db.exec("set role service_role");
    expect((await db.query("select submission_id from public.sprout_large_files")).rows).toHaveLength(1);
    await db.exec("reset role");
  });
  it("keeps a sent document's title, and lets a finished video into the media bucket only", async () => {
    await db.query("insert into public.scheduled_posts (document_title) values ('Playbook')");
    const { rows } = await db.query<{ id: string; file_size_limit: number }>("select id, file_size_limit::int from storage.buckets order by id");
    expect(rows).toEqual([{ id: "generated-media", file_size_limit: 524288000 }, { id: "report-decks", file_size_limit: 52428800 }]);
  });
});
