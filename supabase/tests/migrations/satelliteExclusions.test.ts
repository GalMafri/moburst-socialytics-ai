// @vitest-environment node
// 20261210090100_satellite_exclusions.sql. A Satellite site is a client with
// clients.satellite_site_id set. Its posts are written and published in
// Satellites, so every social sweep leaves it alone the way it leaves a TL-only
// client, and its weeks are planned by their own Monday run.
//
// Read as text: each function restated from its latest earlier definition with
// only the Satellite condition added. Then applied to PGlite after the
// migrations it builds on (twice, as a rerun would) and run.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";

const migrations = join(functionsDir, "..", "migrations");
const FILE = "20261210090100_satellite_exclusions.sql";
const TL_FILE = "20261203130000_tl_only_clients.sql";
const LIVE_FILE = "20261208210000_live_checks.sql";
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

const GATED = "not c.tl_only";
const SKIPPED = "not c.tl_only and c.satellite_site_id is null";

const SWEEPS: Array<[string, string, number]> = [
  ["enqueue_scheduled_report_jobs", TL_FILE, 7],
  ["scheduled_report_gaps", TL_FILE, 1],
  ["enqueue_trend_refresh_jobs", TL_FILE, 1],
  ["enqueue_public_feed_jobs", TL_FILE, 1],
  ["run_live_checks", LIVE_FILE, 2],
];

describe(`${FILE}, as text`, () => {
  it("restates nine functions and adds two: nothing dropped, no table or column changed", () => {
    expect(sql).not.toMatch(/\bdrop\b|\btruncate\b|\balter table\b|create table|create (unique )?index|create trigger|create policy|create (or replace )?view|\bupdate public\.clients\b/i);
    expect(sql.match(/create or replace function public\.([a-z_]+)\(/gi)?.map((m) => m.replace(/^.*public\./i, "").replace("(", ""))).toEqual([
      "enqueue_scheduled_report_jobs", "scheduled_report_gaps", "enqueue_trend_refresh_jobs", "enqueue_public_feed_jobs",
      "create_default_report_schedules", "lifecycle_on_client_change", "calendar_request_week", "clients_archive_schedules",
      "run_live_checks", "satellite_spend_on", "enqueue_satellite_weeks",
    ]);
  });

  for (const [name, file, times] of SWEEPS) {
    it(`skips a Satellite client in ${name} wherever it skips a TL-only one, and changes nothing else`, () => {
      const was = earlier(file, name);
      const now = definition(sql, name);
      expect(now.args).toBe(was.args);
      expect(now.head).toBe(was.head);
      expect(was.body.split(GATED)).toHaveLength(times + 1);
      expect(now.body.split(SKIPPED)).toHaveLength(times + 1);
      expect(now.body).toBe(was.body.split(GATED).join(SKIPPED));
      expect(sql).toContain(`grant execute on function public.${name}(`);
    });
  }

  it("gives a Satellite client no default report schedules and changes nothing else", () => {
    const was = earlier(TL_FILE, "create_default_report_schedules");
    const now = definition(sql, "create_default_report_schedules");
    const tl = "IF NEW.tl_only THEN RETURN NEW; END IF;";
    expect(now.head).toBe(was.head);
    expect(was.body).toContain(tl);
    expect(now.body).toBe(was.body.replace(tl, `${tl} IF NEW.satellite_site_id IS NOT NULL THEN RETURN NEW; END IF;`));
  });

  it("never onboards a Satellite client and changes nothing else", () => {
    const was = earlier(TL_FILE, "lifecycle_on_client_change");
    const now = definition(sql, "lifecycle_on_client_change");
    const tl = "if new.tl_only then return new; end if;";
    expect(now.head).toBe(was.head);
    expect(was.body).toContain(tl);
    expect(now.body).toBe(was.body.replace(tl, `${tl} if new.satellite_site_id is not null then return new; end if;`));
  });

  it("allows a Satellite week but queues no voice profile job, and changes nothing else", () => {
    const was = earlier(TL_FILE, "calendar_request_week");
    const now = definition(sql, "calendar_request_week");
    const refusal = "if exists (select 1 from clients where id = p_client and tl_only) then";
    const voice = "if v_voice is null or (current_date >= v_first_monday and v_voice::date < v_first_monday) then";
    expect(now.args).toBe(was.args);
    expect(now.head).toBe(was.head);
    expect(was.body).toContain(refusal);
    expect(was.body).toContain(voice);
    expect(now.body).toBe(was.body
      .replace(refusal, "if exists (select 1 from clients where id = p_client and tl_only and satellite_site_id is null) then")
      .replace(voice, "if (v_voice is null or (current_date >= v_first_monday and v_voice::date < v_first_monday)) and not exists (select 1 from clients where id = p_client and satellite_site_id is not null) then"));
    expect(sql).toContain("revoke all on function public.calendar_request_week(uuid, date, text, uuid) from public, anon, authenticated;");
    expect(sql).toContain("grant execute on function public.calendar_request_week(uuid, date, text, uuid) to service_role;");
  });

  it("keeps the report schedules off when an archived Satellite client comes back, and changes nothing else", () => {
    const was = earlier(TL_FILE, "clients_archive_schedules");
    const now = definition(sql, "clients_archive_schedules");
    const back = "and not new.tl_only then";
    expect(now.head).toBe(was.head);
    expect(was.body).toContain(back);
    expect(now.body).toBe(was.body.replace(back, "and not new.tl_only and new.satellite_site_id is null then"));
  });

  it("schedules the Monday run at 07:30 UTC", () => {
    expect(sql).toContain("select cron.schedule('satellite-weeks', '30 7 * * 1', $cron$ select public.enqueue_satellite_weeks(); $cron$);");
  });

  it("is the latest definition of each function it restates", () => {
    const files = (name: string) => readdirSync(migrations).filter((f) => f.endsWith(".sql") && new RegExp(`create (or replace )?function +(public\\.)?${name} *\\(`, "i").test(read(f))).sort();
    for (const name of [...SWEEPS.map(([n]) => n), "create_default_report_schedules", "lifecycle_on_client_change", "calendar_request_week", "clients_archive_schedules", "satellite_spend_on", "enqueue_satellite_weeks"]) {
      expect(files(name).at(-1)).toBe(FILE);
    }
  });
});

// ── Applied and run ─────────────────────────────────────────────────────────

const id = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const SOCIAL = id(1), SAT = id(2), SAT_PAUSED = id(3), SAT_QUEUED = id(4), SAT_BROKEN = id(5), STAFF = id(20);
const NOW = "2026-11-23T07:15:00Z"; // a Monday morning
const SAT_WEEK = "2026-12-14";

const SETUP = `
create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
create schema cron;
create table cron.job (jobname text primary key, schedule text, command text);
create function cron.schedule(name text, sched text, cmd text) returns bigint language sql as $$
  insert into cron.job values (name, sched, cmd) on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning 1::bigint $$;
create schema auth;
create function auth.role() returns text language sql stable as $$ select nullif(current_setting('test.role', true), '') $$;
create function public.can_access_client(_client_id uuid) returns boolean language sql stable as $$ select true $$;
create table public.clients (id uuid primary key, name text not null, archived_at timestamptz, exclude_from_reporting boolean, demo_job_id uuid, social_voice jsonb, timezone text,
  created_by uuid, website_url text, brief_text text, brief_file_id uuid, strategy_doc_file_path text, competitor_seed_notes text, logo_url text, brand_identity jsonb,
  field_sources jsonb, posting_rhythm jsonb, satellite_site_id integer unique);
create table public.satellite_sites (client_id uuid primary key references public.clients(id) on delete cascade, site_id integer not null unique, paused boolean not null default false,
  setup_status text not null default 'queued', linked_by uuid not null);
create table public.app_settings (id uuid primary key default gen_random_uuid(), key text not null unique, value text not null);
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
// A week that cannot be planned for one site: the plan insert fails for it.
const BROKEN = `
create function public.fail_for_broken() returns trigger language plpgsql as $$ begin
  if new.client_id = '${SAT_BROKEN}' then raise exception 'plan refused'; end if; return new; end $$;
create trigger calendar_plans_fail before insert on public.calendar_plans for each row execute function public.fail_for_broken();
`;

let db: PGlite;
beforeAll(async () => {
  db = new PGlite();
  await db.exec(SETUP);
  await db.exec(read("20261118140000_strategy_only_clients.sql"));
  await db.exec(read("20261201100000_strategy_only_calendar_open.sql"));
  await db.exec(read(TL_FILE));
  await db.exec(raw);
  await db.exec(raw);
  await db.exec(TRIGGERS);
  await db.exec(BROKEN);
}, 60_000);
afterAll(async () => { await db.close(); });

const one = async <T>(query: string, params: unknown[] = []) => (await db.query<T>(query, params)).rows[0];
const count = async (query: string, params: unknown[] = []) => Number((await one<{ n: number }>(`select count(*)::int as n from (${query}) q`, params)).n);
const kinds = async (client: string) => (await db.query<{ kind: string }>("select distinct kind from public.scheduled_jobs where client_id = $1 order by 1", [client])).rows.map((r) => r.kind);

beforeEach(async () => {
  await db.exec("truncate public.clients, public.satellite_sites, public.app_settings, public.sprout_profiles, public.social_profiles, public.report_schedules, public.reports, public.competitor_sets, public.rivaliq_snapshots, public.scheduled_jobs, public.calendar_plans, public.calendar_posts, public.trend_profiles, public.trend_weeks, public.report_pipeline_runs, public.lifecycle_calls cascade");
  await db.exec("set test.role = 'service_role';");
});

const addClients = async () => {
  await db.query("insert into public.clients (id, name, timezone) values ($1, 'Harbor Lane', 'UTC')", [SOCIAL]);
  await db.query("insert into public.clients (id, name, timezone, satellite_site_id) values ($1, 'Quiet Mill Notes', 'UTC', 24)", [SAT]);
};

describe("a Satellite client", () => {
  it("is added with no report schedules and no onboarding, and a social client with both", async () => {
    await addClients();
    expect(await count("select 1 from public.report_schedules where client_id = $1", [SOCIAL])).toBe(2);
    expect(await count("select 1 from public.lifecycle_calls where client_id = $1", [SOCIAL])).toBe(1);
    expect(await count("select 1 from public.report_schedules where client_id = $1", [SAT])).toBe(0);
    expect(await count("select 1 from public.lifecycle_calls where client_id = $1", [SAT])).toBe(0);
  });

  it("is not onboarded when its details change, and its report schedules stay off when it is restored", async () => {
    await addClients();
    await db.query("insert into public.report_schedules (client_id, report_kind, next_run_at) values ($1, 'social', now())", [SAT]);
    await db.query("update public.clients set archived_at = now() where id = $1", [SAT]);
    await db.query("update public.clients set archived_at = null where id = $1", [SAT]);
    await db.query("update public.clients set website_url = 'https://quietmill.example/' where id = $1", [SAT]);
    expect(await count("select 1 from public.lifecycle_calls where client_id = $1", [SAT])).toBe(0);
    expect(await count("select 1 from public.report_schedules where client_id = $1 and is_active", [SAT])).toBe(0);
  });
});

describe("the monthly reports, trends, public feed and lifecycle", () => {
  beforeEach(async () => {
    await addClients();
    for (const c of [SOCIAL, SAT]) {
      await db.query("insert into public.report_schedules (client_id, report_kind, next_run_at) values ($1, 'competitive', '2026-11-07T07:15:00Z')", [c]);
      await db.query("insert into public.sprout_profiles (client_id, sprout_profile_id) values ($1, $2)", [c, c === SOCIAL ? 1 : 2]);
      await db.query("insert into public.competitor_sets (client_id, status, confirmed_at) values ($1, 'complete', '2026-11-01T00:00:00Z')", [c]);
      await db.query("insert into public.social_profiles (client_id, active, confirmed, last_read_status) values ($1, true, true, 'done')", [c]);
      await db.query("insert into public.trend_profiles (client_id) values ($1)", [c]);
    }
    await db.exec("delete from public.report_schedules where report_kind = 'social'");
  });

  it("queues no monthly report, trend, feed or lifecycle work for a Satellite client", async () => {
    const gaps = (await db.query<{ client_id: string }>("select client_id from public.scheduled_report_gaps($1::timestamptz)", [NOW])).rows.map((r) => r.client_id);
    expect(gaps).toEqual([SOCIAL]);
    const result = (await one<{ r: unknown }>("select public.enqueue_scheduled_report_jobs($1::timestamptz) as r", [NOW])).r;
    expect(JSON.stringify(result)).not.toContain(SAT);
    expect(await kinds(SAT)).toEqual([]);
    expect(await kinds(SOCIAL)).toEqual(expect.arrayContaining(["dispatch", "lifecycle", "week_plan"]));

    const due = (await db.query<{ due_client: string }>("select due_client from public.enqueue_trend_refresh_jobs($1::timestamptz)", [NOW])).rows.map((r) => r.due_client);
    expect(due).toEqual([SOCIAL]);
    const feed = (await one<{ r: { due: Array<{ client_id: string }> } }>("select public.enqueue_public_feed_jobs($1::timestamptz) as r", [NOW])).r;
    expect(feed.due.map((d) => d.client_id)).toEqual([SOCIAL]);
  });
});

describe("a calendar week", () => {
  it("plans a Satellite week without a voice profile job", async () => {
    await addClients();
    await db.query("select public.calendar_request_week($1, $2::date, 'button', null)", [SAT, SAT_WEEK]);
    expect(await count("select 1 from public.calendar_plans where client_id = $1", [SAT])).toBe(1);
    expect(await count("select 1 from public.scheduled_jobs where client_id = $1 and kind = 'week_plan'", [SAT])).toBe(1);
    expect(await count("select 1 from public.scheduled_jobs where client_id = $1 and kind = 'voice_profile'", [SAT])).toBe(0);
  });

  it("still queues a voice profile job for a social client", async () => {
    await addClients();
    await db.query("select public.calendar_request_week($1, $2::date, 'button', null)", [SOCIAL, SAT_WEEK]);
    expect(await kinds(SOCIAL)).toEqual(["voice_profile", "week_plan"]);
  });
});

describe("the Monday run", () => {
  const addSites = async () => {
    await db.query("insert into public.clients (id, name, satellite_site_id) values ($1, 'Ready', 24), ($2, 'Paused', 25), ($3, 'Queued', 26)", [SAT, SAT_PAUSED, SAT_QUEUED]);
    await db.query(`insert into public.satellite_sites (client_id, site_id, paused, setup_status, linked_by) values
      ($1, 24, false, 'ready', $4), ($2, 25, true, 'ready', $4), ($3, 26, false, 'queued', $4)`, [SAT, SAT_PAUSED, SAT_QUEUED, STAFF]);
  };
  const nextMonday = () => {
    const d = new Date();
    d.setUTCHours(0, 0, 0, 0);
    d.setUTCDate(d.getUTCDate() + (((8 - d.getUTCDay()) % 7) || 7));
    return d.toISOString().slice(0, 10);
  };
  const spend = (on: boolean) => db.query("insert into public.app_settings (key, value) values ('satellite_spend_approved', $1) on conflict (key) do update set value = excluded.value", [String(on)]);

  it("queues nothing on Monday while Satellite spending is off", async () => {
    await addSites();
    expect(await one("select public.satellite_spend_on() as on")).toEqual({ on: false });
    await spend(false);
    expect(await one("select public.satellite_spend_on() as on")).toEqual({ on: false });
    expect((await one<{ n: number }>("select public.enqueue_satellite_weeks() as n")).n).toBe(0);
    expect(await count("select 1 from public.calendar_plans")).toBe(0);
  });

  it("plans next week for ready, unpaused sites once spending is on", async () => {
    await addSites();
    await spend(true);
    expect(await one("select public.satellite_spend_on() as on")).toEqual({ on: true });
    expect((await one<{ n: number }>("select public.enqueue_satellite_weeks() as n")).n).toBe(1);
    const plans = (await db.query<{ client_id: string; week: string; trigger: string; requested_by: string }>(
      "select client_id, to_char(week_start, 'YYYY-MM-DD') as week, trigger, requested_by from public.calendar_plans")).rows;
    expect(plans).toEqual([{ client_id: SAT, week: nextMonday(), trigger: "monday", requested_by: STAFF }]);
    expect(await count("select 1 from public.scheduled_jobs where kind = 'voice_profile'")).toBe(0);
  });

  it("leaves out an archived client's site", async () => {
    await addSites();
    await spend(true);
    await db.query("update public.clients set archived_at = now() where id = $1", [SAT]);
    expect((await one<{ n: number }>("select public.enqueue_satellite_weeks() as n")).n).toBe(0);
  });

  it("plans the other sites when one cannot be planned, and does not count it", async () => {
    await addSites();
    await db.query("insert into public.clients (id, name, satellite_site_id) values ($1, 'Broken', 27)", [SAT_BROKEN]);
    await db.query("insert into public.satellite_sites (client_id, site_id, setup_status, linked_by) values ($1, 27, 'ready', $2)", [SAT_BROKEN, STAFF]);
    await spend(true);
    expect((await one<{ n: number }>("select public.enqueue_satellite_weeks() as n")).n).toBe(1);
    expect(await count("select 1 from public.calendar_plans where client_id = $1", [SAT])).toBe(1);
    expect(await count("select 1 from public.calendar_plans where client_id = $1", [SAT_BROKEN])).toBe(0);
  });

  it("is scheduled for 07:30 UTC on Mondays", async () => {
    const { rows } = await db.query<{ schedule: string; command: string }>("select schedule, command from cron.job where jobname = 'satellite-weeks'");
    expect(rows).toEqual([{ schedule: "30 7 * * 1", command: expect.stringContaining("enqueue_satellite_weeks()") }]);
  });
});
