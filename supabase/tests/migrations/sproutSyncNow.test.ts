// @vitest-environment node
// 20261118130000_sprout_sync_now.sql, applied twice to PGlite beside the
// daily rule as 20261229160000_sprout_daily.sql has it: a run a person starts
// is queued once with a key of its own, never while a run is queued or
// running, and the daily run goes on beside it.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const migrations = join(functionsDir, "..", "migrations");
const migration = readFileSync(join(migrations, "20261118130000_sprout_sync_now.sql"), "utf8");
// The clock's rule as it was first declared (the last section of that file), then the daily rule over it, as in production.
const firstFile = readFileSync(join(migrations, "20261108130000_sprout_auto_onboarding.sql"), "utf8");
const first = firstFile.slice(firstFile.indexOf("create or replace function public.enqueue_sprout_onboarding_job"));
const daily = readFileSync(join(migrations, "20261229160000_sprout_daily.sql"), "utf8");

const SETUP = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
grant usage on schema public to anon, authenticated, service_role;
create table public.scheduled_jobs (
  id uuid primary key default gen_random_uuid(), kind text not null, client_id uuid, payload jsonb, dedupe_key text not null unique,
  priority smallint not null default 50, status text not null default 'queued', available_at timestamptz not null default now(),
  created_at timestamptz not null default now(), finished_at timestamptz);
`;

type Answer = { queued: boolean; job_id: string | null; dedupe_key: string | null };
type Job = { id: string; dedupe_key: string; status: string; priority: number; client_id: string | null; kind: string };

let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(SETUP);
  await db.exec(first);
  await db.exec(daily);
  await db.exec(daily);
  await db.exec(migration);
  await db.exec(migration);
}, 60_000);
afterAll(async () => { await db.close(); });
beforeEach(async () => { await db.exec("reset role; delete from public.scheduled_jobs"); });

const now = async () => (await db.query<{ a: Answer }>("select public.enqueue_sprout_onboarding_now() as a")).rows[0].a;
const clockAt = async (at: string) => (await db.query<{ a: { due: boolean; queued: boolean; dedupe_key: string | null; last_run: string | null } }>("select public.enqueue_sprout_onboarding_job($1::timestamptz) as a", [at])).rows[0].a;
const jobs = async () => (await db.query<Job>("select id, dedupe_key, status, priority, client_id, kind from public.scheduled_jobs order by created_at, dedupe_key")).rows;
const finish = (id: string, status: string, at: string) => db.query("update public.scheduled_jobs set status = $2, finished_at = $3::timestamptz where id = $1", [id, status, at]);

describe("enqueue_sprout_onboarding_now", () => {
  it("leaves the clock's own function and its line alone", () => {
    expect(daily).not.toMatch(/cron\.schedule/);
    expect(migration).not.toMatch(/function public\.enqueue_sprout_onboarding_job/);
    expect(migration).not.toMatch(/cron\./);
  });

  it("queues one sprout_onboarding job for now, with a key of its own", async () => {
    const answer = await now();
    expect(answer.queued).toBe(true);
    expect(answer.dedupe_key).toMatch(/^sprout_onboarding:now:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z:[0-9a-f]{12}$/);
    const all = await jobs();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ id: answer.job_id, kind: "sprout_onboarding", client_id: null, status: "queued", priority: 15, dedupe_key: answer.dedupe_key });
    const due = await db.query<{ due: boolean }>("select available_at <= now() as due from public.scheduled_jobs");
    expect(due.rows[0].due).toBe(true);
  });

  it("queues nothing while a run is queued or running, and names that run", async () => {
    const first = await now();
    expect(await now()).toEqual({ queued: false, job_id: first.job_id, dedupe_key: null });
    await db.query("update public.scheduled_jobs set status = 'running'");
    expect(await now()).toEqual({ queued: false, job_id: first.job_id, dedupe_key: null });
    expect(await jobs()).toHaveLength(1);
  });

  it("counts the daily run and the rest of a run as a run under way", async () => {
    // Monday 9 Nov 2026, 06:00 UTC: the daily run is queued.
    const monday = await clockAt("2026-11-09T06:00:00Z");
    expect(monday.queued).toBe(true);
    expect((await now()).queued).toBe(false);
    // It finishes and leaves the rest of its brands to a run a minute later.
    const [weeklyJob] = await jobs();
    await finish(weeklyJob.id, "done", "2026-11-09T06:02:00Z");
    await db.query("insert into public.scheduled_jobs (kind, client_id, payload, dedupe_key) values ('sprout_onboarding', null, '{\"left\":[\"1\"]}', $1)", [`sprout_onboarding:rest:${weeklyJob.id}`]);
    expect((await now()).queued).toBe(false);
    expect(await jobs()).toHaveLength(2);
  });

  it("queues again once the run before it is over, done or not", async () => {
    const first = await now();
    await finish(first.job_id!, "done", "2026-11-13T10:00:00Z");
    const second = await now();
    expect(second.queued).toBe(true);
    await finish(second.job_id!, "failed", "2026-11-13T10:30:00Z");
    const third = await now();
    expect(third.queued).toBe(true);
    expect(new Set([first.dedupe_key, second.dedupe_key, third.dedupe_key]).size).toBe(3);
  });

  it("lets the service role call it and nobody else", async () => {
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`set role ${role}`);
      await expect(db.query("select public.enqueue_sprout_onboarding_now()")).rejects.toThrow(/permission denied/);
      await db.exec("reset role");
    }
    await db.exec("set role service_role");
    expect((await now()).queued).toBe(true);
    await db.exec("reset role");
  });
});

describe("the daily run", () => {
  it("is queued every day of the week, once a day", async () => {
    // Monday 14 to Sunday 20 Dec 2026, 06:00 UTC.
    for (let day = 14; day <= 20; day++) {
      const at = `2026-12-${day}T06:00:00Z`;
      expect(await clockAt(at)).toMatchObject({ due: true, queued: true, dedupe_key: `sprout_onboarding:2026-12-${day}` });
      const job = (await jobs()).find((j) => j.dedupe_key === `sprout_onboarding:2026-12-${day}`)!;
      await finish(job.id, "done", `2026-12-${day}T06:01:00Z`);
      // Asked again the same day: the day has its run.
      expect((await clockAt(`2026-12-${day}T09:00:00Z`)).queued).toBe(false);
    }
    expect(await jobs()).toHaveLength(7);
  });

  it("runs the morning after a person synced, and on the same day as one", async () => {
    const pressed = await now();
    await finish(pressed.job_id!, "done", "2026-12-15T10:00:00Z");
    expect(await clockAt("2026-12-16T06:00:00Z")).toMatchObject({ due: true, queued: true, last_run: "2026-12-15" });
    // By its key: two runs created in the same millisecond have no order of their own.
    const daysRun = (await jobs()).find((j) => j.dedupe_key === "sprout_onboarding:2026-12-16")!;
    expect(daysRun.priority).toBe(50);
    await finish(daysRun.id, "done", "2026-12-16T06:01:00Z");
    const early = await now();
    await finish(early.job_id!, "done", "2026-12-17T05:00:00Z");
    expect((await clockAt("2026-12-17T06:00:00Z")).queued).toBe(true);
  });

  it("waits while a run is under way, and runs the next day", async () => {
    const pressed = await now();
    expect(await clockAt("2026-12-16T06:00:00Z")).toMatchObject({ due: false, queued: false });
    expect(await jobs()).toHaveLength(1);
    await finish(pressed.job_id!, "failed", "2026-12-16T06:10:00Z");
    expect((await clockAt("2026-12-17T06:00:00Z")).queued).toBe(true);
  });

  it("queues nothing on a dry run, and is only the service role's to call", async () => {
    const dry = (await db.query<{ a: { due: boolean; queued: boolean } }>("select public.enqueue_sprout_onboarding_job('2026-12-16T06:00:00Z'::timestamptz, true) as a")).rows[0].a;
    expect(dry).toMatchObject({ due: true, queued: false });
    expect(await jobs()).toHaveLength(0);
    for (const role of ["anon", "authenticated"]) {
      await db.exec(`set role ${role}`);
      await expect(db.query("select public.enqueue_sprout_onboarding_job()")).rejects.toThrow(/permission denied/);
      await db.exec("reset role");
    }
  });
});
