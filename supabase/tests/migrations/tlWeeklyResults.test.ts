// @vitest-environment node
// 20261223150000_tl_weekly_results.sql, applied to PGlite: every Monday at 04:20 UTC each ready, active person gets a
// results-only read, never beside a read or learning already open, nor when results were worked out in the last 3 days;
// and a post keeps the piece it was written from. Lital, 23 Dec 2026.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const migration = readFileSync(join(functionsDir, "..", "migrations", "20261223150000_tl_weekly_results.sql"), "utf8");
const SETUP = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema cron;
create table cron.job (jobname text primary key, schedule text, command text);
create function cron.schedule(name text, sched text, cmd text) returns bigint language sql as $$
  insert into cron.job values (name, sched, cmd) on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning 1::bigint $$;
create table public.app_settings (key text primary key, value text);
create table public.clients (id uuid primary key, archived_at timestamptz, thought_leadership_enabled boolean, tl_spend_allowed boolean);
create table public.tl_people (id uuid primary key, client_id uuid, archived_at timestamptz, status text, performance jsonb);
create table public.tl_pieces (id uuid primary key, client_id uuid not null, unique (id, client_id));
create table public.tl_person_posts (id uuid primary key, client_id uuid not null);
create table public.scheduled_jobs (id uuid primary key default gen_random_uuid(), kind text, client_id uuid, dedupe_key text unique,
  priority smallint, available_at timestamptz, payload jsonb, status text not null default 'queued', created_at timestamptz not null default now());
create unique index scheduled_jobs_one_open_tl_read on public.scheduled_jobs ((payload->>'person_id')) where kind = 'tl_read' and status in ('queued', 'running');
`;
const C = "00000000-0000-0000-0000-0000000000c1";
const OFF = "00000000-0000-0000-0000-0000000000c2";
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;

let db: PGlite;
beforeAll(async () => { db = new PGlite(); await db.exec(SETUP); await db.exec(migration); await db.exec(migration); });
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  await db.exec(`delete from public.scheduled_jobs; delete from public.tl_people; delete from public.clients; delete from public.app_settings; delete from public.tl_person_posts; delete from public.tl_pieces;
    insert into public.app_settings values ('tl_spend_approved', 'true');
    insert into public.clients values ('${C}', null, true, true), ('${OFF}', null, true, false);`);
});
const person = (n: number, o: { status?: string; archived?: boolean; builtAt?: string; client?: string } = {}) =>
  db.query("insert into public.tl_people values ($1, $2, $3, $4, $5)", [id(n), o.client ?? C, o.archived ? new Date() : null, o.status ?? "ready", o.builtAt ? JSON.stringify({ built_at: o.builtAt }) : null]);
const sweep = async () => (await db.query<{ n: number }>("select public.enqueue_tl_result_reads() as n")).rows[0].n;
const jobs = async () => (await db.query<{ kind: string; client_id: string; dedupe_key: string; priority: number; payload: Record<string, unknown> }>(
  "select kind, client_id, dedupe_key, priority, payload from public.scheduled_jobs order by payload->>'person_id'")).rows;
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

describe("the weekly results read", () => {
  it("runs on Mondays at 04:20 UTC, before the plan extension", async () => {
    const { rows } = await db.query<{ schedule: string; command: string }>("select schedule, command from cron.job where jobname = 'tl-weekly-results'");
    expect(rows).toEqual([{ schedule: "20 4 * * 1", command: expect.stringContaining("enqueue_tl_result_reads()") }]);
  });

  it("queues a results-only read for a ready person, once", async () => {
    await person(1);
    await person(2, { builtAt: daysAgo(7) });
    expect(await sweep()).toBe(2);
    const [a] = await jobs();
    expect(a).toMatchObject({ kind: "tl_read", client_id: C, priority: 50, payload: { person_id: id(1), only: "results", scheduled: true } });
    expect(a.dedupe_key).toMatch(new RegExp(`^tl_read:${id(1)}:results:`));
    expect(await sweep()).toBe(0);
  });

  it("skips people whose results are fresh, not ready, archived, at a client with spend off, or being learned from", async () => {
    await person(1, { builtAt: daysAgo(1) });
    await person(2, { status: "reading" });
    await person(3, { archived: true });
    await person(4, { client: OFF });
    await person(5);
    await db.query("insert into public.scheduled_jobs (kind, client_id, dedupe_key, payload, status) values ('tl_learn', $1, 'l', $2, 'running')", [C, JSON.stringify({ person_id: id(5) })]);
    expect(await sweep()).toBe(0);
  });

  it("queues nothing while spend is not approved, or the client's tab is off", async () => {
    await person(1);
    await db.exec("update public.app_settings set value = 'false'");
    expect(await sweep()).toBe(0);
    await db.exec("update public.app_settings set value = 'true'; update public.clients set thought_leadership_enabled = false");
    expect(await sweep()).toBe(0);
  });
});

describe("a post and the piece it was written from", () => {
  it("ties one post to a piece, and a deleted piece leaves the post with its client", async () => {
    await db.query("insert into public.tl_pieces values ($1, $2)", [id(50), C]);
    await db.query("insert into public.tl_person_posts (id, client_id, piece_id) values ($1, $2, $3)", [id(60), C, id(50)]);
    await expect(db.query("insert into public.tl_person_posts (id, client_id, piece_id) values ($1, $2, $3)", [id(61), C, id(50)])).rejects.toThrow(/tl_person_posts_piece/);
    await db.exec("delete from public.tl_pieces");
    expect((await db.query("select client_id, piece_id from public.tl_person_posts")).rows).toEqual([{ client_id: C, piece_id: null }]);
  });
});
