// @vitest-environment node
// 20261208210000_live_checks.sql, applied to PGlite (twice, as a rerun would): every night the live data is checked
// for states that should never last, and each is kept in live_check_findings. Owner, 8 Dec 2026: "every week when i go
// over the app with the social team i find something else that needs fixing".
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const migration = readFileSync(join(functionsDir, "..", "migrations", "20261208210000_live_checks.sql"), "utf8");

const SETUP = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema cron;
create table cron.job (jobname text primary key, schedule text, command text);
create function cron.schedule(name text, sched text, cmd text) returns bigint language sql as $$
  insert into cron.job values (name, sched, cmd) on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning 1::bigint $$;
create table public.clients (id uuid primary key, name text, archived_at timestamptz, tl_only boolean not null default false,
  exclude_from_reporting boolean, strategy_only boolean not null default false, demo_job_id uuid);
create function public.is_oauth_session() returns boolean language sql stable as $$ select false $$;
create function public.client_strategy_only(p uuid) returns boolean language sql stable as $$ select strategy_only from public.clients where id = p $$;
create table public.scheduled_jobs (id uuid primary key default gen_random_uuid(), kind text, client_id uuid, status text, reason text,
  lease_until timestamptz, available_at timestamptz, updated_at timestamptz, finished_at timestamptz, result jsonb);
create table public.sprout_profiles (id uuid primary key default gen_random_uuid(), client_id uuid, sprout_profile_id bigint, profile_name text,
  native_name text, network_type text, is_active boolean, assigned_at timestamptz);
create table public.design_requests (id uuid primary key default gen_random_uuid(), client_id uuid, status text, stage text, updated_at timestamptz);
create table public.media_jobs (id uuid primary key default gen_random_uuid(), client_id uuid, kind text, status text, updated_at timestamptz);
create table public.canva_finish_jobs (id uuid primary key default gen_random_uuid(), client_id uuid, status text, step text, updated_at timestamptz);
create table public.report_pipeline_runs (id uuid primary key default gen_random_uuid(), client_id uuid, kind text, status text, step text,
  heartbeat_at timestamptz, started_at timestamptz, finished_at timestamptz);
create table public.reports (id uuid primary key default gen_random_uuid(), client_id uuid, status text, created_at timestamptz);
create table public.competitive_reports (id uuid primary key default gen_random_uuid(), client_id uuid, status text, created_at timestamptz);
create table public.report_schedules (id uuid primary key default gen_random_uuid(), client_id uuid, report_kind text, is_active boolean,
  next_run_at timestamptz, last_result text);
create table public.competitor_sets (id uuid primary key default gen_random_uuid(), client_id uuid, status text);
create table public.calendar_plans (id uuid primary key default gen_random_uuid(), client_id uuid, week_start date, status text, error text);
create table public.calendar_posts (id uuid primary key default gen_random_uuid(), plan_id uuid);
create table public.tl_people (id uuid primary key default gen_random_uuid(), client_id uuid, full_name text, status text, archived_at timestamptz,
  last_read_at timestamptz, last_good_read_at timestamptz, created_at timestamptz);
create table public.social_profiles (id uuid primary key default gen_random_uuid(), client_id uuid, competitor_id uuid, platform text, handle text,
  active boolean, confirmed boolean, last_read_status text, last_read_at timestamptz);
`;

const NOW = "2026-12-08T05:30:00Z"; // a Tuesday
const WEEK = "2026-12-07";
const ago = (hours: number) => new Date(Date.parse(NOW) - hours * 3_600_000).toISOString();
const id = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const A = id(1), B = id(2), SO = id(3), TL = id(4), GONE = id(5);

let db: PGlite;
beforeAll(async () => { db = new PGlite(); await db.exec(SETUP); await db.exec(migration); await db.exec(migration); });
afterAll(async () => { await db.close(); });
beforeEach(async () => {
  await db.exec(`truncate public.clients, public.scheduled_jobs, public.design_requests, public.media_jobs, public.canva_finish_jobs,
    public.report_pipeline_runs, public.reports, public.competitive_reports, public.report_schedules, public.competitor_sets,
    public.calendar_plans, public.calendar_posts, public.tl_people, public.social_profiles, public.sprout_profiles, public.live_check_findings;`);
  await db.query(`insert into public.clients (id, name, archived_at, tl_only, strategy_only) values
    ($1, 'A', null, false, false), ($2, 'B', null, false, false), ($3, 'Strategy only', null, false, true),
    ($4, 'TL only', null, true, false), ($5, 'Archived', $6, false, false)`, [A, B, SO, TL, GONE, ago(100)]);
  // Every client planned this week, so week_missing stays quiet unless a test removes a plan.
  for (const c of [A, B]) await db.query("insert into public.calendar_plans (client_id, week_start, status) values ($1, $2, 'ready')", [c, WEEK]);
  await db.exec("insert into public.calendar_posts (plan_id) select id from public.calendar_plans");
});

const run = async (at = NOW) => (await db.query<{ n: number }>("select public.run_live_checks($1) as n", [at])).rows[0].n;
const found = async () => (await db.query<{ check_name: string; client_id: string | null; subject: string | null }>(
  "select check_name, client_id, subject from public.live_check_findings order by check_name, subject")).rows;

describe("the nightly live checks", () => {
  it("run every day at 05:30 UTC, before the 07:15 daily run", async () => {
    const { rows } = await db.query<{ schedule: string; command: string }>("select schedule, command from cron.job where jobname = 'live-checks'");
    expect(rows).toEqual([{ schedule: "30 5 * * *", command: expect.stringContaining("run_live_checks()") }]);
  });

  it("find nothing in healthy data", async () => {
    await db.query(`insert into public.scheduled_jobs (kind, client_id, status, updated_at, lease_until, available_at) values
      ('week_plan', $1, 'done', $2, null, null), ('dispatch', $1, 'running', $2, $3, null), ('lifecycle', $1, 'queued', $2, null, $4)`,
      [A, ago(1), ago(-0.5), ago(1)]);
    await db.query("insert into public.design_requests (client_id, status, updated_at) values ($1, 'closed', $2), ($1, 'designing', $3)", [A, ago(48), ago(0.5)]);
    await db.query("insert into public.report_pipeline_runs (client_id, kind, status, heartbeat_at, started_at, finished_at) values ($1, 'social', 'done', $2, $2, $2)", [A, ago(5)]);
    expect(await run()).toBe(0);
    expect(await found()).toEqual([]);
  });

  it("find each kind of stuck or failed work", async () => {
    await db.query(`insert into public.scheduled_jobs (kind, client_id, status, reason, updated_at, lease_until, available_at) values
      ('week_plan', $1, 'failed', 'Tried 4 times without finishing.', $2, null, null),
      ('dispatch', $1, 'running', null, $3, $3, null),
      ('lifecycle', $1, 'queued', null, $4, null, $4)`, [A, ago(2), ago(3), ago(8)]);
    await db.query("insert into public.design_requests (client_id, status, stage, updated_at) values ($1, 'designing', 'render', $2)", [A, ago(3)]);
    await db.query("insert into public.media_jobs (client_id, kind, status, updated_at) values ($1, 'video', 'running', $2)", [A, ago(3)]);
    await db.query("insert into public.canva_finish_jobs (client_id, status, step, updated_at) values ($1, 'running', 'export', $2)", [A, ago(3)]);
    await db.query("insert into public.report_pipeline_runs (client_id, kind, status, step, heartbeat_at, started_at) values ($1, 'social', 'running', 'write', $2, $3)", [A, ago(2), ago(4)]);
    await db.query("insert into public.reports (client_id, status, created_at) values ($1, 'running', $2)", [A, ago(7)]);
    await db.query("insert into public.competitive_reports (client_id, status, created_at) values ($1, 'running', $2)", [A, ago(7)]);
    expect((await found()).length).toBe(0);
    await run();
    expect((await found()).map((f) => f.check_name)).toEqual([
      "design_stuck", "finish_stuck", "job_failed", "job_late", "job_stuck", "media_stuck", "pipeline_stuck", "report_stuck", "report_stuck",
    ]);
  });

  it("flag an overdue schedule, except one meant to wait: social with no connected accounts, competitive with no confirmed set", async () => {
    await db.query(`insert into public.report_schedules (client_id, report_kind, is_active, next_run_at, last_result) values
      ($1, 'competitive', true, $3, 'Waiting for this set''s first profile reads.'),
      ($2, 'competitive', true, $3, 'Waiting for a confirmed competitor set.'),
      ($4, 'social', true, $3, null),
      ($5, 'social', true, $3, null),
      ($1, 'social', true, $6, null),
      ($1, 'social', false, $3, null)`, [A, B, ago(48), SO, TL, ago(2)]);
    await db.query("insert into public.competitor_sets (client_id, status) values ($1, 'confirmed'), ($2, 'draft')", [A, B]);
    await run();
    expect(await found()).toEqual([{ check_name: "schedule_overdue", client_id: A, subject: "competitive" }]);
  });

  it("flag a week with no plan, a failed plan or an empty ready plan, from Tuesday, for clients planned every week", async () => {
    await db.exec("delete from public.calendar_posts; delete from public.calendar_plans");
    await db.query("insert into public.calendar_plans (client_id, week_start, status, error) values ($1, $2, 'failed', 'The planner''s reply had no usable posts.')", [A, WEEK]);
    await db.query("insert into public.calendar_plans (client_id, week_start, status) values ($1, $2, 'ready')", [B, WEEK]);
    await run();
    expect((await found()).map((f) => [f.check_name, f.client_id])).toEqual([["week_empty", B], ["week_missing", A]]);
    await db.exec("delete from public.live_check_findings");
    await run("2026-12-07T05:30:00Z"); // Monday: the week is still being planned
    expect((await found()).filter((f) => f.check_name === "week_missing")).toEqual([]);
  });

  it("flag a person not read for 14 days and a client's own profile whose reads keep failing", async () => {
    await db.query(`insert into public.tl_people (client_id, full_name, status, last_good_read_at, created_at) values
      ($1, 'Stale', 'ready', $2, $2), ($1, 'Fresh', 'ready', $3, $2), ($1, 'Reading', 'reading', null, $2)`, [A, ago(24 * 20), ago(24)]);
    await db.query(`insert into public.social_profiles (client_id, competitor_id, platform, handle, active, confirmed, last_read_status, last_read_at) values
      ($1, null, 'instagram', 'own_failing', true, true, 'failed', $2),
      ($1, null, 'tiktok', 'own_fine', true, true, 'done', $2),
      ($1, $3, 'instagram', 'competitor', true, true, 'failed', $2),
      ($1, null, 'facebook', 'own_recent', true, true, 'failed', $4)`, [A, ago(24 * 4), B, ago(2)]);
    await run();
    expect((await found()).map((f) => [f.check_name, f.subject])).toEqual([["person_unread", "Stale"], ["profile_failing", "instagram:own_failing"]]);
  });

  // Live check 8 Dec 2026: Wendover's LinkedIn page left the agency's Sprout account while the client still listed it,
  // and every Analytics read that named it was refused. The weekly Sprout run lists every page Sprout has.
  it("flag a client's Sprout page that the last weekly Sprout run no longer lists", async () => {
    const sproutRun = { results: [{ brand: "A", profiles: [{ id: "101", network: "facebook" }] }] };
    await db.query("insert into public.scheduled_jobs (kind, status, finished_at, result) values ('sprout_onboarding', 'done', $1, $2)", [ago(24), JSON.stringify(sproutRun)]);
    await db.query(`insert into public.sprout_profiles (client_id, sprout_profile_id, native_name, network_type, is_active, assigned_at) values
      ($1, 101, 'a_listed', 'facebook', true, $2),
      ($1, 102, 'a-page', 'linkedin_company', true, $2),
      ($1, 103, 'a_new', 'tiktok', true, $3),
      ($1, 104, 'a_off', 'instagram', false, $2),
      ($4, 105, 'tl-page', 'linkedin_company', true, null),
      ($5, 106, 'gone-page', 'linkedin_company', true, $2)`, [A, ago(24 * 30), ago(2), TL, GONE]);
    await run();
    // A page added after the run (a_new) waits for the next one; a page switched off and an archived client's are not asked about.
    expect((await found()).map((f) => [f.check_name, f.subject])).toEqual([["sprout_disconnected", "linkedin_company:a-page"], ["sprout_disconnected", "linkedin_company:tl-page"]]);
  });

  it("say nothing of Sprout pages when no weekly Sprout run finished in the last 8 days", async () => {
    await db.query("insert into public.scheduled_jobs (kind, status, finished_at, result) values ('sprout_onboarding', 'done', $1, $2)", [ago(24 * 9), JSON.stringify({ results: [] })]);
    await db.query("insert into public.sprout_profiles (client_id, sprout_profile_id, native_name, network_type, is_active, assigned_at) values ($1, 102, 'a-page', 'linkedin_company', true, $2)", [A, ago(24 * 30)]);
    await run();
    expect(await found()).toEqual([]);
  });

  it("leave out archived and TL-only clients", async () => {
    for (const c of [GONE, TL]) {
      await db.query("insert into public.report_schedules (client_id, report_kind, is_active, next_run_at) values ($1, 'social', true, $2)", [c, ago(48)]);
    }
    await run();
    expect(await found()).toEqual([]);
  });

  it("replace a day's findings when run again that day, and drop those older than 30 days", async () => {
    await db.query("insert into public.scheduled_jobs (kind, client_id, status, reason, updated_at) values ('week_plan', $1, 'failed', 'x', $2)", [A, ago(2)]);
    await db.query("insert into public.live_check_findings (checked_on, check_name, detail) values ('2026-11-01', 'job_failed', 'old'), ('2026-11-20', 'job_failed', 'kept')");
    await run();
    await run();
    const { rows } = await db.query<{ checked_on: string; n: number }>("select checked_on::text, count(*)::int as n from public.live_check_findings group by 1 order by 1");
    expect(rows).toEqual([{ checked_on: "2026-11-20", n: 1 }, { checked_on: "2026-12-08", n: 1 }]);
  });

  it("are kept from every signed-in role", async () => {
    const { rows } = await db.query<{ anon: boolean; authed: boolean; run: boolean }>(`select
      has_table_privilege('anon', 'public.live_check_findings', 'select') as anon,
      has_table_privilege('authenticated', 'public.live_check_findings', 'select') as authed,
      has_function_privilege('authenticated', 'public.run_live_checks(timestamptz)', 'execute') as run`);
    expect(rows[0]).toEqual({ anon: false, authed: false, run: false });
  });
});
