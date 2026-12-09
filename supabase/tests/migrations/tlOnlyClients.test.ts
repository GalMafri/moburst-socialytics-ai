// @vitest-environment node
// 20261203130000_tl_only_clients.sql. A company that buys only thought
// leadership (Lital, 3 Dec 2026: "i don't want to have to setup a client if
// they only have TL as a service") is a client with tl_only set. Everything
// social leaves it alone: the daily run, the repair, trends, the public feed,
// the default report schedules, onboarding and the calendar.
//
// Read as text: each function restated from its latest definition with only
// the TL-only condition added. Then applied to PGlite after the two
// migrations it builds on (twice, as a rerun would) and run.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const migrations = join(functionsDir, "..", "migrations");
const FILE = "20261203130000_tl_only_clients.sql";
const raw = readFileSync(join(migrations, FILE), "utf8");
const read = (file: string) => readFileSync(join(migrations, file), "utf8");
const flat = (text: string) => text.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();
const sql = flat(raw);
const definition = (text: string, name: string) => {
  const m = new RegExp(`create or replace function public\\.${name}\\(([^)]*)\\)([\\s\\S]*?)\\$\\$([\\s\\S]*?)\\$\\$;`, "i").exec(text);
  if (!m) throw new Error(`${name} is not defined`);
  return { args: m[1].trim(), head: m[2].trim(), body: m[3].trim() };
};
const earlier = (file: string, name: string) => definition(flat(read(file)), name);
/** One function's create statement as written, to apply it alone. */
const definitionSql = (text: string, name: string) => {
  const m = new RegExp(`create or replace function public\\.${name}\\([\\s\\S]*?\\$\\$[\\s\\S]*?\\$\\$;`, "i").exec(text);
  if (!m) throw new Error(`${name} is not defined`);
  return m[0];
};
const ACTIVE = "c.archived_at is null";
const GATED = "c.archived_at is null and not c.tl_only";

const RESTATED: Array<[string, string, number]> = [
  ["enqueue_scheduled_report_jobs", "20261201100000_strategy_only_calendar_open.sql", 7],
  ["scheduled_report_gaps", "20261201100000_strategy_only_calendar_open.sql", 1],
  ["enqueue_trend_refresh_jobs", "20261201100000_strategy_only_calendar_open.sql", 1],
  ["enqueue_public_feed_jobs", "20261129100000_public_feed_and_weekly_reads.sql", 1],
];

describe(`${FILE}, as text`, () => {
  it("adds one column and restates eight functions: nothing dropped, no other table changed", () => {
    expect(sql).not.toMatch(/\bdrop\b|\btruncate\b|create table|create (unique )?index|create trigger|create policy|create (or replace )?view|\bupdate public\.clients\b/i);
    expect(sql.match(/\balter table[^;]*;/gi)).toEqual(["alter table public.clients add column if not exists tl_only boolean not null default false;"]);
    expect(sql.match(/create or replace function public\.([a-z_]+)\(/gi)?.map((m) => m.replace(/^.*public\./i, "").replace("(", ""))).toEqual([
      "enqueue_scheduled_report_jobs", "scheduled_report_gaps", "enqueue_trend_refresh_jobs", "enqueue_public_feed_jobs",
      "create_default_report_schedules", "lifecycle_on_client_change", "calendar_request_week", "clients_archive_schedules",
    ]);
  });

  for (const [name, file, times] of RESTATED) {
    it(`skips a TL-only client in ${name} wherever it skips an archived one, and changes nothing else`, () => {
      const was = earlier(file, name);
      const now = definition(sql, name);
      expect(now.args).toBe(was.args);
      expect(now.head).toBe(was.head);
      expect(was.body.split(ACTIVE)).toHaveLength(times + 1);
      expect(now.body.split(GATED)).toHaveLength(times + 1);
      expect(now.body).toBe(was.body.split(ACTIVE).join(GATED));
      expect(sql).toContain(`grant execute on function public.${name}(`);
    });
  }

  it("gives a TL-only client no default report schedules and changes nothing else", () => {
    const was = earlier("20260902000002_feedback_round_one.sql", "create_default_report_schedules");
    const now = definition(sql, "create_default_report_schedules");
    expect(now.head).toBe(was.head);
    expect(now.body).toBe(was.body.replace(/^BEGIN /, "BEGIN IF NEW.tl_only THEN RETURN NEW; END IF; "));
  });

  it("never onboards a TL-only client and changes nothing else", () => {
    const was = earlier("20261108120000_content_strategy.sql", "lifecycle_on_client_change");
    const now = definition(sql, "lifecycle_on_client_change");
    expect(now.head).toBe(was.head);
    expect(now.body).toBe(was.body.replace(/^begin /, "begin if new.tl_only then return new; end if; "));
  });

  it("refuses a calendar week for a TL-only client and changes nothing else", () => {
    const was = earlier("20261201100000_strategy_only_calendar_open.sql", "calendar_request_week");
    const now = definition(sql, "calendar_request_week");
    const archived = "raise exception 'This client is archived, so its calendar is not planned.'; end if;";
    const refusal = " if exists (select 1 from clients where id = p_client and tl_only) then raise exception 'This company has thought leadership only, so it has no calendar.'; end if;";
    expect(now.args).toBe(was.args);
    expect(now.head).toBe(was.head);
    expect(now.body).toBe(was.body.replace(archived, archived + refusal));
    expect(sql).toContain("revoke all on function public.calendar_request_week(uuid, date, text, uuid) from public, anon, authenticated;");
    expect(sql).toContain("grant execute on function public.calendar_request_week(uuid, date, text, uuid) to service_role;");
  });

  it("keeps the report schedules off when an archived client comes back as TL-only, and changes nothing else", () => {
    const was = earlier("20261019200000_pipeline_recovery.sql", "clients_archive_schedules");
    const now = definition(sql, "clients_archive_schedules");
    const back = "elsif new.archived_at is null and old.archived_at is not null then";
    expect(now.args).toBe(was.args);
    expect(now.head).toBe(was.head);
    expect(was.body).toContain(back);
    expect(now.body).toBe(was.body.replace(back, "elsif new.archived_at is null and old.archived_at is not null and not new.tl_only then"));
  });

  it("is the latest definition of each function it restates", () => {
    const files = (name: string) => readdirSync(migrations).filter((f) => f.endsWith(".sql") && new RegExp(`create (or replace )?function +(public\\.)?${name} *\\(`, "i").test(read(f))).sort();
    // 20261210090100 restates each of them again to leave Satellite sites out
    // (supabase/tests/migrations/satelliteExclusions.test.ts holds it to that).
    const SATELLITE = "20261210090100_satellite_exclusions.sql";
    for (const name of [...RESTATED.map(([n]) => n), "create_default_report_schedules", "lifecycle_on_client_change", "calendar_request_week", "clients_archive_schedules"]) {
      expect(files(name).slice(-2)).toEqual([FILE, SATELLITE]);
    }
  });
});

// ── Applied and run ─────────────────────────────────────────────────────────

const id = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const SOCIAL = id(1), TL = id(2);
const NOW = "2026-11-23T07:15:00Z"; // a Monday morning
const NEXT_WEEK = "2026-11-30";

const SETUP = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema auth;
create function auth.role() returns text language sql stable as $$ select nullif(current_setting('test.role', true), '') $$;
create function public.can_access_client(_client_id uuid) returns boolean language sql stable as $$ select true $$;
create table public.clients (id uuid primary key, name text not null, archived_at timestamptz, exclude_from_reporting boolean, demo_job_id uuid, social_voice jsonb, timezone text,
  created_by uuid, website_url text, brief_text text, brief_file_id uuid, strategy_doc_file_path text, competitor_seed_notes text, logo_url text, brand_identity jsonb,
  field_sources jsonb, posting_rhythm jsonb);
create table public.sprout_profiles (id uuid primary key default gen_random_uuid(), client_id uuid not null, sprout_profile_id bigint not null, is_active boolean default true, parked_at timestamptz);
create table public.social_profiles (id uuid primary key default gen_random_uuid(), client_id uuid not null, active boolean, confirmed boolean, last_read_status text);
create table public.report_schedules (id uuid primary key default gen_random_uuid(), client_id uuid not null, report_kind text not null, is_active boolean not null default true, next_run_at timestamptz,
  frequency text, run_day_of_month int, range_mode text, analysis_date_range_days int, trends_date_range_days int, created_by uuid, created_at timestamptz not null default now(),
  paused_by_archive boolean not null default false, pending_competitive_report_id uuid, dispatch_claimed_at timestamptz);
create function public.report_schedule_first_run(p_from timestamptz, p_day integer, p_frequency text) returns timestamptz language sql as $$ select p_from $$;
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
create table public.lifecycle_calls (client_id uuid);
create function public.lifecycle_enqueue(p_client uuid, p_priority smallint default 30) returns void language sql as $$ insert into public.lifecycle_calls values (p_client) $$;
`;
const TRIGGERS = `
create trigger clients_default_schedules after insert on public.clients for each row execute function public.create_default_report_schedules();
create trigger clients_lifecycle after insert or update of website_url, name, archived_at, brief_text, brief_file_id, strategy_doc_file_path,
  competitor_seed_notes, logo_url, brand_identity, timezone, field_sources, posting_rhythm on public.clients
  for each row execute function public.lifecycle_on_client_change();
create trigger clients_archive_schedules after update of archived_at on public.clients
  for each row when (old.archived_at is distinct from new.archived_at) execute function public.clients_archive_schedules();
`;

let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(SETUP);
  await db.exec(read("20261118140000_strategy_only_clients.sql"));
  await db.exec(read("20261201100000_strategy_only_calendar_open.sql"));
  await db.exec(definitionSql(read("20261019200000_pipeline_recovery.sql"), "clients_archive_schedules"));
  await db.exec(raw);
  await db.exec(raw);
  await db.exec(TRIGGERS);
}, 60_000);
afterAll(async () => { await db.close(); });

const one = async <T>(query: string, params: unknown[] = []) => (await db.query<T>(query, params)).rows[0];
const count = async (query: string, params: unknown[] = []) => Number((await one<{ n: number }>(`select count(*)::int as n from (${query}) q`, params)).n);
const kinds = async (client: string) => (await db.query<{ kind: string }>("select distinct kind from public.scheduled_jobs where client_id = $1 order by 1", [client])).rows.map((r) => r.kind);

beforeEach(async () => {
  await db.exec("truncate public.clients, public.sprout_profiles, public.social_profiles, public.report_schedules, public.reports, public.competitor_sets, public.rivaliq_snapshots, public.scheduled_jobs, public.calendar_plans, public.calendar_posts, public.trend_profiles, public.trend_weeks, public.report_pipeline_runs, public.lifecycle_calls");
  await db.exec("set test.role = 'service_role';");
});

const addClients = async () => {
  await db.query("insert into public.clients (id, name, timezone) values ($1, 'Harbor Lane', 'UTC')", [SOCIAL]);
  await db.query("insert into public.clients (id, name, timezone, tl_only) values ($1, 'Wendover Housing Partners', 'UTC', true)", [TL]);
};

describe("a new client", () => {
  it("gets report schedules and onboarding when it is social, and neither when it is TL-only", async () => {
    await addClients();
    expect(await count("select 1 from public.report_schedules where client_id = $1", [SOCIAL])).toBe(2);
    expect(await count("select 1 from public.lifecycle_calls where client_id = $1", [SOCIAL])).toBe(1);
    expect(await count("select 1 from public.report_schedules where client_id = $1", [TL])).toBe(0);
    expect(await count("select 1 from public.lifecycle_calls where client_id = $1", [TL])).toBe(0);
  });

  it("is not onboarded when an archived client is restored as TL-only, or when a TL-only client's details change", async () => {
    await addClients();
    await db.query("update public.clients set archived_at = now() where id = $1", [SOCIAL]);
    await db.exec("truncate public.lifecycle_calls");
    await db.query("update public.clients set archived_at = null, tl_only = true where id = $1", [SOCIAL]);
    await db.query("update public.clients set website_url = 'https://wendovergroup.com/' where id = $1", [TL]);
    expect(await count("select 1 from public.lifecycle_calls")).toBe(0);
  });

  it("keeps its report schedules off when an archived client comes back as TL-only; a social client's come back on", async () => {
    await addClients();
    await db.query("update public.clients set archived_at = now() where id = $1", [SOCIAL]);
    expect(await count("select 1 from public.report_schedules where client_id = $1 and is_active", [SOCIAL])).toBe(0);
    await db.query("update public.clients set archived_at = null, tl_only = true where id = $1", [SOCIAL]);
    expect(await count("select 1 from public.report_schedules where client_id = $1 and is_active", [SOCIAL])).toBe(0);
    expect(await count("select 1 from public.report_schedules where client_id = $1 and paused_by_archive", [SOCIAL])).toBe(2);
    // The same restore of a social client brings them back, as before.
    await db.query("update public.clients set archived_at = now(), tl_only = false where id = $1", [SOCIAL]);
    await db.query("update public.clients set archived_at = null where id = $1", [SOCIAL]);
    expect(await count("select 1 from public.report_schedules where client_id = $1 and is_active", [SOCIAL])).toBe(2);
  });

  it("defaults to a social client", async () => {
    await db.query("insert into public.clients (id, name) values ($1, 'Quiet Mill')", [id(3)]);
    expect((await one<{ tl_only: boolean }>("select tl_only from public.clients where id = $1", [id(3)])).tl_only).toBe(false);
  });
});

describe("the daily run, the repair, trends and the public feed", () => {
  beforeEach(async () => {
    await addClients();
    for (const c of [SOCIAL, TL]) {
      await db.query("insert into public.report_schedules (client_id, report_kind, next_run_at) values ($1, 'competitive', '2026-11-07T07:15:00Z')", [c]);
      await db.query("insert into public.sprout_profiles (client_id, sprout_profile_id) values ($1, $2)", [c, c === SOCIAL ? 1 : 2]);
      await db.query("insert into public.competitor_sets (client_id, status, confirmed_at) values ($1, 'complete', '2026-11-01T00:00:00Z')", [c]);
      await db.query("insert into public.social_profiles (client_id, active, confirmed, last_read_status) values ($1, true, true, 'done')", [c]);
      await db.query("insert into public.trend_profiles (client_id) values ($1)", [c]);
    }
    await db.exec("delete from public.report_schedules where report_kind = 'social'");
  });

  it("queues nothing for a TL-only client, and the usual work for a social one", async () => {
    const result = (await one<{ r: Record<string, Array<{ client_id: string }>> }>("select public.enqueue_scheduled_report_jobs($1::timestamptz) as r", [NOW])).r;
    expect(JSON.stringify(result)).not.toContain(TL);
    expect(await kinds(TL)).toEqual([]);
    expect(await kinds(SOCIAL)).toEqual(expect.arrayContaining(["dispatch", "lifecycle", "week_plan"]));
  });

  it("counts no gap for a TL-only client", async () => {
    const gaps = (await db.query<{ client_id: string }>("select client_id from public.scheduled_report_gaps($1::timestamptz)", [NOW])).rows.map((r) => r.client_id);
    expect(gaps).toEqual([SOCIAL]);
  });

  it("collects no trends and reads no public feed for a TL-only client", async () => {
    const due = (await db.query<{ due_client: string }>("select due_client from public.enqueue_trend_refresh_jobs($1::timestamptz)", [NOW])).rows.map((r) => r.due_client);
    expect(due).toEqual([SOCIAL]);
    const feed = (await one<{ r: { due: Array<{ client_id: string }> } }>("select public.enqueue_public_feed_jobs($1::timestamptz) as r", [NOW])).r;
    expect(feed.due.map((d) => d.client_id)).toEqual([SOCIAL]);
  });
});

describe("a calendar week", () => {
  it("is refused for a TL-only client and planned for a social one", async () => {
    await addClients();
    await expect(db.query("select public.calendar_request_week($1, $2::date, 'button', null)", [TL, NEXT_WEEK])).rejects.toThrow(/thought leadership only/);
    await db.query("select public.calendar_request_week($1, $2::date, 'button', null)", [SOCIAL, NEXT_WEEK]);
    expect(await count("select 1 from public.calendar_plans where client_id = $1", [SOCIAL])).toBe(1);
    expect(await count("select 1 from public.calendar_plans where client_id = $1", [TL])).toBe(0);
  });
});
