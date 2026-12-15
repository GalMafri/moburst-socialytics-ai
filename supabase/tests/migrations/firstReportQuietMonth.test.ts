// @vitest-environment node
// 20261215120000_first_report_quiet_month.sql. A scheduled social report for a
// month with no post and no stored trend is not made: the dispatch closes the
// occurrence and writes "No report for <start> to <end>: ..." on the schedule
// (pipelines/social/noActivity.ts, run-scheduled-jobs/dispatch.ts). A new
// client's first report is started by lifecycle_first_output, which the
// lifecycle runs again every week until a report exists; without this branch
// it would start the same empty month again each Monday (review of PR #198).
//
// Read as text: the function restated from its latest earlier definition with
// one branch added. Then applied to PGlite (twice, as a rerun would) and run.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const migrations = join(functionsDir, "..", "migrations");
const FILE = "20261215120000_first_report_quiet_month.sql";
const BEFORE = "20261201100000_strategy_only_calendar_open.sql";
const raw = readFileSync(join(migrations, FILE), "utf8");
const flat = (text: string) => text.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();
const sql = flat(raw);
const definition = (text: string, name: string) => {
  const m = new RegExp(`create or replace function public\\.${name}\\(([^)]*)\\)([\\s\\S]*?)\\$\\$([\\s\\S]*?)\\$\\$;`, "i").exec(text);
  if (!m) throw new Error(`${name} is not defined`);
  return { args: m[1].trim(), head: m[2].trim(), body: m[3].trim() };
};
const ADDED = " elsif exists (select 1 from report_schedules where client_id = p_client and report_kind = 'social' and is_active and last_result like 'No report for %') then v_report := 'quiet_month';";

describe(`${FILE}, as text`, () => {
  it("restates lifecycle_first_output alone: nothing dropped, no table or column changed", () => {
    expect(sql).not.toMatch(/\bdrop\b|\btruncate\b|\balter table\b|create table|create (unique )?index|create trigger|create policy|create (or replace )?view|\bupdate public\./i);
    expect(sql.match(/create or replace function public\.([a-z_]+)\(/gi)).toEqual(["create or replace function public.lifecycle_first_output("]);
  });

  it("adds one branch, after the strategy-only one and before any schedule is read or moved, and changes nothing else", () => {
    const was = definition(flat(readFileSync(join(migrations, BEFORE), "utf8")), "lifecycle_first_output");
    const now = definition(sql, "lifecycle_first_output");
    expect(now.args).toBe(was.args);
    expect(now.head).toBe(was.head);
    expect(now.body.replace(ADDED, "")).toBe(was.body);
    expect(now.body).toContain(`v_report := 'strategy_only';${ADDED} else select id, next_run_at into v_sched from report_schedules`);
    expect(sql).toContain("revoke all on function public.lifecycle_first_output(uuid, timestamptz) from public, anon, authenticated;");
    expect(sql).toContain("grant execute on function public.lifecycle_first_output(uuid, timestamptz) to service_role;");
  });

  it("is the latest definition of lifecycle_first_output", () => {
    const files = readdirSync(migrations).filter((f) => f.endsWith(".sql") && /create (or replace )?function +(public\.)?lifecycle_first_output *\(/i.test(readFileSync(join(migrations, f), "utf8"))).sort();
    expect(files.at(-1)).toBe(FILE);
  });
});

// ── Applied and run ─────────────────────────────────────────────────────────

const CLIENT = "00000000-0000-4000-8000-000000000001";
const NOW = "2026-12-21T07:15:00Z"; // a Monday, when the lifecycle runs the step again

const SETUP = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create table public.clients (id uuid primary key, name text not null, archived_at timestamptz, exclude_from_reporting boolean, demo_job_id uuid, timezone text);
create table public.report_schedules (id uuid primary key default gen_random_uuid(), client_id uuid not null, report_kind text not null, is_active boolean not null default true,
  next_run_at timestamptz, last_result text, created_at timestamptz not null default now());
create table public.reports (id uuid primary key default gen_random_uuid(), client_id uuid not null, status text not null, created_at timestamptz not null default now());
create table public.scheduled_jobs (id uuid primary key default gen_random_uuid(), kind text not null, client_id uuid, schedule_id uuid, occurrence timestamptz, dedupe_key text unique,
  priority smallint, status text not null default 'queued', available_at timestamptz);
create table public.calendar_plans (id uuid primary key default gen_random_uuid(), client_id uuid not null, week_start date not null);
create function public.client_strategy_only(p uuid) returns boolean language sql stable as $$ select false $$;
`;

let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(SETUP);
  await db.exec(raw);
  await db.exec(raw);
}, 60_000);
afterAll(async () => { await db.close(); });

beforeEach(async () => {
  await db.exec("truncate public.clients, public.report_schedules, public.reports, public.scheduled_jobs, public.calendar_plans");
  await db.query("insert into public.clients (id, name, timezone) values ($1, 'Harbor Lane', 'UTC')", [CLIENT]);
  // This week and next are planned, so the step asks for no plan.
  await db.query("insert into public.calendar_plans (client_id, week_start) values ($1, '2026-12-21'), ($1, '2026-12-28')", [CLIENT]);
});

const firstReport = async () => (await db.query<{ r: { first_report: string } }>("select public.lifecycle_first_output($1, $2::timestamptz) as r", [CLIENT, NOW])).rows[0].r.first_report;
const dispatches = async () => (await db.query("select 1 from public.scheduled_jobs where client_id = $1 and kind = 'dispatch'", [CLIENT])).rows.length;
const nextRun = async () => (await db.query<{ at: string }>("select to_char(next_run_at at time zone 'UTC', 'YYYY-MM-DD') as at from public.report_schedules where client_id = $1", [CLIENT])).rows[0].at;

describe("a new client's first report after a month with nothing in it", () => {
  it("is not started again: the schedule's own next run makes it", async () => {
    await db.query("insert into public.report_schedules (client_id, report_kind, next_run_at, last_result) values ($1, 'social', '2027-01-07T07:15:00Z', 'No report for 2026-11-01 to 2026-11-30: no posts and no industry trends in the period.')", [CLIENT]);
    expect(await firstReport()).toBe("quiet_month");
    expect(await dispatches()).toBe(0);
    expect(await nextRun()).toBe("2027-01-07");
  });

  it("is started as before when the schedule says nothing of the kind", async () => {
    for (const last of [null, "The report ran."]) {
      await db.exec("delete from public.report_schedules; delete from public.scheduled_jobs;");
      await db.query("insert into public.report_schedules (client_id, report_kind, next_run_at, last_result) values ($1, 'social', '2027-01-07T07:15:00Z', $2)", [CLIENT, last]);
      expect(await firstReport(), String(last)).toBe("started");
      expect(await dispatches()).toBe(1);
    }
  });
});
