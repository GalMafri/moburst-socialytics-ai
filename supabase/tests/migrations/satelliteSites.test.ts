// @vitest-environment node
// 20261210090000_satellite_sites.sql. A Satellite site (a faceless content site
// another Moburst tool manages) is a kind of client: clients.satellite_site_id
// links the two, satellite_sites holds its settings, satellite_post_reviews and
// satellite_post_results hold what its posts came to. Spend is off until a
// person approves it, and the two new job kinds take their place beside the rest.
//
// Applied to PGlite on top of the few tables it builds on, twice as a rerun would.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const FILE = "20261210090000_satellite_sites.sql";
const raw = readFileSync(join(functionsDir, "..", "migrations", FILE), "utf8");
const NEW_TABLES = ["satellite_sites", "satellite_post_reviews", "satellite_post_results"];

const id = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const A = id(1), B = id(2), POST = id(10), POST_2 = id(11), STAFF = id(20);

// The tables the migration extends or points at, as earlier migrations left them. The job kind check
// starts with a few kinds, so the rebuild has something to carry over.
const SETUP = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create function public.is_moburst_staff() returns boolean language sql stable as $$ select current_setting('test.staff', true) = 'on' $$;
create function public.is_oauth_session() returns boolean language sql stable as $$ select false $$;
create table public.clients (id uuid primary key, name text not null);
create table public.calendar_posts (id uuid primary key default gen_random_uuid(), client_id uuid);
create table public.app_settings (id uuid primary key default gen_random_uuid(), key text not null unique, value text not null, updated_at timestamptz default now());
create table public.scheduled_jobs (id uuid primary key default gen_random_uuid(), kind text not null, client_id uuid, dedupe_key text not null unique,
  status text not null default 'queued', payload jsonb,
  constraint scheduled_jobs_kind_check check (kind = any (array['dispatch','week_plan','tl_read']::text[])));
`;

let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(SETUP);
  await db.exec(raw);
  await db.exec(raw);
}, 60_000);
afterAll(async () => { await db.close(); });

const one = async <T>(query: string, params: unknown[] = []) => (await db.query<T>(query, params)).rows[0];
const code = async (query: string, params: unknown[] = []) => {
  try { await db.query(query, params); } catch (e) { return (e as { code?: string }).code; }
  return undefined;
};

beforeEach(async () => {
  await db.exec("truncate public.clients, public.calendar_posts, public.scheduled_jobs cascade");
  await db.query("insert into public.clients (id, name) values ($1, 'Harbor Lane'), ($2, 'Quiet Mill')", [A, B]);
  await db.query("insert into public.calendar_posts (id, client_id) values ($1, $3), ($2, $3)", [POST, POST_2, A]);
});

describe(FILE, () => {
  it("lets two clients have no site id and refuses a second client with the same site id", async () => {
    expect(await code("update public.clients set satellite_site_id = null")).toBeUndefined();
    expect(await code("update public.clients set satellite_site_id = 24 where id = $1", [A])).toBeUndefined();
    expect(await code("update public.clients set satellite_site_id = 24 where id = $1", [B])).toBe("23505");
  });

  it("holds a site's settings with their defaults, one per client and one per Satellite site", async () => {
    await db.query("insert into public.satellite_sites (client_id, site_id, domain, linked_by) values ($1, 24, 'harbor.example', $2)", [A, STAFF]);
    const row = await one<Record<string, unknown>>("select * from public.satellite_sites where client_id = $1", [A]);
    expect(row).toMatchObject({ platforms: [], posts_per_week: 3, review_required: true, paused: false, callback_url: null, setup_status: "queued" });
    expect(await code("insert into public.satellite_sites (client_id, site_id, domain, linked_by) values ($1, 25, 'x.example', $2)", [A, STAFF])).toBe("23505");
    expect(await code("insert into public.satellite_sites (client_id, site_id, domain, linked_by) values ($1, 24, 'x.example', $2)", [B, STAFF])).toBe("23505");
    expect(await code("insert into public.satellite_sites (client_id, site_id, domain, linked_by, posts_per_week) values ($1, 26, 'x.example', $2, 15)", [B, STAFF])).toBe("23514");
    expect(await code("insert into public.satellite_sites (client_id, site_id, domain, linked_by, setup_status) values ($1, 26, 'x.example', $2, 'half')", [B, STAFF])).toBe("23514");
  });

  it("refuses a callback that is not https", async () => {
    const insert = "insert into public.satellite_sites (client_id, site_id, domain, linked_by, callback_url) values ($1, $2, 'x.example', $3, $4)";
    expect(await code(insert, [A, 24, STAFF, "http://x"])).toBe("23514");
    expect(await code(insert, [A, 24, STAFF, "https://x.example/hook"])).toBeUndefined();
  });

  it("records one review and one result per post, with only the listed answers", async () => {
    const review = "insert into public.satellite_post_reviews (client_id, post_id, decision, copy_at) values ($1, $2, $3, now())";
    expect(await code(review, [A, POST, "maybe"])).toBe("23514");
    expect(await code(review, [A, POST, "approved"])).toBeUndefined();
    expect(await code(review, [A, POST, "rejected"])).toBe("23505");
    const result = "insert into public.satellite_post_results (post_id, client_id, status) values ($1, $2, $3)";
    expect(await code(result, [POST, A, "unknown"])).toBe("23514");
    expect(await code(result, [POST, A, "posted"])).toBeUndefined();
    expect(await code(result, [POST, A, "failed"])).toBe("23505");
  });

  it("removes a post's review and result with the post, and a client's with the client", async () => {
    await db.query("insert into public.satellite_post_reviews (client_id, post_id, decision, copy_at) values ($1, $2, 'approved', now())", [A, POST]);
    await db.query("insert into public.satellite_post_results (post_id, client_id, status) values ($1, $2, 'posted')", [POST, A]);
    await db.query("insert into public.satellite_sites (client_id, site_id, domain, linked_by) values ($1, 24, 'harbor.example', $2)", [A, STAFF]);
    await db.query("delete from public.calendar_posts where id = $1", [POST]);
    expect((await one<{ n: number }>("select count(*)::int as n from public.satellite_post_reviews")).n).toBe(0);
    expect((await one<{ n: number }>("select count(*)::int as n from public.satellite_post_results")).n).toBe(0);
    await db.query("delete from public.clients where id = $1", [A]);
    expect((await one<{ n: number }>("select count(*)::int as n from public.satellite_sites")).n).toBe(0);
  });

  it("starts Satellite spending off with the default caps, and keeps a changed value on a rerun", async () => {
    expect((await one<{ value: string }>("select value from public.app_settings where key = 'satellite_spend_approved'")).value).toBe("false");
    const caps = await one<{ value: string }>("select value from public.app_settings where key = 'satellite_caps'");
    expect(JSON.parse(caps.value)).toEqual({ sites: 10, posts_per_week: 5, platforms: 4 });
    await db.exec("update public.app_settings set value = 'true' where key = 'satellite_spend_approved'");
    await db.exec(raw);
    expect((await one<{ value: string }>("select value from public.app_settings where key = 'satellite_spend_approved'")).value).toBe("true");
    await db.exec("update public.app_settings set value = 'false' where key = 'satellite_spend_approved'");
  });

  it("takes the two new job kinds, keeps the old ones, and refuses any other", async () => {
    const job = "insert into public.scheduled_jobs (kind, client_id, dedupe_key) values ($1, $2, $3)";
    for (const kind of ["dispatch", "week_plan", "tl_read", "satellite_setup", "satellite_pack"]) {
      expect(await code(job, [kind, A, `k:${kind}`])).toBeUndefined();
    }
    expect(await code(job, ["satellite_other", A, "k:other"])).toBe("23514");
  });

  it("allows one open setup job per client, and a pack job per plan", async () => {
    const job = "insert into public.scheduled_jobs (kind, client_id, dedupe_key, status) values ($1, $2, $3, $4)";
    expect(await code(job, ["satellite_setup", A, "satellite_setup:1", "queued"])).toBeUndefined();
    expect(await code(job, ["satellite_setup", A, "satellite_setup:2", "queued"])).toBe("23505");
    expect(await code(job, ["satellite_setup", B, "satellite_setup:3", "running"])).toBeUndefined();
    await db.exec("update public.scheduled_jobs set status = 'done' where dedupe_key = 'satellite_setup:1'");
    expect(await code(job, ["satellite_setup", A, "satellite_setup:4", "queued"])).toBeUndefined();
    // Two weeks can each have a pack job open; the same plan twice is refused by its dedupe key.
    expect(await code(job, ["satellite_pack", A, "satellite_pack:plan-1", "queued"])).toBeUndefined();
    expect(await code(job, ["satellite_pack", A, "satellite_pack:plan-2", "queued"])).toBeUndefined();
    expect(await code(job, ["satellite_pack", A, "satellite_pack:plan-1", "queued"])).toBe("23505");
  });

  it("carries the OAuth restrictive policies on every new table", async () => {
    for (const table of NEW_TABLES) {
      const rows = (await db.query<{ policyname: string; cmd: string; permissive: string }>(
        "select policyname, cmd, permissive from pg_policies where schemaname = 'public' and tablename = $1 and policyname like 'OAuth sessions cannot %' order by cmd", [table])).rows;
      expect(rows.map((r) => [r.policyname, r.cmd, r.permissive]), table).toEqual([
        ["OAuth sessions cannot delete", "DELETE", "RESTRICTIVE"],
        ["OAuth sessions cannot insert", "INSERT", "RESTRICTIVE"],
        ["OAuth sessions cannot update", "UPDATE", "RESTRICTIVE"],
      ]);
    }
  });

  it("lets staff read the three tables and nobody but the service role write them", async () => {
    await db.query("insert into public.satellite_sites (client_id, site_id, domain, linked_by) values ($1, 24, 'harbor.example', $2)", [A, STAFF]);
    for (const table of NEW_TABLES) {
      const rls = await one<{ relrowsecurity: boolean }>("select relrowsecurity from pg_class where oid = $1::regclass", [`public.${table}`]);
      expect(rls.relrowsecurity, table).toBe(true);
      const read = (await db.query<{ policyname: string; cmd: string }>("select policyname, cmd from pg_policies where tablename = $1 and policyname not like 'OAuth%'", [table])).rows;
      expect(read.map((r) => r.cmd), table).toEqual(["SELECT"]);
      const grants = (await db.query<{ privilege_type: string }>("select privilege_type from information_schema.role_table_grants where table_name = $1 and grantee = 'authenticated'", [table])).rows;
      expect(grants.map((g) => g.privilege_type), table).toEqual(["SELECT"]);
    }
    await db.exec("set role authenticated");
    try {
      await db.exec("set test.staff = 'off'");
      expect((await one<{ n: number }>("select count(*)::int as n from public.satellite_sites")).n).toBe(0);
      await db.exec("set test.staff = 'on'");
      expect((await one<{ n: number }>("select count(*)::int as n from public.satellite_sites")).n).toBe(1);
      expect(await code("insert into public.satellite_sites (client_id, site_id, domain, linked_by) values ($1, 30, 'x.example', $2)", [B, STAFF])).toBe("42501");
    } finally {
      await db.exec("reset role");
      await db.exec("set test.staff = 'off'");
    }
  });
});
