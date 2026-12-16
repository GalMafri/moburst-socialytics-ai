// @vitest-environment node
// 20261216130000_backfill_recommendation_counts.sql, run on PGlite. Reports made since 19 Oct 2026 stored 0 as
// data_counts.total_recommendations (the calendar bug PR #199 fixed for new reports). The migration stores what the
// page counts today. It counts in SQL, so this test runs the SQL and the TypeScript rule (recommendationCount) on the
// same reports and requires the same number. The migration is cut in two at MARK: the functions above it, the write below.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { functionsDir } from "../paths.ts";
import { recommendationCount, reportTrends } from "../../functions/_shared/reports/reportTrends";
import { clientSafeAnalysis, reportCompanyNames } from "../../functions/_shared/reports/shownFields";
import { themesInPeriod } from "../../../src/lib/reportFigures";

const migration = readFileSync(join(functionsDir, "..", "migrations", "20261216130000_backfill_recommendation_counts.sql"), "utf8");
const MARK = "-- ===== the write: the parity tests stop above this line =====";

const NAME = "QA client";
const SETUP = `
create role anon; create role authenticated;
create function public.is_oauth_session() returns boolean language sql stable as 'select false';
create table public.reports (id uuid primary key, client_id uuid not null, report_data jsonb, report_type text default 'weekly',
  date_range_start date, date_range_end date, status text, created_at timestamptz default now());
create table public.report_insights (id uuid primary key default gen_random_uuid(), report_table text not null, report_id uuid not null, fields jsonb, confirmed_at timestamptz not null default now());
create table public.trend_weeks (id uuid primary key, client_id uuid not null, week_start date not null, status text not null);
create table public.trend_themes (id uuid primary key default gen_random_uuid(), week_id uuid not null, client_id uuid not null, title text, angle text, dismissed_at timestamptz);
`;

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
interface Scenario {
  name: string;
  ai: Any;
  insights?: Array<{ confirmed_at: string; fields: Any }>;
  themes?: Array<{ week_start: string; angle: string; status?: string; dismissed?: boolean; other?: boolean }>;
  period?: [string, string];
}

const social = (recommendations: Array<string | { text: string }>, extra: Any = {}) => ({
  kind: "social", summary: { text: "s", facts: [] }, insights: [], facts: [],
  recommendations: recommendations.map((r) => (typeof r === "string" ? { text: r, facts: [] } : { facts: [], ...r })), ...extra,
});
const perf = (recs: Any) => ({ sprout_performance_analysis: { pillar_alignment: { recommendations: recs } } });
const trends = (tt: Any, ig: Any) => ({ tiktok_trends_analysis: { opportunities_for_client: tt }, instagram_trends_analysis: { opportunities_for_client: ig } });

const SCENARIOS: Scenario[] = [
  { name: "a plain report: takeaways, own recommendations, own trend opportunities", ai: { competitive_takeaways: ["t1", "t2"], ...perf(["r1", "r2", "r3"]), ...trends(["a", "b"], ["c"]) } },
  { name: "a report with nothing recommended", ai: {} },
  { name: "a takeaway that is only about the team's review is not counted, one with a real sentence is", ai: { competitive_takeaways: ["No gaps were endorsed this period.", "No gaps were endorsed or suppressed by the account team; hold the mid-afternoon window.", "Post at noon."] } },
  { name: "every shape of review sentence", ai: { competitive_takeaways: ["The account team agreed.", "Both suggested plays are open.", "Gaps are listed in suppressed_gaps.", "Unendorsed competitive gaps remain.", "The gaps were not endorsed.", "This gap was suppressed by the team.", "The play was suppressed last month.", "Endorsed gaps came from the team's list, endorsed by the team.", "The team has reviewed the gaps.", "An algorithm suppressed reach, so post earlier."] } },
  { name: "review sentences in capitals, across lines and with a curly apostrophe", ai: { competitive_takeaways: ["THE ACCOUNT TEAM AGREED.", "No gaps were endorsed.\nBoth SUGGESTED PLAYS stay open.", "The team\u2019s review is long. Post at noon.", "No gaps were endorsed. Post at noon.\nHold Friday."] } },
  { name: "a review sentence more than 40 characters from its verb is not one", ai: { competitive_takeaways: ["These gaps, found across six platforms over many months of posting, were endorsed.", "Gaps were endorsed."] } },
  { name: "a vendor's name is rewritten, never dropped", ai: { competitive_takeaways: ["Sprout Social shows a lift.", "RivalIQ totals rose.", "Sprout"], ...perf(["Compare with Sprout."]) } },
  { name: "blank and whitespace items are not counted", ai: { competitive_takeaways: ["", "   ", "real"], ...perf(["", "\n", "ok"]), ...trends(["", " x "], []) } },
  { name: "a repeated own trend opportunity is counted each time", ai: { ...trends(["same", "same"], ["same"]) } },
  { name: "the analysis opportunities win over the stored angles", ai: { industry_trends_analysis: { overview: "o", opportunities_for_client: ["p", "q", "r"] } }, themes: [{ week_start: "2026-11-02", angle: "x" }, { week_start: "2026-11-09", angle: "y" }] },
  { name: "an analysis with no opportunities lists the stored angles once each", ai: { industry_trends_analysis: { overview: "o" }, ...trends(["own"], []) }, themes: [{ week_start: "2026-11-02", angle: "x" }, { week_start: "2026-11-09", angle: "x" }, { week_start: "2026-11-16", angle: " y " }, { week_start: "2026-11-23", angle: "   " }] },
  { name: "an analysis with no opportunities and no stored theme lists none, and the own trends do not show", ai: { industry_trends_analysis: { overview: "o" }, ...trends(["own1", "own2"], ["own3"]) } },
  { name: "an analysis whose only text is about the team's review is no analysis", ai: { industry_trends_analysis: { overview: "No gaps were endorsed by the account team." }, ...trends(["own1", "own2"], ["own3"]) } },
  { name: "an analysis with only a theme title, a note, or key takeaways is an analysis", ai: { industry_trends_analysis: { themes: [{ title: "T", platforms: [] }] }, ...trends(["own"], []) }, themes: [{ week_start: "2026-11-02", angle: "x" }] },
  { name: "an analysis opportunity made only of review sentences leaves the list", ai: { industry_trends_analysis: { overview: "o", opportunities_for_client: ["No gaps were endorsed by the team.", "keep", 4, null] } } },
  { name: "stored themes: only weeks that start in the period, done or partial, not dismissed, this client's", ai: { ...trends(["own"], []) }, themes: [
    { week_start: "2026-10-26", angle: "before" }, { week_start: "2026-11-02", angle: "first week" }, { week_start: "2026-11-30", angle: "last day" },
    { week_start: "2026-12-07", angle: "after" }, { week_start: "2026-11-09", angle: "dismissed", dismissed: true }, { week_start: "2026-11-09", angle: "running", status: "running" },
    { week_start: "2026-11-16", angle: "partial week", status: "partial" }, { week_start: "2026-11-16", angle: "someone else's", other: true },
  ] },
  { name: "stored themes with no angle make no trend recommendation", ai: {}, themes: [{ week_start: "2026-11-02", angle: "" }] },
  { name: "the newest confirmed insights row decides the recommendations", ai: { competitive_takeaways: ["t"], ...perf(["own1", "own2", "own3", "own4"]) }, insights: [
    { confirmed_at: "2026-12-01T10:00:00Z", fields: social(["old1"]) }, { confirmed_at: "2026-12-02T10:00:00Z", fields: social(["new1", "new2"]) },
  ] },
  { name: "an insights row of another kind, or with no recommendations, leaves the own ones", ai: { ...perf(["own1", "own2"]) }, insights: [{ confirmed_at: "2026-12-02T10:00:00Z", fields: { kind: "competitive", gaps: [] } }] },
  { name: "an insights row with an empty recommendations list leaves the own ones", ai: { ...perf(["own1", "own2"]) }, insights: [{ confirmed_at: "2026-12-02T10:00:00Z", fields: social([]) }] },
  { name: "insights recommendations: review-only text leaves, whitespace-only text stays, as on the page", ai: { ...perf(["own1"]) }, insights: [
    { confirmed_at: "2026-12-02T10:00:00Z", fields: social(["Both suggested plays were endorsed.", "   ", "keep this", "The account team likes it. Post at noon."]) },
  ] },
  { name: "everything together", ai: { competitive_takeaways: ["t1", "t2", "t3"], ...perf(["own"]), industry_trends_analysis: { overview: "o", opportunities_for_client: ["p", "q"] }, ...trends(["tt"], ["ig"]) },
    insights: [{ confirmed_at: "2026-12-02T10:00:00Z", fields: social(["i1", "i2", "i3"]) }], themes: [{ week_start: "2026-11-02", angle: "x" }] },
];

// A report whose lists hold something the SQL rule does not read: left as it is.
const UNREADABLE: Scenario[] = [
  { name: "a takeaway that is not text", ai: { competitive_takeaways: [{ claim: "c", evidence: "e" }] } },
  { name: "an own recommendation that is not text", ai: { ...perf([["nested"]]) } },
  { name: "an insights recommendation with no text", ai: {}, insights: [{ confirmed_at: "2026-12-02T10:00:00Z", fields: { kind: "social", recommendations: [{ facts: [] }] } }] },
  { name: "no analysis at all", ai: null },
];

/** What the page counts (reportCounts), by the shared TypeScript rule. */
function expectedCount(s: Scenario): number {
  const [from, to] = s.period ?? ["2026-11-01", "2026-11-30"];
  const names = reportCompanyNames({ client_name: NAME });
  const stored = (s.themes ?? []).filter((t) => !t.other && ["done", "partial"].includes(t.status ?? "done") && !t.dismissed)
    .map((t) => ({ week_start: t.week_start, title: "T", angle: t.angle }));
  const newest = [...(s.insights ?? [])].sort((a, b) => b.confirmed_at.localeCompare(a.confirmed_at))[0];
  const row = newest ? { report_id: "r", facts: [], fields: newest.fields, confirmed_at: newest.confirmed_at } : null;
  return recommendationCount(s.ai, row, reportTrends(clientSafeAnalysis(s.ai, names), themesInPeriod(stored, from, to)), names);
}

let seq = 0;
const uid = () => `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}`;

async function seed(db: PGlite, s: Scenario, extra: { created?: string; status?: string; stored?: number | null; days?: number } = {}): Promise<string> {
  const id = uid();
  // Themes belong to a client, not a report: each report has a client of its own, so no report reads another's themes.
  const client = uid();
  const other = uid();
  const [from, to] = s.period ?? ["2026-11-01", "2026-11-30"];
  const data = {
    client_name: NAME, sprout_performance: { overall_totals: { posts: 4 } }, content_calendar: [],
    data_counts: { content_calendar_days: extra.days ?? 0, tiktok_trends: 3, total_recommendations: extra.stored === undefined ? 0 : extra.stored },
    ...(s.ai === null ? {} : { ai_analysis: s.ai }),
  };
  await db.query(`insert into public.reports (id, client_id, report_data, date_range_start, date_range_end, status, created_at) values ($1,$2,$3,$4,$5,$6,$7)`,
    [id, client, JSON.stringify(data), from, to, extra.status ?? "completed", extra.created ?? "2026-12-07T08:00:00Z"]);
  for (const i of s.insights ?? []) await db.query(`insert into public.report_insights (report_table, report_id, fields, confirmed_at) values ('reports', $1, $2, $3)`, [id, JSON.stringify(i.fields), i.confirmed_at]);
  for (const t of s.themes ?? []) {
    const week = uid();
    await db.query(`insert into public.trend_weeks (id, client_id, week_start, status) values ($1,$2,$3,$4)`, [week, t.other ? other : client, t.week_start, t.status ?? "done"]);
    await db.query(`insert into public.trend_themes (week_id, client_id, title, angle, dismissed_at) values ($1,$2,'T',$3,$4)`, [week, t.other ? other : client, t.angle, t.dismissed ? "2026-11-20T00:00:00Z" : null]);
  }
  return id;
}

describe("the migration is cut in two", () => {
  it("has the line the parity tests stop at", () => {
    expect(migration.split(MARK)).toHaveLength(2);
  });
});

describe("the SQL count matches the TypeScript rule", () => {
  let db: PGlite;
  beforeAll(async () => {
    db = new PGlite();
    await db.exec(SETUP);
    await db.exec(migration.split(MARK)[0]);
  }, 30_000);
  afterAll(async () => { await db.close(); });

  it.each(SCENARIOS.map((s) => [s.name, s] as const))("%s", async (_name, s) => {
    const id = await seed(db, s);
    const { rows } = await db.query<{ n: number | null }>(`select public.rc_backfill_count($1) as n`, [id]);
    expect(rows[0].n).toBe(expectedCount(s));
  });

  it("counts the review-only sentences out, by hand", () => {
    const by = (name: string) => expectedCount(SCENARIOS.find((s) => s.name === name)!);
    // Ten takeaways, nine of them only about the team's review: one is left.
    expect(by("every shape of review sentence")).toBe(1);
    // Of three takeaways, two are one sentence each about the review (the second also holds advice, in the same sentence): one is left.
    expect(by("a takeaway that is only about the team's review is not counted, one with a real sentence is")).toBe(1);
    // A review sentence is not one when its verb is more than 40 characters away; the sentence that is, goes.
    expect(by("a review sentence more than 40 characters from its verb is not one")).toBe(1);
    // Four takeaways: the capitals one and the two-line one are only review sentences and go; the curly-apostrophe one (not the team's straight 's) and the one with advice after its review sentence stay.
    expect(by("review sentences in capitals, across lines and with a curly apostrophe")).toBe(2);
    expect(by("a report with nothing recommended")).toBe(0);
  });

  it("covers counts above zero and at zero", () => {
    const counts = SCENARIOS.map(expectedCount);
    expect(counts.some((n) => n === 0)).toBe(true);
    expect(counts.filter((n) => n > 0).length).toBeGreaterThan(10);
    expect(new Set(counts).size).toBeGreaterThanOrEqual(6);
  });

  it.each(UNREADABLE.map((s) => [s.name, s] as const))("is null for %s", async (_name, s) => {
    const id = await seed(db, s);
    const { rows } = await db.query<{ n: number | null }>(`select public.rc_backfill_count($1) as n`, [id]);
    expect(rows[0].n).toBeNull();
  });
});

describe("the backfill", () => {
  let db: PGlite;
  const ids = new Map<string, string>();
  const before = new Map<string, Any>();
  const reasons: Record<string, string> = {};
  const state = async (id: string) => (await db.query<{ report_data: Any }>(`select report_data from public.reports where id = $1`, [id])).rows[0].report_data;

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(SETUP);
    for (const s of SCENARIOS) ids.set(s.name, await seed(db, s));
    for (const s of UNREADABLE) ids.set(s.name, await seed(db, s));
    // Reports the migration must leave alone.
    const plain = { name: "plain", ai: { competitive_takeaways: ["t1", "t2"], ...perf(["r1"]) } };
    ids.set("made before 19 Oct", await seed(db, plain, { created: "2026-10-16T20:59:22Z" }));
    ids.set("failed", await seed(db, plain, { status: "failed" }));
    ids.set("already counted", await seed(db, plain, { stored: 4 }));
    ids.set("has calendar days", await seed(db, plain, { days: 7, stored: 0 }));
    ids.set("no stored count", await seed(db, plain, { stored: null }));
    reasons["no stored count"] = "the key is stored as null, not as 0";
    for (const [name, id] of ids) before.set(name, await state(id));
    await db.exec(migration);
  }, 60_000);
  afterAll(async () => { await db.close(); });

  it.each(SCENARIOS.map((s) => [s.name, s] as const))("stores the page's count: %s", async (name, s) => {
    const data = await state(ids.get(name)!);
    expect(data.data_counts.total_recommendations).toBe(expectedCount(s));
  });

  it("changes nothing but that one number", async () => {
    for (const [name, id] of ids) {
      const now = await state(id);
      const was = before.get(name);
      const strip = (d: Any) => { const c = structuredClone(d); delete c.data_counts?.total_recommendations; return c; };
      expect(strip(now), name).toEqual(strip(was));
    }
  });

  it("leaves alone a report before 19 Oct, a failed one, one already counted, one with calendar days, one with no stored number", async () => {
    for (const name of ["made before 19 Oct", "failed", "already counted", "has calendar days", "no stored count"]) {
      expect(await state(ids.get(name)!), name + (reasons[name] ? ` (${reasons[name]})` : "")).toEqual(before.get(name));
    }
  });

  it("leaves a report it cannot read as it was, and says so", async () => {
    for (const s of UNREADABLE) {
      expect(await state(ids.get(s.name)!), s.name).toEqual(before.get(s.name));
      const { rows } = await db.query<{ outcome: string }>(`select outcome from public.recommendation_count_backfill where report_id = $1`, [ids.get(s.name)]);
      expect(rows.map((r) => r.outcome), s.name).toEqual(["skipped"]);
    }
  });

  it("keeps each report's old and new value", async () => {
    const { rows } = await db.query<{ report_id: string; old_value: number; new_value: number | null; outcome: string }>(`select report_id, old_value, new_value, outcome from public.recommendation_count_backfill`);
    const byId = new Map(rows.map((r) => [r.report_id, r]));
    for (const s of SCENARIOS) {
      const want = expectedCount(s);
      expect(byId.get(ids.get(s.name)!), s.name).toMatchObject({ old_value: 0, new_value: want, outcome: want === 0 ? "same" : "corrected" });
    }
    for (const name of ["made before 19 Oct", "failed", "already counted", "has calendar days", "no stored count"]) expect(byId.has(ids.get(name)!), name).toBe(false);
  });

  it("a second run changes nothing", async () => {
    const shot = async () => JSON.stringify([
      (await db.query(`select id, report_data from public.reports order by id`)).rows,
      (await db.query(`select report_id, old_value, new_value, outcome from public.recommendation_count_backfill order by report_id`)).rows,
    ]);
    const first = await shot();
    await db.exec(migration);
    expect(await shot()).toBe(first);
  });

  it("the record undoes the change", async () => {
    await db.exec(`update public.reports r set report_data = jsonb_set(r.report_data, '{data_counts,total_recommendations}', to_jsonb(b.old_value))
      from public.recommendation_count_backfill b where b.report_id = r.id and b.outcome = 'corrected'`);
    for (const [name, id] of ids) expect(await state(id), name).toEqual(before.get(name));
  });

  it("leaves no helper function behind and no access for the app's roles", async () => {
    const fns = await db.query<{ proname: string }>(`select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and proname like 'rc\\_%'`);
    expect(fns.rows).toEqual([]);
    const grants = await db.query<{ grantee: string }>(`select grantee from information_schema.role_table_grants where table_name = 'recommendation_count_backfill' and grantee in ('anon','authenticated')`);
    expect(grants.rows).toEqual([]);
  });
});
