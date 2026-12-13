/* eslint-disable @typescript-eslint/no-explicit-any -- stored report JSON and database doubles are untyped. */
// The organic recount (QA 10 Dec 2026, BetterBee): a report stored with Sprout's page totals (ads included) is counted
// again from Sprout for its own period and pages, as a report counts now, keeping what it held in correction_audit.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { recountOrganicReports, storedSetup } from "../../../functions/run-scheduled-jobs/reports/recountOrganic";

type Any = any;
const fx = JSON.parse(readFileSync("supabase/tests/_shared/pipelines/social/fixtures/betterbee-sprout-nov-2026.json", "utf8"));
const page = (data: unknown[]) => ({ data, paging: { current_page: 1, total_pages: 1 } });

/** BetterBee's November report as stored on 7 Dec: the page totals, and a sentence that quotes them. */
const stored = (): Any => ({
  report_period: { current_month: { start: "2026-11-01", end: "2026-11-30" }, previous_month: { start: "2026-10-01", end: "2026-10-31" } },
  context: { timezone: "UTC" },
  sprout_performance: {
    metric_scope: "reporting_period",
    profiles: [{ id: 7762514, name: "BetterBee.ai", network: "facebook", url: "" }, { id: 7762538, name: "betterbee.ai", network: "fb_instagram_account", url: "" }],
    overall_totals: { impressions: 237430, reactions: 221, link_clicks: 0, video_views: 75641, comments: 37, shares: 38, engagements: 321 },
    top_posts: [{ url: "https://www.instagram.com/reel/DgP9IO8O1b5/", impressions: 199 }],
  },
  metrics_summary: { impressions_change: 50, reactions_change: 10 },
  ai_analysis: { sprout_performance_analysis: { summary: "The profiles reached 237,430 impressions in November." } },
});
const row = (over: Any = {}) => ({ id: "r1", client_id: "c1", status: "completed", created_at: "2026-12-07T08:00:00Z", report_data: stored(), correction_audit: null, clients: { name: "BetterBee", archived_at: null }, ...over });

function fakeDb(reports: Any[]) {
  const updates: Any[] = [];
  const rpcs: Any[] = [];
  const jobs: Any[] = [];
  const from = (table: string) => {
    const filters: Array<[string, string, unknown]> = [];
    let patch: Any = null;
    const q: Any = {
      select: () => q, order: () => q, range: () => q,
      in: (k: string, v: unknown) => { filters.push(["in", k, v]); return q; },
      gt: (k: string, v: unknown) => { filters.push(["gt", k, v]); return q; },
      like: (k: string, v: unknown) => { filters.push(["like", k, v]); return q; },
      eq: (k: string, v: unknown) => { filters.push(["eq", k, v]); return q; },
      update: (p: Any) => { patch = p; return q; },
      then: (ok: Any, fail: Any) => {
        if (patch) { updates.push({ table, patch, id: filters.find(([, k]) => k === "id")?.[2] }); return Promise.resolve({ data: null, error: null }).then(ok, fail); }
        if (table === "scheduled_jobs") return Promise.resolve({ data: jobs.filter((j) => filters.every(([op, k, v]) => op !== "eq" || j[k] === v)), error: null }).then(ok, fail);
        return Promise.resolve({ data: table === "reports" ? reports : [], error: null }).then(ok, fail);
      },
    };
    return q;
  };
  const rpc = async (fn: string, args: Any) => { rpcs.push({ fn, args }); jobs.push({ id: "j1", dedupe_key: `report_text:${args.p_report}:${args.p_key}` }); return { data: null, error: null }; };
  return { db: { from, rpc }, updates, rpcs };
}

const reads: Any[] = [];
const reader = () => ({
  async pages(path: string, body: Any) {
    reads.push({ path, body });
    const nov = String(body.filters[1]).includes("2026-11-01");
    if (path === "posts") return [page(nov ? fx.posts : [])];
    return [page(nov ? fx.days : [])];
  },
});
const now = () => new Date("2026-12-10T10:00:00Z");

describe("recountOrganicReports", () => {
  it("reads the report's own period and pages", () => {
    expect(storedSetup(stored())).toMatchObject({ profile_ids: [7762514, 7762538], current_month_start: "2026-11-01", previous_month_end: "2026-10-31" });
  });

  it("a dry run lists the organic totals and the stale sentences and writes nothing", async () => {
    const d = fakeDb([row()]);
    const res = await recountOrganicReports(d.db, { reader, now });
    expect(res).toMatchObject({ dry_run: true, checked: 1, next_after: null });
    expect(res.reports[0]).toMatchObject({ status: "would recount", totals: { after: { impressions: 1079, engagements: 40, comments: 0, shares: 1 } } });
    expect(res.reports[0].stale_sentences).toEqual(["The profiles reached 237,430 impressions in November."]);
    expect(d.updates).toEqual([]);
    expect(reads.filter((r) => String(r.body.filters[0]).includes("7762514, 7762538")).length).toBeGreaterThanOrEqual(4);
  });

  it("apply writes the organic figures, keeps what was there, and leaves top posts and text as stored", async () => {
    const d = fakeDb([row()]);
    const res = await recountOrganicReports(d.db, { apply: true, reader, now });
    expect(res.reports[0].status).toBe("recounted");
    const { report_data: rd, correction_audit: audit } = d.updates[0].patch;
    expect(rd.sprout_performance.metric_scope).toBe("posts_published_organic");
    expect(rd.sprout_performance.overall_totals.impressions).toBe(1079);
    expect(rd.sprout_performance.page_totals.current.impressions).toBe(19382 + 8776);
    expect(rd.sprout_performance.top_posts).toEqual(stored().sprout_performance.top_posts);
    expect(rd.ai_analysis).toEqual(stored().ai_analysis);
    expect(audit.original.sprout_performance.overall_totals.impressions).toBe(237430);
    expect(audit.corrections[0]).toMatchObject({ at: "2026-12-10T10:00:00.000Z", what: "sprout_figures", from: "organic_recount" });
    expect(d.rpcs).toEqual([]);
  });

  it("with reword queues the rewording job (stale sentences, then the insights) for each recounted report", async () => {
    const d = fakeDb([row()]);
    const res = await recountOrganicReports(d.db, { apply: true, reword: true, reader, now });
    expect(res.reports[0].reword).toBe("queued");
    expect(d.rpcs.map((r) => r.fn)).toEqual(["report_text_enqueue"]);
    await expect(recountOrganicReports(d.db, { reword: true, reader })).rejects.toThrow(/apply/);
  });

  // BetterBee, 10 Dec 2026: reports recounted that morning counted Sprout's ad creatives as posts (Facebook 15, Sprout 9).
  // A report counted under an older rule is counted again; one counted under today's is left.
  it("counts again a report counted organic under an older rule", async () => {
    const older = row({ id: "r6", report_data: { ...stored(), sprout_performance: { ...stored().sprout_performance, metric_scope: "posts_published_organic" } } });
    const res = await recountOrganicReports(fakeDb([older]).db, { reader, now });
    expect(res.reports.map((r) => [r.report_id, r.status])).toEqual([["r6", "would recount"]]);
  });

  it("leaves a report that already counts organic figures, and lists one Sprout cannot read with its error", async () => {
    const organic = row({ id: "r2", report_data: { ...stored(), sprout_performance: { ...stored().sprout_performance, metric_scope: "posts_published_organic", count_rule: "sprout_ads_excluded" } } });
    const noPages = row({ id: "r3", created_at: "2026-12-08T00:00:00Z", report_data: { ...stored(), sprout_performance: { ...stored().sprout_performance, profiles: [] } } });
    const d = fakeDb([organic, noPages]);
    const res = await recountOrganicReports(d.db, { apply: true, reader, now });
    expect(res.reports.map((r) => [r.report_id, r.status])).toEqual([["r2", "already organic"], ["r3", "not recounted"]]);
    expect(res.reports[1].error).toMatch(/no period or no Sprout pages/);
    expect(d.updates).toEqual([]);
  });

  // Pay The Pyper, Nov 2026: reports stored before 26 Nov keep no top 5 per network by impressions, so a network's
  // best post by reach (a Facebook video, 266 impressions, no engagements) could not be ranked. The fill reads the
  // report's posts from Sprout again and adds only that list; figures, other lists and text stay as stored.
  it("fills a missing impressions ranking and changes nothing else", async () => {
    const organic = (over: Any = {}) => ({ ...stored(), sprout_performance: { ...stored().sprout_performance, metric_scope: "posts_published_organic", ...over } });
    const missing = row({ id: "r4", report_data: organic() });
    const has = row({ id: "r5", created_at: "2026-12-08T00:00:00Z", report_data: organic({ top_posts_by_platform_impressions: { Instagram: [] } }) });
    const dry = fakeDb([missing, has]);
    const res = await recountOrganicReports(dry.db, { fill: "top_posts_by_impressions", reader, now });
    expect(res.reports.map((r) => [r.report_id, r.status])).toEqual([["r4", "would fill"], ["r5", "already filled"]]);
    expect(dry.updates).toEqual([]);

    const d = fakeDb([missing]);
    const applied = await recountOrganicReports(d.db, { fill: "top_posts_by_impressions", apply: true, reword: false, reader, now });
    expect(applied.reports[0].status).toBe("filled");
    const { report_data: rd, correction_audit: audit } = d.updates[0].patch;
    const lists = rd.sprout_performance.top_posts_by_platform_impressions;
    expect(Object.keys(lists).length).toBeGreaterThan(0);
    for (const posts of Object.values(lists) as Any[][]) {
      const imps = posts.map((p) => p.impressions);
      expect(imps).toEqual([...imps].sort((a, b) => b - a));
    }
    const { top_posts_by_platform_impressions: _added, ...rest } = rd.sprout_performance;
    expect(rest).toEqual(organic().sprout_performance);
    expect({ ...rd, sprout_performance: undefined }).toEqual({ ...stored(), sprout_performance: undefined });
    expect(audit.corrections[0]).toMatchObject({ what: "top_posts_by_impressions", from: "sprout_posts" });
    expect(d.rpcs).toEqual([]);
    await expect(recountOrganicReports(d.db, { fill: "top_posts_by_impressions", apply: true, reword: true, reader })).rejects.toThrow(/reword/);
  });
});
