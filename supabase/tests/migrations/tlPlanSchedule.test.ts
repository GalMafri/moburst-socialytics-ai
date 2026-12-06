// @vitest-environment node
// 20261206140000_tl_plan_schedule.sql, applied to PGlite: the weekly plan
// extension (enqueue_tl_plan_jobs, from 20261130090000_thought_leadership.sql)
// is scheduled daily ahead of the drafting sweep, and a daily run queues one
// plan job for each ready, active person and never a second while one is open.
// QA 6 Dec 2026, TLJ-01: nothing scheduled it, so plans ran dry.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const migrations = join(functionsDir, "..", "migrations");
const migration = readFileSync(join(migrations, "20261206140000_tl_plan_schedule.sql"), "utf8");
// The function under test is the one the thought leadership migration defines, not a copy.
const original = readFileSync(join(migrations, "20261130090000_thought_leadership.sql"), "utf8");
const fn = original.match(/create or replace function public\.enqueue_tl_plan_jobs\(\)[\s\S]*?end \$\$;/)?.[0] ?? "";

const SETUP = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema cron;
create table cron.job (jobname text primary key, schedule text, command text);
create function cron.schedule(name text, sched text, cmd text) returns bigint language sql as $$
  insert into cron.job values (name, sched, cmd) on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning 1::bigint $$;
create table public.app_settings (key text primary key, value text);
create table public.clients (id uuid primary key, archived_at timestamptz, thought_leadership_enabled boolean, tl_spend_allowed boolean);
create table public.tl_people (id uuid primary key, client_id uuid, archived_at timestamptz, status text);
create table public.scheduled_jobs (id uuid primary key default gen_random_uuid(), kind text, client_id uuid, dedupe_key text unique,
  priority smallint, available_at timestamptz, payload jsonb, status text not null default 'queued', created_at timestamptz not null default now());
create unique index scheduled_jobs_one_open_tl_plan on public.scheduled_jobs ((payload->>'person_id')) where kind = 'tl_plan' and status in ('queued', 'running');
`;

const C = "00000000-0000-0000-0000-0000000000c1";
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;

let db: PGlite;
beforeAll(async () => { expect(fn).not.toBe(""); db = new PGlite(); await db.exec(SETUP); await db.exec(fn); await db.exec(migration); await db.exec(migration); });
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  await db.exec(`delete from public.scheduled_jobs; delete from public.tl_people; delete from public.clients; delete from public.app_settings;
    insert into public.app_settings values ('tl_spend_approved', 'true');
    insert into public.clients values ('${C}', null, true, true);`);
});

const person = (n: number, status = "ready", archived = false) =>
  db.query("insert into public.tl_people values ($1, $2, $3, $4)", [id(n), C, archived ? new Date() : null, status]);
const sweep = async () => (await db.query<{ n: number }>("select public.enqueue_tl_plan_jobs() as n")).rows[0].n;

describe("the thought leadership plan extension", () => {
  it("runs every day, before the 06:20 drafting sweep", async () => {
    const { rows } = await db.query<{ schedule: string; command: string }>("select schedule, command from cron.job where jobname = 'tl-plan-extend'");
    expect(rows).toEqual([{ schedule: "5 6 * * *", command: expect.stringContaining("enqueue_tl_plan_jobs()") }]);
  });

  it("queues one plan job for each ready, active person, and none twice while one is open", async () => {
    await person(1);
    await person(2);
    await person(3, "new");
    await person(4, "ready", true);
    expect(await sweep()).toBe(2);
    expect(await sweep()).toBe(0);
    await db.exec("update public.scheduled_jobs set status = 'done'");
    expect(await sweep()).toBe(2);
  });

  it("queues nothing while spend is off or the client's spend is off", async () => {
    await person(1);
    await db.exec("update public.app_settings set value = 'false'");
    expect(await sweep()).toBe(0);
    await db.exec("update public.app_settings set value = 'true'; update public.clients set tl_spend_allowed = false");
    expect(await sweep()).toBe(0);
  });
});
