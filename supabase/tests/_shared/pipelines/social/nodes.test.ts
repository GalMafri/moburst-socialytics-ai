// @vitest-environment node
// The report is client-facing: what it says about a missing brief states the
// fact and never tells anyone what to do; with no stored trends it says
// nothing about trends at all.
import { describe, expect, it } from "vitest";
import { MOBURST, moburstPages, moburstRequest } from "../../../../fixtures/pipelines/social";
import { aggregateSprout, combineBrief, generateRunSummary, prepareBriefText, workflowConfiguration } from "../../../../functions/_shared/pipelines/social/nodes";
import { reportCounts, reportTrends as pageReportTrends } from "../../../../../src/lib/reportFigures";
import { shownWarnings } from "../../../../functions/_shared/reports/shownWarnings";
import { reportTopPosts } from "../../../../functions/_shared/reports/topPosts";

// deno-lint-ignore no-explicit-any
type Any = any;

const INSTRUCTION = /client setup|\bAdd\b|\bpaste\b|\bUse a\b/i;

describe("Prepare Brief Text", () => {
  it("says the linked brief could not be read, with what was used instead, and no instruction", () => {
    const withSaved = prepareBriefText({ brief_file_id: "f1", brief_text: "Saved brief." }, { text: "" });
    expect(withSaved.brief_warning).toBe("The linked brief could not be read. The saved brief text was used instead.");
    const withNone = prepareBriefText({ brief_file_id: "f1", brief_text: "" }, { text: "" });
    expect(withNone.brief_warning).toBe("The linked brief could not be read. This analysis has no text from that brief.");
    for (const r of [withSaved, withNone]) expect(r.brief_warning).not.toMatch(INSTRUCTION);
  });
});

describe("Generate Run Summary on stored trends", () => {
  const trends = {
    themes: [{ week_start: "2026-10-05", title: "T", happening: "h", why_it_matters: "w", angle: "a", platforms: ["tiktok", "instagram"], post_urls: ["u1", "u2"] }],
    posts: [post("u1", "tiktok"), post("u2", "instagram")],
  };
  const summary = (o: { industryTrends?: Any; clientData?: Any; ai?: Any }): Any => generateRunSummary({
    clientData: o.clientData ?? {}, combined: {}, config: {}, sprout: null, ai: o.ai ?? { sprout_performance_analysis: {} }, prepared: {},
    industryTrends: o.industryTrends ?? null, startedAt: new Date("2026-11-01T00:00:00.000Z"), now: new Date("2026-11-01T00:05:00.000Z"),
  });

  it("keeps the trends it read and says whether it read any, with no warning", () => {
    const stored = summary({ industryTrends: trends, ai: { sprout_performance_analysis: {}, industry_trends_analysis: { overview: "o" } } });
    expect(stored).toMatchObject({ industry_trends: trends, trend_status: "stored", data_counts: { tiktok_trends: 1, instagram_trends: 1, industry_trend_themes: 1, industry_trend_posts: 2 } });
    expect(stored.ai_analysis.industry_trends_analysis).toEqual({ overview: "o" });
    const none = summary({ ai: { sprout_performance_analysis: {}, industry_trends_analysis: { overview: "o" } } });
    expect(none).toMatchObject({ industry_trends: null, trend_status: "none" });
    expect(none.ai_analysis.industry_trends_analysis).toBeNull();
    expect(summary({ clientData: { skip_trends: true } }).trend_status).toBe("skipped");
    for (const r of [stored, none]) {
      expect(r.warnings.filter((w: string) => /trend/i.test(w))).toEqual([]);
      expect(r).not.toHaveProperty("tiktok_trends");
    }
  });
});

describe("Generate Run Summary: the recommendations count", () => {
  const analysis = (extra: Any = {}): Any => ({
    competitive_takeaways: ["t1", "t2"],
    sprout_performance_analysis: { pillar_alignment: { recommendations: ["r1", "r2", "r3"] } },
    ...extra,
  });
  const themes = (...angles: string[]): Any => ({
    themes: angles.map((angle, i) => ({ week_start: "2026-10-05", title: `T${i}`, happening: "h", why_it_matters: "w", angle, platforms: ["tiktok"], post_urls: [] })),
    posts: [],
  });
  const summary = (ai: Any, industryTrends: Any = null, insights: Any = null): Any => generateRunSummary({
    clientData: { client_name: "Acme" }, combined: {}, config: {}, sprout: null, ai, prepared: {},
    industryTrends, insights, startedAt: new Date("2026-11-01T00:00:00.000Z"), now: new Date("2026-11-01T00:05:00.000Z"),
  });
  // The report's insights row (report_insights): its recommendations stand in for the analysis' own pillar recommendations.
  const insightsRow = (...recommendations: string[]): Any => ({
    report_id: "r1", facts: [], confirmed_at: "2026-11-01T00:04:00.000Z",
    fields: { kind: "social", summary: null, insights: [], recommendations: recommendations.map((text) => ({ text, facts: [] })) },
  });

  it("stores the actions the report recommends, not calendar posts (the report writes no calendar)", () => {
    const out = summary(analysis(), themes("x", "y"));
    expect(out.data_counts.total_recommendations).toBe(7);
    expect(out.data_counts.content_calendar_days).toBe(0);
  });

  it("counts the analysis' own opportunities instead of the themes' angles when it has them", () => {
    const ai = analysis({ industry_trends_analysis: { overview: "o", opportunities_for_client: ["p", "q"] } });
    expect(summary(ai, themes("x")).data_counts.total_recommendations).toBe(7);
  });

  it("counts a repeated angle once, as the report page lists it", () => {
    expect(summary(analysis(), themes("x", "y", "x")).data_counts.total_recommendations).toBe(7);
  });

  it("counts takeaways and pillar recommendations alone when no trends were read", () => {
    expect(summary(analysis()).data_counts.total_recommendations).toBe(5);
  });

  it("counts the insights' recommendations in place of the analysis' own pillar recommendations, as the page does", () => {
    // 2 takeaways + 1 insights recommendation + 2 trends; the 3 own pillar recommendations are not shown.
    expect(summary(analysis(), themes("x", "y"), insightsRow("i1")).data_counts.total_recommendations).toBe(5);
  });

  it("keeps the analysis' own pillar recommendations when the insights row has none", () => {
    expect(summary(analysis(), themes("x", "y"), insightsRow()).data_counts.total_recommendations).toBe(7);
  });

  it("leaves out a trend opportunity the page does not show (a sentence about the team's review)", () => {
    const ai = analysis({ industry_trends_analysis: { overview: "o", opportunities_for_client: ["p", "The account team endorsed no gaps this period."] } });
    expect(summary(ai, themes("x")).data_counts.total_recommendations).toBe(6);
  });

  it("stores the same number the page counts for a report with insights", () => {
    const row = insightsRow("i1", "i2");
    const out = summary(analysis(), themes("x", "y"), row);
    const trends = pageReportTrends(out.ai_analysis, out.industry_trends.themes);
    expect(reportCounts(out, row, trends).recommendations).toBe(out.data_counts.total_recommendations);
    expect(out.data_counts.total_recommendations).toBe(6);
  });

  it("stores 0 for a report that recommends nothing", () => {
    expect(summary({ sprout_performance_analysis: {} }).data_counts.total_recommendations).toBe(0);
  });

  it("stores the same number the report page counts", () => {
    const out = summary(analysis(), themes("x", "y"));
    const trends = pageReportTrends(out.ai_analysis, out.industry_trends.themes);
    expect(reportCounts(out, null, trends).recommendations).toBe(out.data_counts.total_recommendations);
  });
});

function post(url: string, platform: string): Any {
  return { platform, url, author: `creator ${url.slice(-3)}`, text: "A caption about planning.", posted_at: null, format: "short_video", views: 100, likes: 10, comments: 2, shares: 1, saves: 0 };
}

describe("the warnings the run summary writes", () => {
  it("are all ones a report shows: a warning the engine can write never drops out of the API unseen", () => {
    const written = new Set<string>();
    const summarize = (prepared: Any, combined: Any) => generateRunSummary({
      clientData: {}, combined, config: {}, sprout: null, ai: { sprout_performance_analysis: {} }, prepared,
      industryTrends: null, startedAt: new Date("2026-11-01T00:00:00.000Z"), now: new Date("2026-11-01T00:05:00.000Z"),
    }).warnings as string[];
    const briefs = [
      prepareBriefText({ brief_file_id: "f1", brief_text: "Saved brief." }, { text: "" }),
      prepareBriefText({ brief_file_id: "f1", brief_text: "" }, { text: "" }),
      prepareBriefText({ brief_text: "Saved brief." }, { text: "" }),
    ];
    const notSummarized = combineBrief({ error: "The brief analysis did not answer." }, { client_name: "X" }, { brief_text: "Some brief.", brief_source: "client_setup", brief_warning: "" });
    for (const prepared of briefs) for (const w of summarize(prepared, {})) written.add(w);
    for (const w of summarize({}, notSummarized)) written.add(w);
    expect(written.size).toBeGreaterThanOrEqual(3);
    expect(shownWarnings([...written])).toEqual([...written]);
  });

  it("no longer say a word about a deck, and one stored when Gamma made the decks (until 29 Dec 2026) is not shown", () => {
    expect(shownWarnings([
      "The analysis is available, but the presentation did not complete. No presentation link is available.",
      "The brief could not be summarized; its original text was included in the analysis.",
    ])).toEqual(["The brief could not be summarized; its original text was included in the analysis."]);
  });
});

describe("Aggregate Sprout Social Data: the ranked lists the report page reads", () => {
  const aggregate = (): Any => aggregateSprout({ pages: moburstPages(), combined: MOBURST.combine, config: workflowConfiguration(moburstRequest(), new Date("2026-10-01T10:00:00.000Z")), setup: MOBURST.sprout_setup });

  // Pay The Pyper, Nov 2026: a list the pipeline stored (by impressions) that no reader merged left Facebook's best
  // post by reach off the report. Every top-post list the pipeline stores must reach the one reader the report page,
  // the facts and the text check share; a new list fails here until reportTopPosts reads it.
  it("every top-post list it stores is read by reportTopPosts", () => {
    const out = aggregate();
    const keys = Object.keys(out).filter((k) => k.startsWith("top_posts"));
    expect(keys.sort()).toEqual(["top_posts", "top_posts_by_platform", "top_posts_by_platform_impressions"]);
    const read = new Set(reportTopPosts(out).map((p: Any) => p.permalink || p.url));
    for (const k of keys) {
      const posts: Any[] = Array.isArray(out[k]) ? out[k] : Object.values(out[k] as Record<string, Any[]>).flat();
      expect(posts.length, k).toBeGreaterThan(0);
      for (const p of posts) expect(read.has(p.permalink || p.url), `${k}: ${p.permalink || p.url}`).toBe(true);
    }
  });

  it("stores, per platform, the top 5 by engagement and the top 5 by impressions, each ranked on its own figure", () => {
    const out = aggregate();
    const byEngagement = out.top_posts_by_platform as Record<string, Any[]>;
    const byImpressions = out.top_posts_by_platform_impressions as Record<string, Any[]>;
    expect(Object.keys(byImpressions).sort()).toEqual(Object.keys(byEngagement).sort());
    for (const [platform, list] of Object.entries(byImpressions)) {
      expect(list.length).toBeGreaterThan(0);
      expect(list.length).toBeLessThanOrEqual(5);
      expect(list.map((p) => p.impressions)).toEqual([...list.map((p) => p.impressions)].sort((a, b) => b - a));
      expect(byEngagement[platform].map((p) => p.engagement)).toEqual([...byEngagement[platform].map((p) => p.engagement)].sort((a, b) => b - a));
    }
  });

  it("holds a network's best post by impressions even when five others beat it on engagement", () => {
    const pages = moburstPages();
    const row = (id: number, impressions: number, engagements: number) => ({
      ...pages.posts[0].data[0],
      guid: `g${id}`,
      perma_link: `https://example.com/p/${id}`,
      metrics: { ...pages.posts[0].data[0].metrics, "lifetime.impressions": impressions, "lifetime.engagements": engagements },
    });
    const data = [row(1, 10, 900), row(2, 10, 800), row(3, 10, 700), row(4, 10, 600), row(5, 10, 500), row(6, 99999, 1)];
    const out = aggregateSprout({ pages: { ...pages, posts: [{ ...pages.posts[0], data }] }, combined: MOBURST.combine, config: workflowConfiguration(moburstRequest(), new Date("2026-10-01T10:00:00.000Z")), setup: MOBURST.sprout_setup });
    const platform = Object.keys(out.top_posts_by_platform)[0];
    expect(out.top_posts_by_platform[platform].map((p: Any) => p.url)).not.toContain("https://example.com/p/6");
    expect(out.top_posts_by_platform_impressions[platform][0].url).toBe("https://example.com/p/6");
  });
});
