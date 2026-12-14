// @vitest-environment node
// 20261214080000_scheduled_jobs_pressed_lane.sql, applied to PGlite on top of the earlier leases: work someone pressed a
// button for (a thought leadership plan, draft or image that names who asked and is not scheduled) runs in a lane of
// its own. On Monday 14 Dec 2026 a New copy press and two New image presses waited over 20 minutes behind the weekly
// batch of week plans and week moments.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const migrations = join(functionsDir, "..", "migrations");
const read = (f: string) => readFileSync(join(migrations, f), "utf8");
const CAP = read("20261113103000_scheduled_jobs_lease_attempt_cap.sql");
const WAITING = read("20261213170000_scheduled_jobs_lease_waiting_counts.sql");
const PRESSED = read("20261214080000_scheduled_jobs_pressed_lane.sql");

const SETUP = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create table public.scheduled_jobs (
  id uuid primary key default gen_random_uuid(), kind text not null, status text not null default 'queued',
  priority smallint not null default 50, attempts integer not null default 0, max_attempts integer not null default 3,
  available_at timestamptz not null default now(), lease_until timestamptz, reason text, payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(), started_at timestamptz, finished_at timestamptz, updated_at timestamptz not null default now());
`;

let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(SETUP);
  // Applied twice: the migration can run again.
  for (const s of [CAP, WAITING, PRESSED, PRESSED]) await db.exec(s);
});
afterAll(async () => { await db.close(); });
beforeEach(async () => { await db.exec("delete from public.scheduled_jobs"); });

const PRESS = { piece_id: "p1", requested_by: "user-1", requested_by_staff: true };

/** A queued job that could first be leased `waited` seconds ago. */
const add = async (kind: string, priority: number, waited: number, payload: Record<string, unknown> = {}, status = "queued"): Promise<string> => {
  const { rows } = await db.query<{ id: string }>(
    `insert into public.scheduled_jobs (kind, priority, status, payload, available_at, created_at, lease_until)
     values ($1, $2, $3, $4::jsonb, now() - make_interval(secs => $5), now() - make_interval(secs => $5), ${status === "running" ? "now() + interval '200 seconds'" : "null"})
     returning id`,
    [kind, priority, status, JSON.stringify(payload), waited],
  );
  return rows[0].id;
};
const main = async () => (await db.query<{ id: string }>("select id from public.scheduled_jobs_lease(300)")).rows.map((r) => r.id);
const pressed = async (max = 3) => (await db.query<{ id: string }>(`select id from public.scheduled_jobs_lease_pressed(300, ${max})`)).rows.map((r) => r.id);

describe("which jobs are pressed", () => {
  it("a plan, draft or image that names who asked and is not scheduled", async () => {
    const is = async (kind: string, payload: Record<string, unknown>) =>
      (await db.query<{ p: boolean }>("select public.scheduled_jobs_is_pressed($1, $2::jsonb) as p", [kind, JSON.stringify(payload)])).rows[0].p;
    for (const kind of ["tl_plan", "tl_draft", "tl_image"]) expect(await is(kind, PRESS)).toBe(true);
    // The weekly walk's drafts and the remakes after a look changes.
    expect(await is("tl_draft", { ...PRESS, scheduled: true })).toBe(false);
    expect(await is("tl_image", { piece_id: "p1", scheduled: true, upgrade: true })).toBe(false);
    // Nobody asked, or another kind.
    expect(await is("tl_draft", { piece_id: "p1" })).toBe(false);
    expect(await is("week_plan", PRESS)).toBe(false);
    expect(await is("tl_read", PRESS)).toBe(false);
  });
});

describe("the Monday batch", () => {
  it("a New copy press is leased at once while 42 batch jobs that waited as long are queued", async () => {
    for (let i = 0; i < 21; i++) await add("week_plan", 40, 20 * 60);
    for (let i = 0; i < 21; i++) await add("week_moments", 40, 20 * 60);
    const copy = await add("tl_draft", 45, 20 * 60, PRESS);
    const image = await add("tl_image", 45, 10 * 60, { ...PRESS, style: "photo" });
    expect((await pressed()).sort()).toEqual([copy, image].sort());
  });

  it("the main lease never hands out a pressed job, and still hands out scheduled thought leadership work", async () => {
    await add("tl_draft", 45, 3600, PRESS);
    const walk = await add("tl_draft", 45, 60, { ...PRESS, scheduled: true });
    const plan = await add("week_plan", 40, 30);
    expect(await main()).toEqual([plan]);
    expect(await main()).toEqual([walk]);
    expect(await main()).toEqual([]);
  });
});

describe("scheduled_jobs_lease_pressed", () => {
  it("leases no more than the room left across every worker, oldest first", async () => {
    await add("tl_image", 45, 0, PRESS, "running");
    const a = await add("tl_draft", 45, 300, PRESS);
    const b = await add("tl_draft", 45, 200, PRESS);
    await add("tl_draft", 45, 100, PRESS);
    expect((await pressed(3)).sort()).toEqual([a, b].sort());
    expect(await pressed(3)).toEqual([]);
  });

  it("leaves what is not due yet, and closes a job past its attempts", async () => {
    await db.query("insert into public.scheduled_jobs (kind, priority, payload, available_at) values ('tl_draft', 45, $1::jsonb, now() + interval '5 seconds')", [JSON.stringify(PRESS)]);
    const { rows } = await db.query<{ id: string }>("insert into public.scheduled_jobs (kind, priority, payload, attempts) values ('tl_draft', 45, $1::jsonb, 4) returning id", [JSON.stringify(PRESS)]);
    expect(await pressed()).toEqual([]);
    expect((await db.query<{ status: string }>("select status from public.scheduled_jobs where id = $1", [rows[0].id])).rows[0].status).toBe("failed");
  });

  it("is for the service role only", () => {
    expect(PRESSED).toMatch(/revoke all on function public\.scheduled_jobs_lease_pressed\(integer, integer\) from public, anon, authenticated/);
    expect(PRESSED).toMatch(/grant execute on function public\.scheduled_jobs_lease_pressed\(integer, integer\) to service_role/);
  });
});
