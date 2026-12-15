// @vitest-environment node
// 20261201100000_strategy_only_calendar_open.sql. A strategy-only client (no
// active account in Sprout) gets its weekly calendar, trends and competitive
// report like any client (Lital, 1 Dec 2026). Its monthly social report still
// waits for an account: no social dispatch, no first report, and a due social
// schedule is not a gap.
//
// Read as text: each function restated from its latest definition with only
// the strategy-only condition changed. Then applied to PGlite after
// 20261118140000 (twice, as a rerun would) and run.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const migrations = join(functionsDir, "..", "migrations");
const FILE = "20261201100000_strategy_only_calendar_open.sql";
const BEFORE = "20261118140000_strategy_only_clients.sql";
const raw = readFileSync(join(migrations, FILE), "utf8");
const before = readFileSync(join(migrations, BEFORE), "utf8");
const flat = (text: string) => text.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();
const sql = flat(raw);
const definition = (text: string, name: string) => {
  const m = new RegExp(`create or replace function public\\.${name}\\(([^)]*)\\)([\\s\\S]*?)\\$\\$([\\s\\S]*?)\\$\\$;`, "i").exec(text);
  if (!m) throw new Error(`${name} is not defined`);
  return { args: m[1].trim(), head: m[2].trim(), body: m[3].trim() };
};
const earlier = (file: string, name: string) => definition(flat(readFileSync(join(migrations, file), "utf8")), name);
const GATE = " and not public.client_strategy_only(c.id)";
const SOCIAL_GATE = " and (s.report_kind = 'competitive' or not public.client_strategy_only(c.id))";

describe(`${FILE}, as text`, () => {
  it("restates six functions and adds nothing else: no table, column, policy, trigger or row", () => {
    expect(sql).not.toMatch(/\bdrop\b|\btruncate\b|\balter\b|create table|create (unique )?index|create trigger|create policy|create (or replace )?view|enable row level security|\bupdate public\.clients\b/i);
    expect(sql.match(/create or replace function public\.([a-z_]+)\(/gi)?.map((m) => m.replace(/^.*public\./i, "").replace("(", ""))).toEqual([
      "calendar_request_week", "calendar_request_revision", "enqueue_scheduled_report_jobs", "scheduled_report_gaps", "enqueue_trend_refresh_jobs", "lifecycle_first_output",
    ]);
    expect(sql).not.toMatch(/create function/i);
  });

  it("takes the strategy-only refusal out of calendar_request_week and changes nothing else", () => {
    const was = earlier(BEFORE, "calendar_request_week");
    const now = definition(sql, "calendar_request_week");
    const refusal = " if public.client_strategy_only(p_client) then raise exception 'This client is set up for strategy only, so its calendar is not planned until its social accounts are connected.'; end if;";
    expect(now.args).toBe(was.args);
    expect(now.head).toBe(was.head);
    expect(was.body).toContain(refusal);
    expect(now.body).toBe(was.body.replace(refusal, ""));
    // The function the strategy-only migration restated is, again, the one before it.
    expect(now.body).toBe(earlier("20261110100000_calendar_plan_cancel.sql", "calendar_request_week").body);
    expect(sql).toContain("revoke all on function public.calendar_request_week(uuid, date, text, uuid) from public, anon, authenticated;");
    expect(sql).toContain("grant execute on function public.calendar_request_week(uuid, date, text, uuid) to service_role;");
  });

  it("takes the strategy-only refusal out of calendar_request_revision and changes nothing else", () => {
    const was = earlier(BEFORE, "calendar_request_revision");
    const now = definition(sql, "calendar_request_revision");
    const refusal = " if exists (select 1 from calendar_plans p where p.id = p_plan and public.client_strategy_only(p.client_id)) then raise exception 'This client is set up for strategy only, so its calendar is not revised until its social accounts are connected.'; end if;";
    expect(now.args).toBe(was.args);
    expect(now.head).toBe(was.head);
    expect(was.body).toContain(refusal);
    expect(now.body).toBe(was.body.replace(refusal, ""));
    expect(now.body).toBe(earlier("20261118110000_calendar_replan.sql", "calendar_request_revision").body);
    expect(sql).toContain("grant execute on function public.calendar_request_revision(uuid, text, uuid, text) to service_role;");
  });

  it("keeps the condition in the daily run on the due monthly social schedules only", () => {
    const was = earlier(BEFORE, "enqueue_scheduled_report_jobs");
    const now = definition(sql, "enqueue_scheduled_report_jobs");
    expect(now.args).toBe(was.args);
    expect(now.head).toBe(was.head);
    expect(now.body).not.toContain(GATE);
    expect(now.body.split(SOCIAL_GATE)).toHaveLength(2);
    expect(now.body).toContain(`where s.is_active and s.next_run_at <= p_now and c.archived_at is null${SOCIAL_GATE} )`);
    // Everything else is the definition before the strategy-only migration.
    expect(now.body.replace(SOCIAL_GATE, "")).toBe(earlier("20261019190000_calendar_self_serve.sql", "enqueue_scheduled_report_jobs").body);
    expect(sql).toContain("grant execute on function public.enqueue_scheduled_report_jobs(timestamptz, boolean) to service_role;");
  });

  it("counts a due competitive schedule with no job as a gap, and a due social schedule only once the client is in Sprout", () => {
    const was = earlier(BEFORE, "scheduled_report_gaps");
    const now = definition(sql, "scheduled_report_gaps");
    expect(now.args).toBe(was.args);
    expect(now.head).toBe(was.head);
    expect(now.body).toBe(was.body.replace(GATE, SOCIAL_GATE));
    expect(now.body.replace(SOCIAL_GATE, "")).toBe(earlier("20261006150000_scheduled_report_queue.sql", "scheduled_report_gaps").body);
    expect(sql).toContain("revoke all on function public.scheduled_report_gaps(timestamptz) from public, anon, authenticated;");
    expect(sql).toContain("grant execute on function public.scheduled_report_gaps(timestamptz) to service_role;");
  });

  it("takes the condition out of the weekly trends enqueue", () => {
    const now = definition(sql, "enqueue_trend_refresh_jobs");
    expect(now.body).not.toContain("client_strategy_only");
    expect(now.body).toBe(earlier("20261113101501_trend_past_weeks_close.sql", "enqueue_trend_refresh_jobs").body);
    expect(now.args).toBe(earlier(BEFORE, "enqueue_trend_refresh_jobs").args);
    expect(sql).toContain("grant execute on function public.enqueue_trend_refresh_jobs(timestamptz, boolean) to service_role;");
  });

  it("gives lifecycle_first_output one branch: a strategy-only client's first report is not started", () => {
    const was = earlier("20261019220000_lifecycle_steps.sql", "lifecycle_first_output");
    const now = definition(sql, "lifecycle_first_output");
    const added = " elsif public.client_strategy_only(p_client) then v_report := 'strategy_only';";
    expect(now.args).toBe(was.args);
    expect(now.head).toBe(was.head);
    expect(now.body.replace(added, "")).toBe(was.body);
    // After a report that exists or is under way, before any schedule is read or moved.
    expect(now.body).toContain(`v_report := 'under_way';${added} else select id, next_run_at into v_sched from report_schedules`);
    expect(sql).toContain("revoke all on function public.lifecycle_first_output(uuid, timestamptz) from public, anon, authenticated;");
    expect(sql).toContain("grant execute on function public.lifecycle_first_output(uuid, timestamptz) to service_role;");
  });

  it("refuses nothing for a strategy-only client any more", () => {
    expect(sql).not.toMatch(/raise exception '[^']*strategy only/i);
  });

  it("is the latest definition of each function it restates", () => {
    const files = (name: string) => readdirSync(migrations).filter((f) => f.endsWith(".sql") && new RegExp(`create (or replace )?function +(public\\.)?${name} *\\(`, "i").test(readFileSync(join(migrations, f), "utf8"))).sort();
    expect(files("calendar_request_revision").at(-1)).toBe(FILE);
    // 20261203130000 leaves companies that buy only thought leadership out of four of them, restated from this file
    // (supabase/tests/migrations/tlOnlyClients.test.ts holds it to that).
    // 20261213120100 restates them once more to leave Satellite sites out
    // (supabase/tests/migrations/satelliteExclusions.test.ts).
    const TL_ONLY = "20261203130000_tl_only_clients.sql";
    for (const name of ["calendar_request_week", "enqueue_scheduled_report_jobs", "scheduled_report_gaps", "enqueue_trend_refresh_jobs"]) {
      expect(files(name).slice(-3)).toEqual([FILE, TL_ONLY, "20261213120100_satellite_exclusions.sql"]);
    }
    // 20261215120000 restates lifecycle_first_output once more, for a first report whose month had nothing in it
    // (supabase/tests/migrations/firstReportQuietMonth.test.ts).
    expect(files("lifecycle_first_output")).toEqual(["20261019220000_lifecycle_steps.sql", FILE, "20261215120000_first_report_quiet_month.sql"]);
  });
});

// ── Applied and run ─────────────────────────────────────────────────────────

const id = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
/** In Sprout; strategy-only (no account); strategy-only (a switched-off account). */
const IN = id(1), ONLY = id(2), OFF = id(3);
const NOW = "2026-11-23T07:15:00Z"; // a Monday morning, when the daily run plans the following week
const THIS_WEEK = "2026-11-23", NEXT_WEEK = "2026-11-30";
const RETRY_WEEK = "2026-11-23", FILL_WEEK = "2026-12-07", REVISE_WEEK = "2026-12-14";

// The tables as far as the functions read and write them; auth.role and can_access_client stand in for the project's own.
const SETUP = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth;
create function auth.role() returns text language sql stable as $$ select nullif(current_setting('test.role', true), '') $$;
create function public.can_access_client(_client_id uuid) returns boolean language sql stable as $$ select true $$;
create table public.clients (id uuid primary key, name text not null, archived_at timestamptz, exclude_from_reporting boolean, demo_job_id uuid, social_voice jsonb, timezone text);
create table public.sprout_profiles (id uuid primary key default gen_random_uuid(), client_id uuid not null, sprout_profile_id bigint not null, is_active boolean default true, parked_at timestamptz);
create table public.report_schedules (id uuid primary key default gen_random_uuid(), client_id uuid not null, report_kind text not null, is_active boolean not null default true, next_run_at timestamptz, created_at timestamptz not null default now());
create table public.reports (id uuid primary key default gen_random_uuid(), client_id uuid not null, status text not null, created_at timestamptz not null default now());
create table public.competitor_sets (id uuid primary key default gen_random_uuid(), client_id uuid not null, status text, rivaliq_landscape_id text, confirmed_at timestamptz, created_at timestamptz not null default now());
create table public.rivaliq_snapshots (client_id uuid, endpoint text, fetched_at timestamptz);
create table public.scheduled_jobs (id uuid primary key default gen_random_uuid(), kind text not null, client_id uuid, schedule_id uuid, occurrence timestamptz, dedupe_key text unique,
  priority smallint, stagger_seconds integer default 0, status text not null default 'queued', available_at timestamptz, lease_until timestamptz, payload jsonb,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table public.calendar_plans (id uuid primary key default gen_random_uuid(), client_id uuid not null, week_start date not null, trigger text, requested_by uuid, status text not null default 'queued',
  error text, pending_revision jsonb, revisions jsonb, ready_at timestamptz, canceled_at timestamptz, canceled_by uuid, claimed_at timestamptz, updated_at timestamptz default now(), unique (client_id, week_start));
create table public.calendar_posts (id uuid primary key default gen_random_uuid(), plan_id uuid, client_id uuid, post_date date, copy text);
create table public.trend_profiles (client_id uuid primary key);
create table public.trend_weeks (id uuid primary key default gen_random_uuid(), client_id uuid not null, week_start date not null, status text not null, finished_at timestamptz, created_at timestamptz not null default now());
create table public.report_pipeline_runs (id uuid primary key default gen_random_uuid(), real_id uuid, status text not null);
create function public.feed_refresh_weekday(c uuid) returns int language sql as $$ select 1 $$;
`;

let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(SETUP);
  await db.exec(before);
  await db.exec(raw);
  await db.exec(raw);
}, 60_000);
afterAll(async () => { await db.close(); });

const account = (client: string, n: number, active = true) =>
  db.query("insert into public.sprout_profiles (client_id, sprout_profile_id, is_active) values ($1, $2, $3)", [client, n, active]);
const one = async <T>(query: string, params: unknown[] = []) => (await db.query<T>(query, params)).rows[0];

beforeEach(async () => {
  await db.exec("truncate public.clients, public.sprout_profiles, public.report_schedules, public.reports, public.competitor_sets, public.rivaliq_snapshots, public.scheduled_jobs, public.calendar_plans, public.calendar_posts, public.trend_profiles, public.trend_weeks, public.report_pipeline_runs");
  await db.exec("set test.role = 'service_role';");
  await db.query("insert into public.clients (id, name, social_voice, timezone) values ($1, 'Harbor Lane', '{\"built_at\":\"2026-11-20T08:00:00Z\"}', 'UTC'), ($2, 'Pine Street Labs', '{\"built_at\":\"2026-11-20T08:00:00Z\"}', 'UTC'), ($3, 'Quiet Mill', null, 'UTC')", [IN, ONLY, OFF]);
  await account(IN, 101);
  await account(OFF, 301, false);
});

const calendarJobs = async (client: string) => (await db.query<{ j: string }>(
  "select kind || ' ' || to_char(occurrence, 'YYYY-MM-DD') as j from public.scheduled_jobs where client_id = $1 and kind in ('week_plan', 'week_revise') order by 1", [client])).rows.map((r) => r.j);
const kinds = async (client: string) => (await db.query<{ kind: string }>("select distinct kind from public.scheduled_jobs where client_id = $1 order by 1", [client])).rows.map((r) => r.kind);
const plans = async (client: string) => (await db.query<{ p: string }>(
  "select to_char(week_start, 'YYYY-MM-DD') || ' ' || status || case when pending_revision is null then '' else ' revising' end as p from public.calendar_plans where client_id = $1 order by 1", [client])).rows.map((r) => r.p);
const enqueue = async () => (await one<{ r: Record<string, Array<{ client_id: string; kind?: string; detail?: string }>> }>("select public.enqueue_scheduled_report_jobs($1::timestamptz) as r", [NOW])).r;
const strategyOnly = async (client: string) => (await one<{ v: boolean }>("select public.client_strategy_only($1) as v", [client])).v;

/** What each client has before the daily run: due schedules, a plan with no job, a ready week with an empty post, a revision with no job, a tracked competitor set. */
async function standing() {
  for (const c of [IN, ONLY]) {
    await db.query("insert into public.report_schedules (client_id, report_kind, next_run_at) values ($1, 'social', '2026-11-07T07:15:00Z'), ($1, 'competitive', '2026-11-07T07:15:00Z')", [c]);
    await db.query("insert into public.competitor_sets (client_id, status, rivaliq_landscape_id, confirmed_at) values ($1, 'complete', '4411', '2026-11-01T00:00:00Z')", [c]);
    await db.query("insert into public.calendar_plans (client_id, week_start, trigger, status) values ($1, $2, 'monday', 'queued')", [c, RETRY_WEEK]);
    const fill = await one<{ id: string }>("insert into public.calendar_plans (client_id, week_start, trigger, status) values ($1, $2, 'button', 'ready') returning id", [c, FILL_WEEK]);
    await db.query("insert into public.calendar_posts (plan_id, client_id, post_date, copy) values ($1, $2, '2026-12-08', ''), ($1, $2, '2026-12-09', 'A planned post')", [fill.id, c]);
    await db.query("insert into public.calendar_plans (client_id, week_start, trigger, status, pending_revision) values ($1, $2, 'button', 'ready', '{\"note\":\"Shorter\",\"scope\":\"untouched\"}')", [c, REVISE_WEEK]);
  }
}

describe("a strategy-only client's plan and revision, asked for directly", () => {
  it("is still strategy-only by the one definition", async () => {
    expect(await strategyOnly(ONLY)).toBe(true);
    expect(await strategyOnly(OFF)).toBe(true);
    expect(await strategyOnly(IN)).toBe(false);
  });

  it("plans a week for whoever asks: a person, the lifecycle or the Monday run", async () => {
    for (const [trigger, week] of [["button", NEXT_WEEK], ["lifecycle", FILL_WEEK], ["monday", REVISE_WEEK]]) {
      await db.query("select public.calendar_request_week($1, $2::date, $3, null)", [ONLY, week, trigger]);
    }
    expect(await plans(ONLY)).toEqual([`${NEXT_WEEK} queued`, `${FILL_WEEK} queued`, `${REVISE_WEEK} queued`]);
    expect(await calendarJobs(ONLY)).toEqual([`week_plan ${NEXT_WEEK}`, `week_plan ${FILL_WEEK}`, `week_plan ${REVISE_WEEK}`]);
  });

  it("revises a ready week in every scope, and asks for its voice profile first when it has none", async () => {
    for (const scope of ["untouched", "empty", "replan"]) {
      const week = { untouched: NEXT_WEEK, empty: FILL_WEEK, replan: REVISE_WEEK }[scope]!;
      const plan = await one<{ id: string }>("insert into public.calendar_plans (client_id, week_start, trigger, status) values ($1, $2, 'button', 'ready') returning id", [OFF, week]);
      await db.query("select public.calendar_request_revision($1, 'Shorter posts.', null, $2)", [plan.id, scope]);
    }
    expect(await plans(OFF)).toEqual([`${NEXT_WEEK} ready revising`, `${FILL_WEEK} ready revising`, `${REVISE_WEEK} ready revising`]);
    expect(await kinds(OFF)).toEqual(["voice_profile", "week_revise"]);
  });
});

describe("the daily run", () => {
  it("plans, retries, fills and revises a strategy-only client's calendar as for a client in Sprout", async () => {
    await standing();
    const result = await enqueue();
    const all = [`week_plan ${RETRY_WEEK}`, `week_plan ${NEXT_WEEK}`, `week_revise ${FILL_WEEK}`, `week_revise ${REVISE_WEEK}`];
    expect(await calendarJobs(IN)).toEqual(all);
    expect(await calendarJobs(ONLY)).toEqual(all);
    for (const list of ["week_plans", "plan_retries", "revision_retries", "copy_fills"]) expect(result[list].map((x) => x.client_id)).toContain(ONLY);
    // The other strategy-only client has no plans yet: its following week is planned on Monday.
    expect(await calendarJobs(OFF)).toEqual([`week_plan ${NEXT_WEEK}`]);
  });

  it("queues a strategy-only client's competitive dispatch and not its social one; both for a client in Sprout", async () => {
    await standing();
    const result = await enqueue();
    const dispatched = (r: typeof result, c: string) => r.enqueued.filter((x) => x.client_id === c && x.kind === "dispatch").map((x) => x.detail).sort();
    expect(dispatched(result, IN)).toEqual(["competitive", "social"]);
    expect(dispatched(result, ONLY)).toEqual(["competitive"]);
    expect(result.enqueued.filter((x) => x.client_id === ONLY).map((x) => x.kind).sort()).toEqual(["dispatch", "feed_refresh", "lifecycle"]);
    // Its social schedule is untouched and stays due, so it is queued on the first run after it gets an account.
    await account(ONLY, 202);
    const next = await enqueue();
    expect(dispatched(next, ONLY)).toEqual(["social"]);
  });

  it("counts a strategy-only client's due competitive schedule as a gap, and its due social schedule not", async () => {
    await standing();
    const gaps = async () => (await db.query<{ client_id: string; report_kind: string }>("select client_id, report_kind from public.scheduled_report_gaps($1::timestamptz) order by 1, 2", [NOW])).rows.map((r) => `${r.client_id === IN ? "in" : "only"} ${r.report_kind}`);
    expect(await gaps()).toEqual(["in competitive", "in social", "only competitive"]);
    await enqueue();
    expect(await gaps()).toEqual([]);
    await account(ONLY, 203);
    expect(await gaps()).toEqual(["only social"]);
  });
});

describe("the weekly trends collection", () => {
  it("is queued for a strategy-only client as for a client in Sprout", async () => {
    for (const c of [IN, ONLY, OFF]) await db.query("insert into public.trend_profiles (client_id) values ($1)", [c]);
    const due = (await db.query<{ due_client: string }>("select due_client from public.enqueue_trend_refresh_jobs($1::timestamptz) order by 1", [NOW])).rows.map((r) => r.due_client);
    expect(due).toEqual([IN, ONLY, OFF]);
    for (const c of [IN, ONLY, OFF]) expect(await kinds(c)).toEqual(["trend_refresh"]);
  });
});

describe("the first output of a new client", () => {
  const firstOutput = async (client: string) => (await one<{ r: { week: string; weeks_requested: string[]; first_report: string } }>("select public.lifecycle_first_output($1, $2::timestamptz) as r", [client, NOW])).r;
  const dispatches = async (client: string) => (await db.query("select 1 from public.scheduled_jobs where client_id = $1 and kind = 'dispatch'", [client])).rows.length;

  it("plans a strategy-only client's first two weeks and starts no report, even with a social schedule", async () => {
    await db.query("insert into public.report_schedules (client_id, report_kind, next_run_at) values ($1, 'social', '2026-12-07T07:15:00Z')", [ONLY]);
    const out = await firstOutput(ONLY);
    expect(out).toEqual({ week: THIS_WEEK, weeks_requested: [THIS_WEEK, NEXT_WEEK], first_report: "strategy_only" });
    expect(await plans(ONLY)).toEqual([`${THIS_WEEK} queued`, `${NEXT_WEEK} queued`]);
    expect(await dispatches(ONLY)).toBe(0);
    // The schedule's next run is left where it was.
    expect((await one<{ at: string }>("select to_char(next_run_at at time zone 'UTC', 'YYYY-MM-DD') as at from public.report_schedules where client_id = $1", [ONLY])).at).toBe("2026-12-07");
  });

  it("plans a strategy-only client with no schedule the same way", async () => {
    expect(await firstOutput(OFF)).toEqual({ week: THIS_WEEK, weeks_requested: [THIS_WEEK, NEXT_WEEK], first_report: "strategy_only" });
    expect(await plans(OFF)).toEqual([`${THIS_WEEK} queued`, `${NEXT_WEEK} queued`]);
  });

  it("starts the first report for a client in Sprout as before", async () => {
    await db.query("insert into public.report_schedules (client_id, report_kind, next_run_at) values ($1, 'social', '2026-12-07T07:15:00Z')", [IN]);
    expect((await firstOutput(IN)).first_report).toBe("started");
    expect(await plans(IN)).toEqual([`${THIS_WEEK} queued`, `${NEXT_WEEK} queued`]);
    expect(await dispatches(IN)).toBe(1);
    // With no schedule at all, as before: nothing to start.
    await db.exec("delete from public.report_schedules; delete from public.scheduled_jobs; delete from public.calendar_plans;");
    expect((await firstOutput(IN)).first_report).toBe("no_active_schedule");
  });

  it("names a report that exists or is under way first, whatever the client", async () => {
    await db.query("insert into public.reports (client_id, status) values ($1, 'completed')", [ONLY]);
    expect((await firstOutput(ONLY)).first_report).toBe("exists");
  });
});
