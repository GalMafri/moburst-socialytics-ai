// A Satellite site's week (Satellite publisher, 9 Dec 2026): planned from the
// site's own articles, one post per article per platform, each post keeping
// its article, and a design pack queued once the week is ready.

import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  anthropic: vi.fn(),
  owned: vi.fn(),
  recent: vi.fn(),
  sessions: vi.fn(),
  wp: vi.fn(),
}));
vi.mock("../../../functions/_shared/anthropic.ts", () => ({ anthropicMessages: m.anthropic }));
vi.mock("../../../functions/_shared/competitive/ownedSource.ts", () => ({ collectOwnedCompetitive: m.owned }));
vi.mock("../../../functions/_shared/voice/load.ts", async (original) => ({
  ...(await original<typeof import("../../../functions/_shared/voice/load.ts")>()),
  loadClientVoice: async () => ({ brand: "Pet News Daily", preferences: [], social: null, briefTone: null }),
}));
vi.mock("../../../functions/_shared/satellite/satellitesApi.ts", async (original) => ({
  ...(await original<typeof import("../../../functions/_shared/satellite/satellitesApi.ts")>()),
  recentArticles: m.recent,
  sessionsByPath: m.sessions,
}));
vi.mock("../../../functions/_shared/satellite/wordpress.ts", () => ({ readWpPost: m.wp, featuredImageUrl: async () => null }));

import { runWeekPlan, type WeekJob } from "../../../functions/_shared/calendar/runWeek";
import { NO_ARTICLES_REASON, NO_PLATFORMS_REASON } from "../../../functions/_shared/satellite/gather";
import { SatellitesError } from "../../../functions/_shared/satellite/satellitesApi";
import { SPEND_OFF } from "../../../functions/_shared/satellite/spend";

vi.stubGlobal("Deno", { env: { get: (name: string) => (name === "ANTHROPIC_API_KEY" ? "test" : undefined) } });

const NOW = new Date("2026-12-14T07:30:00Z");
const CLIENT = { id: "sat", name: "Pet News Daily", timezone: "America/New_York", language: "English", website_url: "https://news.example.com", satellite_site_id: 42, content_pillars: [], primary_platforms: [] };
const SITE = { client_id: "sat", domain: "news.example.com", platforms: ["Instagram", "Facebook"], posts_per_week: 2 };
const plan = { id: "plan-s", client_id: "sat", week_start: "2026-12-21", status: "queued", requested_by: null, moments: null };
const job = (over: Partial<WeekJob> = {}): WeekJob => ({ id: "j", kind: "week_plan", client_id: "sat", occurrence: "2026-12-21T00:00:00Z", attempts: 1, max_attempts: 3, ...over });
const article = (id: number, day: string) => ({
  article_id: id, title: `Title ${id}`, slug: `slug-${id}`, canonical_url: `https://news.example.com/slug-${id}/`, category: "Pets",
  created_at: `${day}T10:00:00Z`, published_at: `${day}T11:00:00Z`, wp_post_id: id * 10,
});

/** Satellite spending turned on (app_settings satellite_spend_approved), as every week here has it unless a test says otherwise. */
const SPEND_ON = { key: "satellite_spend_approved", value: "true" };

/** The stand-in for the service client of runWeek.test.ts: each table answers with its rows, and every write is recorded. `fail` makes a "table:op" write, or a "table:select" read, answer an error. Spending is on unless the test gives app_settings. */
function fakeDb(given: Record<string, unknown[]>, fail: Record<string, { message: string; code?: string }> = {}) {
  const tables: Record<string, unknown[]> = { app_settings: [SPEND_ON], ...given };
  const writes: Array<{ table: string; op: string; value: unknown; options?: unknown }> = [];
  const read: string[] = [];
  const db = {
    writes,
    read,
    rpc: async () => ({ data: false, error: null }),
    from(table: string) {
      read.push(table);
      let rows = tables[table] ?? [];
      // deno-lint-ignore no-explicit-any
      const q: any = {};
      let error: { message: string; code?: string } | null = null;
      for (const name of ["neq", "in", "gte", "lte", "lt", "order", "limit", "not", "or", "range", "contains", "like"]) q[name] = () => q;
      q.select = () => { error ??= fail[`${table}:select`] ?? null; return q; };
      q.eq = (column: string, value: unknown) => { rows = rows.filter((r) => !(column in (r as Record<string, unknown>)) || (r as Record<string, unknown>)[column] === value); return q; };
      q.is = (column: string, value: unknown) => { if (value === null) rows = rows.filter((r) => (r as Record<string, unknown>)[column] == null); return q; };
      for (const op of ["update", "insert", "upsert", "delete"]) q[op] = (value: unknown, options?: unknown) => { writes.push({ table, op, value, options }); error = fail[`${table}:${op}`] ?? null; return q; };
      q.maybeSingle = async () => ({ data: error ? null : rows[0] ?? null, error });
      q.single = q.maybeSingle;
      q.then = (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve({ data: error ? null : rows, error, count: rows.length }).then(ok, bad);
      return q;
    },
  };
  return db;
}

const planUpdates = (db: ReturnType<typeof fakeDb>) => db.writes.filter((w) => w.table === "calendar_plans" && w.op === "update").map((w) => w.value as Record<string, unknown>);
const inserted = (db: ReturnType<typeof fakeDb>) => (db.writes.find((w) => w.table === "calendar_posts" && w.op === "insert")?.value ?? []) as Array<Record<string, unknown>>;
const post = (over: Record<string, unknown>) => ({
  date: "2026-12-22", platform: "Instagram", format: "image", posting_time: "10:00", pillar: "", copy: "Why do cats purr? The answer is simpler than you think.",
  hashtags: ["#cats"], cta: "Read it: https://news.example.com/slug-1/", visual_direction: "A cat on a sofa", reason_type: "article", evidence_ids: ["A1"], fit: "Cat owners ask this often.", refers_to: { what: "page", evidence_id: "A1" }, test: false, ...over,
});

afterEach(() => { vi.clearAllMocks(); });
afterAll(() => vi.unstubAllGlobals());

describe("runWeekPlan for a Satellite site", () => {
  it("closes a week with no articles and makes no model call", async () => {
    m.recent.mockResolvedValue([]);
    m.sessions.mockResolvedValue(new Map());
    const db = fakeDb({ calendar_plans: [plan], clients: [CLIENT], satellite_sites: [SITE] });
    expect(await runWeekPlan(db, job(), NOW)).toEqual({ status: "skipped", reason: NO_ARTICLES_REASON });
    expect(NO_ARTICLES_REASON).toBe("No new articles to post about this week.");
    expect(m.anthropic).not.toHaveBeenCalled();
    expect(planUpdates(db)).toContainEqual(expect.objectContaining({ status: "failed", error: NO_ARTICLES_REASON, claimed_at: null }));
    expect(db.writes.filter((w) => w.table === "calendar_posts" || w.table === "scheduled_jobs")).toEqual([]);
  });

  it("closes the week failed with the Satellites API's own message, and makes no model call", async () => {
    m.recent.mockRejectedValue(new SatellitesError("not_configured", "The Satellites API address or token is not set."));
    m.sessions.mockResolvedValue(new Map());
    const db = fakeDb({ calendar_plans: [plan], clients: [CLIENT], satellite_sites: [SITE] });
    expect(await runWeekPlan(db, job(), NOW)).toEqual({ status: "failed", reason: "The Satellites API address or token is not set." });
    expect(m.anthropic).not.toHaveBeenCalled();
    expect(planUpdates(db)).toContainEqual(expect.objectContaining({ status: "failed", error: "The Satellites API address or token is not set." }));
  });

  it("writes each post with its article and queues one pack job", async () => {
    m.recent.mockResolvedValue([article(1, "2026-12-12"), article(2, "2026-12-11")]);
    m.sessions.mockResolvedValue(new Map());
    m.wp.mockImplementation(async (_d: string, id: number) => ({ excerpt: `Excerpt ${id}`, text: `Body ${id}`, featuredMediaId: null }));
    m.anthropic.mockResolvedValue({ text: JSON.stringify({ posts: [
      post({}),
      post({ date: "2026-12-23", platform: "Facebook" }),
      post({ date: "2026-12-24", copy: "Winter walks keep dogs fit.", cta: "https://news.example.com/slug-2/", evidence_ids: ["A2"], format: "carousel", refers_to: null }),
      post({ date: "2026-12-25", platform: "Facebook", copy: "Winter walks keep dogs fit.", cta: "https://news.example.com/slug-2/", evidence_ids: ["A2"], refers_to: null }),
    ] }), raw: {} });
    const db = fakeDb({ calendar_plans: [plan], clients: [CLIENT], satellite_sites: [SITE] });
    const out = await runWeekPlan(db, job(), NOW);
    expect(out.reason ?? null).toBeNull();
    expect(out.status).toBe("done");

    // The model call is the planner's own, under the site's client, with the Satellite prompt; no moments were queued.
    expect(m.anthropic).toHaveBeenCalledTimes(1);
    const call = m.anthropic.mock.calls[0][0];
    expect(call.cost).toMatchObject({ clientId: "sat", feature: "calendar.week_copy" });
    expect(call.body.messages[0].content).toContain('"reason_type":"article"');
    expect(call.body.messages[0].content).toContain("https://news.example.com/slug-1/");

    // Four posts, no Stories: the article's own link in the CTA is the client's, so nothing is refused.
    const rows = inserted(db);
    expect(rows.map((r) => [r.platform, r.format, (r.raw as { article: unknown }).article])).toEqual([
      ["Instagram", "image", { article_id: 1, title: "Title 1", url: "https://news.example.com/slug-1/" }],
      ["Facebook", "image", { article_id: 1, title: "Title 1", url: "https://news.example.com/slug-1/" }],
      ["Instagram", "carousel", { article_id: 2, title: "Title 2", url: "https://news.example.com/slug-2/" }],
      ["Facebook", "image", { article_id: 2, title: "Title 2", url: "https://news.example.com/slug-2/" }],
    ]);
    expect(rows[0].reasons).toEqual([expect.objectContaining({ type: "article", label: "From the article: Title 1. Cat owners ask this often.", test: false })]);
    // The reason keeps the article's title, never its body.
    expect((rows[0].reasons as Array<{ evidence: Array<{ text: string }> }>)[0].evidence[0].text).toBe("Title 1");

    const jobs = db.writes.filter((w) => w.table === "scheduled_jobs");
    expect(jobs).toEqual([{
      table: "scheduled_jobs", op: "upsert",
      value: expect.objectContaining({ kind: "satellite_pack", client_id: "sat", payload: { plan_id: "plan-s" }, dedupe_key: "satellite_pack:plan-s", priority: 30 }),
      options: { onConflict: "dedupe_key", ignoreDuplicates: true },
    }]);
    expect(planUpdates(db).some((v) => v.status === "ready")).toBe(true);
  });

  it("tries the week again later when the Satellites API is down or failing, and closes it when the API refuses the request", async () => {
    m.sessions.mockResolvedValue(new Map());
    for (const e of [new SatellitesError("unreachable", "The Satellites API could not be reached: down"), new SatellitesError("refused", "The Satellites API refused the request (status 503).", 503)]) {
      m.recent.mockRejectedValueOnce(e);
      const db = fakeDb({ calendar_plans: [plan], clients: [CLIENT], satellite_sites: [SITE] });
      const out = await runWeekPlan(db, job(), NOW);
      expect(out).toMatchObject({ status: "queued", reason: e.message, available_at: expect.any(String) });
      // Not closed: put back in the queue with the error, for the next try.
      expect(planUpdates(db).some((v) => v.status === "failed")).toBe(false);
      expect(planUpdates(db)).toContainEqual(expect.objectContaining({ status: "queued", error: e.message }));
    }
    m.recent.mockRejectedValueOnce(new SatellitesError("refused", "The Satellites API refused the request (status 404).", 404));
    const closed = fakeDb({ calendar_plans: [plan], clients: [CLIENT], satellite_sites: [SITE] });
    expect(await runWeekPlan(closed, job(), NOW)).toEqual({ status: "failed", reason: "The Satellites API refused the request (status 404)." });
    expect(m.anthropic).not.toHaveBeenCalled();
  });

  it("closes the week of a site with no platforms, with no read of its articles and no model call", async () => {
    const db = fakeDb({ calendar_plans: [plan], clients: [CLIENT], satellite_sites: [{ ...SITE, platforms: [] }] });
    expect(await runWeekPlan(db, job(), NOW)).toEqual({ status: "skipped", reason: NO_PLATFORMS_REASON });
    expect(NO_PLATFORMS_REASON).toBe("This site has no platforms to post on yet.");
    expect(planUpdates(db)).toContainEqual(expect.objectContaining({ status: "failed", error: NO_PLATFORMS_REASON }));
    expect(m.recent).not.toHaveBeenCalled();
    expect(m.anthropic).not.toHaveBeenCalled();
  });

  it("counts the articles' own links as the site's, even with no website on the client", async () => {
    m.recent.mockResolvedValue([article(1, "2026-12-12")]);
    m.sessions.mockResolvedValue(new Map());
    m.wp.mockImplementation(async (_d: string, id: number) => ({ excerpt: "", text: `Body ${id}`, featuredMediaId: null }));
    m.anthropic.mockResolvedValue({ text: JSON.stringify({ posts: [post({}), post({ date: "2026-12-23", platform: "Facebook", copy: "More at https://www.news.example.com/slug-1/" })] }), raw: {} });
    const db = fakeDb({ calendar_plans: [plan], clients: [{ ...CLIENT, website_url: null }], satellite_sites: [SITE] });
    expect((await runWeekPlan(db, job(), NOW)).status).toBe("done");
    expect(m.anthropic).toHaveBeenCalledTimes(1);
    expect(inserted(db)).toHaveLength(2);
  });

  it("tries again when the pack cannot be queued, and queues it on the run that finds the week ready", async () => {
    m.recent.mockResolvedValue([article(1, "2026-12-12")]);
    m.sessions.mockResolvedValue(new Map());
    m.wp.mockImplementation(async (_d: string, id: number) => ({ excerpt: "", text: `Body ${id}`, featuredMediaId: null }));
    m.anthropic.mockResolvedValue({ text: JSON.stringify({ posts: [post({})] }), raw: {} });
    const db = fakeDb({ calendar_plans: [plan], clients: [CLIENT], satellite_sites: [SITE] }, { "scheduled_jobs:upsert": { message: "queue down" } });
    const out = await runWeekPlan(db, job(), NOW);
    expect(out).toMatchObject({ status: "queued", reason: "The week is ready, but its designs could not be queued: queue down", available_at: expect.any(String) });
    // The week stays ready: nothing puts it back in the queue.
    const updates = planUpdates(db);
    expect(updates.findIndex((v) => v.status === "ready")).toBeGreaterThan(-1);
    expect(updates.slice(updates.findIndex((v) => v.status === "ready")).some((v) => v.status === "queued")).toBe(false);

    // The next run finds the week ready and queues the pack, with no model call.
    vi.clearAllMocks();
    const again = fakeDb({ calendar_plans: [{ ...plan, status: "ready" }], clients: [CLIENT], satellite_sites: [SITE] });
    expect(await runWeekPlan(again, job(), NOW)).toEqual({ status: "done", result: { plan_id: "plan-s", already: true } });
    expect(again.writes.filter((w) => w.table === "scheduled_jobs").map((w) => w.value)).toEqual([expect.objectContaining({ kind: "satellite_pack", dedupe_key: "satellite_pack:plan-s" })]);
    expect(m.anthropic).not.toHaveBeenCalled();

    // A ready week whose client cannot be read stays done, as it always was, and queues nothing.
    const unread = fakeDb({ calendar_plans: [{ ...plan, status: "ready" }], clients: [CLIENT] }, { "clients:select": { message: "db down" } });
    expect(await runWeekPlan(unread, job(), NOW)).toEqual({ status: "done", result: { plan_id: "plan-s", already: true } });
    expect(unread.writes).toEqual([]);

    // Another client's ready week queues nothing.
    const social = fakeDb({ calendar_plans: [{ ...plan, status: "ready" }], clients: [{ ...CLIENT, satellite_site_id: null }] });
    expect((await runWeekPlan(social, job(), NOW)).status).toBe("done");
    expect(social.writes).toEqual([]);
  });

  it("refuses a post that cites no article", async () => {
    m.recent.mockResolvedValue([article(1, "2026-12-12")]);
    m.sessions.mockResolvedValue(new Map());
    m.wp.mockImplementation(async (_d: string, id: number) => ({ excerpt: "", text: `Body ${id}`, featuredMediaId: null }));
    m.anthropic
      .mockResolvedValueOnce({ text: JSON.stringify({ posts: [
        post({}),
        post({ date: "2026-12-23", platform: "Facebook", evidence_ids: [], refers_to: null }),
        post({ date: "2026-12-24", platform: "Facebook", format: "video", refers_to: null }),
      ] }), raw: {} })
      .mockResolvedValueOnce({ text: JSON.stringify({ posts: [] }), raw: {} });
    const db = fakeDb({ calendar_plans: [plan], clients: [CLIENT], satellite_sites: [SITE] });
    expect((await runWeekPlan(db, job(), NOW)).status).toBe("done");
    // Asked once more for the refused posts, which came back with nothing: only the post with its article is written.
    expect(m.anthropic).toHaveBeenCalledTimes(2);
    expect(inserted(db).map((r) => [r.platform, r.post_date])).toEqual([["Instagram", "2026-12-22"]]);
    const ready = planUpdates(db).find((v) => v.status === "ready");
    expect((ready?.evidence as { dropped_copy: unknown }).dropped_copy).toEqual([
      expect.objectContaining({ platform: "Facebook", why: "does not cite exactly one of the site's articles" }),
      expect.objectContaining({ platform: "Facebook", why: "is not an image or a carousel" }),
    ]);
  });
  it("skips a Satellite week while Satellite spending is off, before any claim, read or model call, and leaves the plan as it is", async () => {
    const db = fakeDb({ calendar_plans: [plan], clients: [CLIENT], satellite_sites: [SITE], app_settings: [] });
    expect(await runWeekPlan(db, job(), NOW)).toEqual({ status: "skipped", reason: SPEND_OFF });
    expect(m.anthropic).not.toHaveBeenCalled();
    expect(m.recent).not.toHaveBeenCalled();
    expect(m.sessions).not.toHaveBeenCalled();
    // Not claimed, closed or failed: nothing is written at all.
    expect(db.writes).toEqual([]);
    // The plan, the client and the switch are all it read.
    expect([...new Set(db.read)]).toEqual(["calendar_plans", "clients", "app_settings"]);

    // The switch turned off with a value other than true reads as off too.
    const other = fakeDb({ calendar_plans: [plan], clients: [CLIENT], satellite_sites: [SITE], app_settings: [{ key: "satellite_spend_approved", value: "false" }] });
    expect(await runWeekPlan(other, job(), NOW)).toEqual({ status: "skipped", reason: SPEND_OFF });
  });

  it("leaves another client's week as it was while Satellite spending is off", async () => {
    const social = { ...CLIENT, id: "soc", satellite_site_id: null };
    const db = fakeDb({ calendar_plans: [{ ...plan, client_id: "soc" }], clients: [social], app_settings: [] });
    const out = await runWeekPlan(db, job({ client_id: "soc" }), NOW);
    expect(out.reason).not.toBe(SPEND_OFF);
    expect(db.read).not.toContain("app_settings");
  });

  it("queues a fresh pack for a ready week whose earlier pack was skipped, and none while one is open or done", async () => {
    const ready = { ...plan, status: "ready" };
    const pack = (status: string, dedupe_key = "satellite_pack:plan-s") => ({ kind: "satellite_pack", client_id: "sat", dedupe_key, status, payload: { plan_id: "plan-s" } });
    const upserts = (db: ReturnType<typeof fakeDb>) => db.writes.filter((w) => w.table === "scheduled_jobs" && w.op === "upsert");

    const skipped = fakeDb({ calendar_plans: [ready], clients: [CLIENT], scheduled_jobs: [pack("skipped")] });
    expect(await runWeekPlan(skipped, job(), NOW)).toEqual({ status: "done", result: { plan_id: "plan-s", already: true } });
    expect(upserts(skipped)).toEqual([{
      table: "scheduled_jobs", op: "upsert",
      value: expect.objectContaining({ kind: "satellite_pack", client_id: "sat", payload: { plan_id: "plan-s" }, dedupe_key: "satellite_pack:plan-s:1", priority: 30 }),
      options: { onConflict: "dedupe_key", ignoreDuplicates: true },
    }]);

    // Skipped twice: the third gets the next key.
    const twice = fakeDb({ calendar_plans: [ready], clients: [CLIENT], scheduled_jobs: [pack("skipped"), pack("skipped", "satellite_pack:plan-s:1")] });
    await runWeekPlan(twice, job(), NOW);
    expect(upserts(twice).map((w) => (w.value as { dedupe_key: string }).dedupe_key)).toEqual(["satellite_pack:plan-s:2"]);

    // A pack still open or done, the first or a later one, is left as it is.
    for (const jobs of [[pack("queued")], [pack("running")], [pack("waiting")], [pack("done")], [pack("skipped"), pack("queued", "satellite_pack:plan-s:1")], [pack("skipped"), pack("done", "satellite_pack:plan-s:1")]]) {
      const db = fakeDb({ calendar_plans: [ready], clients: [CLIENT], scheduled_jobs: jobs });
      expect(await runWeekPlan(db, job(), NOW)).toEqual({ status: "done", result: { plan_id: "plan-s", already: true } });
      expect(upserts(db), JSON.stringify(jobs)).toEqual([]);
    }
    expect(m.anthropic).not.toHaveBeenCalled();
  });

  it("tries the job again when the earlier packs cannot be read", async () => {
    const db = fakeDb({ calendar_plans: [{ ...plan, status: "ready" }], clients: [CLIENT] }, { "scheduled_jobs:select": { message: "queue down" } });
    expect(await runWeekPlan(db, job(), NOW)).toMatchObject({ status: "queued", reason: "The week is ready, but its designs could not be queued: queue down" });
    expect(db.writes).toEqual([]);
  });
});
