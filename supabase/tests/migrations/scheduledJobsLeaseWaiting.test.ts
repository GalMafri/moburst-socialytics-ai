// @vitest-environment node
// 20261213170000_scheduled_jobs_lease_waiting_counts.sql, applied to PGlite on
// top of the attempt-cap lease: a job that has waited long goes ahead of a
// fresher job of a higher priority, so a stream of stepped jobs (tl_draft,
// which puts itself back a few seconds ahead after each step) can no longer
// hold a lower-priority job (satellite_setup) back for as long as it lasts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const migrations = join(functionsDir, "..", "migrations");
const CAP = readFileSync(join(migrations, "20261113103000_scheduled_jobs_lease_attempt_cap.sql"), "utf8");
const WAITING = readFileSync(join(migrations, "20261213170000_scheduled_jobs_lease_waiting_counts.sql"), "utf8");

const SETUP = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create table public.scheduled_jobs (
  id uuid primary key default gen_random_uuid(), kind text not null, status text not null default 'queued',
  priority smallint not null default 50, attempts integer not null default 0, max_attempts integer not null default 3,
  available_at timestamptz not null default now(), lease_until timestamptz, reason text,
  created_at timestamptz not null default now(), started_at timestamptz, finished_at timestamptz, updated_at timestamptz not null default now());
`;

const open = async (...sql: string[]): Promise<PGlite> => {
  const db = new PGlite();
  await db.exec(SETUP);
  for (const s of sql) await db.exec(s);
  return db;
};

let db: PGlite;
beforeAll(async () => { db = await open(CAP, WAITING, WAITING); });
afterAll(async () => { await db.close(); });
beforeEach(async () => { await db.exec("delete from public.scheduled_jobs"); });

/** A queued job that could first be leased `waited` seconds ago. */
const add = async (d: PGlite, kind: string, priority: number, waited: number, extra: { status?: string; attempts?: number } = {}): Promise<string> => {
  const status = extra.status ?? "queued";
  const { rows } = await d.query<{ id: string }>(
    `insert into public.scheduled_jobs (kind, priority, status, attempts, available_at, created_at, lease_until)
     values ($1, $2, $3, $4, now() - make_interval(secs => $5), now() - make_interval(secs => $5), ${status === "running" ? "now() - make_interval(secs => $6)" : "null"})
     returning id`,
    status === "running" ? [kind, priority, status, extra.attempts ?? 0, waited + 600, waited] : [kind, priority, status, extra.attempts ?? 0, waited],
  );
  return rows[0].id;
};
const lease = async (d: PGlite = db) => (await d.query<{ id: string; kind: string }>("select id, kind from public.scheduled_jobs_lease(300)")).rows;
const leaseOne = async (d: PGlite = db) => (await lease(d))[0]?.id;

describe("scheduled_jobs_lease: time waited counts", () => {
  it("leases a priority-50 job that has waited past the threshold before a just-available priority-45 job", async () => {
    const setup = await add(db, "satellite_setup", 50, 7 * 60);
    const draft = await add(db, "tl_draft", 45, 0);
    expect(await leaseOne()).toBe(setup);
    expect(await leaseOne()).toBe(draft);
  });

  it("still follows priority between fresh jobs", async () => {
    const low = await add(db, "satellite_setup", 50, 5);
    const high = await add(db, "tl_draft", 45, 0);
    const top = await add(db, "feed_refresh", 10, 0);
    expect(await leaseOne()).toBe(top);
    expect(await leaseOne()).toBe(high);
    expect(await leaseOne()).toBe(low);
  });

  it("a short wait is not enough to pass a higher priority", async () => {
    const setup = await add(db, "satellite_setup", 50, 60);
    const draft = await add(db, "tl_draft", 45, 0);
    expect(await leaseOne()).toBe(draft);
    expect(await leaseOne()).toBe(setup);
  });

  it("after 10 minutes the credit grows slowly: an old backlog does not shut out fresh urgent work", async () => {
    // A report_text (70) that has waited 20 minutes: 18 + 1200/300 = 22 points, still behind a fresh tl_draft (45).
    const report = await add(db, "report_text", 70, 20 * 60);
    const draft = await add(db, "tl_draft", 45, 0);
    expect(await leaseOne()).toBe(draft);
    expect(await leaseOne()).toBe(report);
  });

  it("but no job waits for ever: after 35 minutes a report_text goes ahead of a fresh tl_draft, never of a fresh feed refresh", async () => {
    const report = await add(db, "report_text", 70, 40 * 60);
    const draft = await add(db, "tl_draft", 45, 0);
    const feed = await add(db, "feed_refresh", 10, 0);
    expect(await leaseOne()).toBe(feed);
    expect(await leaseOne()).toBe(report);
    expect(await leaseOne()).toBe(draft);
  });

  it("counts a dead worker's job from when its lease ran out", async () => {
    // Created long ago, but its lease ran out only 10 seconds ago: no credit for the time it was running.
    const dead = await add(db, "week_plan", 50, 10, { status: "running", attempts: 1 });
    const draft = await add(db, "tl_draft", 45, 0);
    expect(await leaseOne()).toBe(draft);
    expect(await leaseOne()).toBe(dead);
  });

  it("keeps the rest of the lease: never a pipeline job, nothing not yet available, the attempt cap", async () => {
    await add(db, "report_pipeline", 10, 3600);
    await db.query("insert into public.scheduled_jobs (kind, priority, available_at) values ('tl_draft', 45, now() + interval '5 seconds')");
    const spent = await add(db, "week_plan", 40, 3600, { attempts: 4 });
    expect(await lease()).toEqual([]);
    expect((await db.query<{ status: string }>("select status from public.scheduled_jobs where id = $1", [spent])).rows[0].status).toBe("failed");
  });

  it("takes the row with for update skip locked, one at a time", () => {
    expect(WAITING).toMatch(/limit 1\s+for update of s skip locked/);
  });
});

describe("a stream of stepped jobs", () => {
  // Ten tl_draft jobs take turns: each lease runs one step, which puts the job back at
  // once (available now). Between leases 20 seconds pass. The satellite_setup job is
  // queued at the start.
  const stream = async (d: PGlite, ticks: number): Promise<number | null> => {
    await d.exec("delete from public.scheduled_jobs");
    for (let i = 0; i < 10; i++) await add(d, "tl_draft", 45, 0);
    const setup = await add(d, "satellite_setup", 50, 0);
    for (let t = 1; t <= ticks; t++) {
      await d.exec("update public.scheduled_jobs set available_at = available_at - interval '20 seconds', created_at = created_at - interval '20 seconds'");
      const id = await leaseOne(d);
      if (id === setup) return t;
      await d.query("update public.scheduled_jobs set status = 'queued', attempts = 0, lease_until = null, available_at = now() where id = $1", [id]);
    }
    return null;
  };

  it("leases the lower-priority job within a few minutes", async () => {
    const tick = await stream(db, 60);
    expect(tick).not.toBeNull();
    expect(tick! * 20).toBeLessThanOrEqual(8 * 60);
  });

  it("where the old order never did", async () => {
    const old = await open(CAP);
    try {
      expect(await stream(old, 60)).toBeNull();
    } finally {
      await old.close();
    }
  });
});
