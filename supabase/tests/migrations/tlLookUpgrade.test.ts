// @vitest-environment node
// 20261208090000_tl_look_upgrade.sql, applied to PGlite: every day at 05:50 UTC, each ready, active person whose look
// is from an older learning than LOOK_VERSION gets a look-only learning (from their kept post images) or, when no
// images are kept, a look-only read; never a second one, nor one beside a read or learning already open.
// Owner, 8 Dec 2026: existing people move onto the current look learning on their own, and their images are remade.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";
import { LOOK_VERSION } from "../../functions/_shared/design-prompts/personLook.ts";

const migrations = join(functionsDir, "..", "migrations");
const migration = readFileSync(join(migrations, "20261208090000_tl_look_upgrade.sql"), "utf8");

const SETUP = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema cron;
create table cron.job (jobname text primary key, schedule text, command text);
create function cron.schedule(name text, sched text, cmd text) returns bigint language sql as $$
  insert into cron.job values (name, sched, cmd) on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning 1::bigint $$;
create schema storage;
create table storage.objects (bucket_id text, name text);
create table public.app_settings (key text primary key, value text);
create table public.clients (id uuid primary key, archived_at timestamptz, thought_leadership_enabled boolean, tl_spend_allowed boolean);
create table public.tl_people (id uuid primary key, client_id uuid, archived_at timestamptz, status text, look jsonb);
create table public.scheduled_jobs (id uuid primary key default gen_random_uuid(), kind text, client_id uuid, dedupe_key text unique,
  priority smallint, available_at timestamptz, payload jsonb, status text not null default 'queued', created_at timestamptz not null default now());
create unique index scheduled_jobs_one_open_tl_read on public.scheduled_jobs ((payload->>'person_id')) where kind = 'tl_read' and status in ('queued', 'running');
create unique index scheduled_jobs_one_open_tl_learn on public.scheduled_jobs ((payload->>'person_id')) where kind = 'tl_learn' and status in ('queued', 'running');
`;

const C = "00000000-0000-0000-0000-0000000000c1";
const C2 = "00000000-0000-0000-0000-0000000000c2";
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;

let db: PGlite;
beforeAll(async () => { db = new PGlite(); await db.exec(SETUP); await db.exec(migration); await db.exec(migration); });
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  await db.exec(`delete from public.scheduled_jobs; delete from public.tl_people; delete from public.clients; delete from public.app_settings; delete from storage.objects;
    insert into public.app_settings values ('tl_spend_approved', 'true');
    insert into public.clients values ('${C}', null, true, true), ('${C2}', null, true, false);`);
});

const person = (n: number, o: { status?: string; archived?: boolean; look?: unknown; client?: string } = {}) =>
  db.query("insert into public.tl_people values ($1, $2, $3, $4, $5)", [id(n), o.client ?? C, o.archived ? new Date() : null, o.status ?? "ready", o.look === undefined ? null : JSON.stringify(o.look)]);
const sweep = async (v = LOOK_VERSION) => (await db.query<{ n: number }>("select public.enqueue_tl_look_upgrades($1) as n", [v])).rows[0].n;
const jobs = async () => (await db.query<{ kind: string; client_id: string; dedupe_key: string; priority: number; payload: Record<string, unknown> }>(
  "select kind, client_id, dedupe_key, priority, payload from public.scheduled_jobs order by payload->>'person_id'")).rows;

describe("the thought leadership look upgrade", () => {
  it("runs every day at 05:50 UTC, before the plan extension", async () => {
    const { rows } = await db.query<{ schedule: string; command: string }>("select schedule, command from cron.job where jobname = 'tl-look-upgrade'");
    expect(rows).toEqual([{ schedule: "50 5 * * *", command: expect.stringContaining("enqueue_tl_look_upgrades(") }]);
  });

  it("queues a look-only read for a ready person below the version, and a look-only learning when their images are kept", async () => {
    await person(1, { look: { synthesis: null, reference_paths: [] } });
    await person(2, { look: null });
    await db.query("insert into storage.objects values ('design-references', $1), ('design-references', $2)", [`${C}/people/${id(2)}/sources/1.jpg`, `${C}/people/${id(1)}/candidates/1.jpg`]);
    expect(await sweep()).toBe(2);
    const [a, b] = await jobs();
    expect(a).toMatchObject({ kind: "tl_read", client_id: C, priority: 50, payload: { person_id: id(1), only: "look", upgrade: true, scheduled: true } });
    expect(b).toMatchObject({ kind: "tl_learn", client_id: C, priority: 50, payload: { person_id: id(2), only: "look", upgrade: true, scheduled: true } });
    expect(a.dedupe_key).toMatch(new RegExp(`^tl_read:${id(1)}:look_upgrade:`));
    expect(b.dedupe_key).toMatch(new RegExp(`^tl_learn:${id(2)}:look_upgrade:`));
  });

  it("skips people at the version, not ready, archived, at a client with the tab or spend off, and everyone while spend is not approved", async () => {
    await person(1, { look: { version: LOOK_VERSION, synthesis: null, reference_paths: [] } });
    await person(2, { status: "reading" });
    await person(3, { archived: true });
    await person(4, { client: C2 });
    await person(5, { look: { version: "two" } });
    expect(await sweep()).toBe(1);
    expect((await jobs()).map((j) => j.payload.person_id)).toEqual([id(5)]);
    await db.exec("delete from public.scheduled_jobs; update public.app_settings set value = 'false'");
    expect(await sweep()).toBe(0);
    await db.exec("update public.app_settings set value = 'true'; update public.clients set thought_leadership_enabled = false");
    expect(await sweep()).toBe(0);
  });

  it("never queues a second upgrade, nor one beside a read or learning already open", async () => {
    await person(1);
    await person(2);
    await db.query("insert into public.scheduled_jobs (kind, client_id, dedupe_key, payload, status) values ('tl_read', $1, 'manual', $2, 'running')", [C, JSON.stringify({ person_id: id(2) })]);
    expect(await sweep()).toBe(1);
    expect(await sweep()).toBe(0);
  });

  // Review 8 Dec 2026: a person whose upgrade keeps failing (a private profile, a look call that never parses) is tried
  // again a week later, three times at most, never every day.
  it("marks each try on the look, tries again only after a week, and at most three times", async () => {
    await person(1, { look: { synthesis: { color_usage: "Navy" }, reference_paths: [] } });
    expect(await sweep()).toBe(1);
    const look = (await db.query<{ look: Record<string, unknown> }>("select look from public.tl_people")).rows[0].look;
    expect(look).toMatchObject({ synthesis: { color_usage: "Navy" }, upgrade_tried: { version: LOOK_VERSION, count: 1 } });
    await db.exec("update public.scheduled_jobs set status = 'done'");
    expect(await sweep()).toBe(0);
    await db.exec("update public.tl_people set look = jsonb_set(look, '{upgrade_tried,at}', to_jsonb(now() - interval '8 days'))");
    expect(await sweep()).toBe(1);
    await db.exec("update public.scheduled_jobs set status = 'done'; update public.tl_people set look = jsonb_set(jsonb_set(look, '{upgrade_tried,at}', to_jsonb(now() - interval '8 days')), '{upgrade_tried,count}', '3')");
    expect(await sweep()).toBe(0);
  });

  it("tries a person again under a newer version whatever the tries under the last one", async () => {
    await person(1, { look: { upgrade_tried: { version: LOOK_VERSION - 1, count: 3, at: new Date().toISOString() } } });
    expect(await sweep()).toBe(1);
  });

  it("the scheduled version is the current LOOK_VERSION", () => {
    const files = readdirSync(migrations).filter((f) => f.endsWith(".sql")).sort().reverse();
    const newest = files.map((f) => readFileSync(join(migrations, f), "utf8")).find((t) => t.includes("'tl-look-upgrade'"));
    const n = Number(newest?.match(/enqueue_tl_look_upgrades\((\d+)\)/)?.[1]);
    expect(n).toBe(LOOK_VERSION);
  });
});
