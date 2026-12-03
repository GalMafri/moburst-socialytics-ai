// @vitest-environment node
// 20261203090000_tl_auto_draft_schedule.sql, applied to PGlite: the drafting
// sweep is scheduled daily and queues a draft for each idea in the next 10
// days of a person with Auto-draft on, never twice while one is open, and not
// again for a piece whose scheduled draft failed in the last 7 days.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const migration = readFileSync(join(functionsDir, "..", "migrations", "20261203090000_tl_auto_draft_schedule.sql"), "utf8");

const SETUP = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema cron;
create table cron.job (jobname text primary key, schedule text, command text);
create function cron.schedule(name text, sched text, cmd text) returns bigint language sql as $$
  insert into cron.job values (name, sched, cmd) on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning 1::bigint $$;
create table public.app_settings (key text primary key, value text);
create table public.clients (id uuid primary key, archived_at timestamptz, thought_leadership_enabled boolean, tl_spend_allowed boolean);
create table public.tl_people (id uuid primary key, client_id uuid, archived_at timestamptz, auto_draft boolean);
create table public.tl_pieces (id uuid primary key, client_id uuid, person_id uuid, status text, date_passed boolean default false, planned_for date);
create table public.scheduled_jobs (id uuid primary key default gen_random_uuid(), kind text, client_id uuid, dedupe_key text unique,
  priority smallint, available_at timestamptz, payload jsonb, status text not null default 'queued', created_at timestamptz not null default now());
`;

const C = "00000000-0000-0000-0000-0000000000c1";
const ON = "00000000-0000-0000-0000-0000000000a1";
const OFF = "00000000-0000-0000-0000-0000000000a2";
const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;

let db: PGlite;
beforeAll(async () => { db = new PGlite(); await db.exec(SETUP); await db.exec(migration); await db.exec(migration); });
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  await db.exec(`delete from public.scheduled_jobs; delete from public.tl_pieces; delete from public.tl_people; delete from public.clients; delete from public.app_settings;
    insert into public.app_settings values ('tl_spend_approved', 'true');
    insert into public.clients values ('${C}', null, true, true);
    insert into public.tl_people values ('${ON}', '${C}', null, true), ('${OFF}', '${C}', null, false);`);
});

const idea = (n: number, person: string, inDays: number, status = "idea") =>
  db.query(`insert into public.tl_pieces values ($1, $2, $3, $4, false, current_date + $5::int)`, [id(n), C, person, status, inDays]);
const sweep = async () => (await db.query<{ n: number }>("select public.enqueue_tl_draft_jobs() as n")).rows[0].n;
const queued = async () => (await db.query<{ piece: string; scheduled: string }>("select payload->>'piece_id' as piece, payload->>'scheduled' as scheduled from public.scheduled_jobs where kind = 'tl_draft' and status = 'queued' order by 1")).rows;

describe("the thought leadership drafting sweep", () => {
  it("runs every day", async () => {
    const { rows } = await db.query<{ schedule: string; command: string }>("select schedule, command from cron.job where jobname = 'tl-auto-draft'");
    expect(rows).toEqual([{ schedule: "20 6 * * *", command: expect.stringContaining("enqueue_tl_draft_jobs()") }]);
  });

  it("queues a draft for each idea in the next 10 days of a person with Auto-draft on, and nothing twice", async () => {
    await idea(1, ON, 0);
    await idea(2, ON, 10);
    await idea(3, ON, 11);
    await idea(4, OFF, 2);
    await idea(5, ON, 3, "draft");
    expect(await sweep()).toBe(2);
    expect(await queued()).toEqual([{ piece: id(1), scheduled: "true" }, { piece: id(2), scheduled: "true" }]);
    expect(await sweep()).toBe(0);
  });

  it("does not queue again a piece whose scheduled draft failed in the last 7 days, and does after", async () => {
    await idea(1, ON, 2);
    await db.query(`insert into public.scheduled_jobs (kind, client_id, dedupe_key, payload, status, created_at) values ('tl_draft', $1, 'f1', jsonb_build_object('piece_id', $2::text, 'scheduled', true), 'failed', now() - interval '1 day')`, [C, id(1)]);
    expect(await sweep()).toBe(0);
    await db.exec("update public.scheduled_jobs set created_at = now() - interval '8 days'");
    expect(await sweep()).toBe(1);
  });

  it("queues nothing while spend is off", async () => {
    await idea(1, ON, 2);
    await db.exec("update public.app_settings set value = 'false'");
    expect(await sweep()).toBe(0);
  });
});
