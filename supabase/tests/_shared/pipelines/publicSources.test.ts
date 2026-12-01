// @vitest-environment node
// Step 4 of the own competitor reads plan: the competitive report's inputs
// built from Socialytics' own public profile reads (publicSources.ts), then
// run through aggregate, the shared metrics, assembly and the quality check
// as a report would be. Every company, the client included, is measured from
// its reads; engagements per post per follower; no impressions.
import { describe, expect, it } from "vitest";
import { fakeDb } from "../../support/lifecycleFakeDb";
import { buildPublicSources, covers, followersNear, loadPublicSources, readCover } from "../../../functions/_shared/pipelines/competitive/publicSources";
import { aggregateCompetitive } from "../../../functions/_shared/pipelines/competitive/aggregate";
import { assembleReportData, mergeOwnedPosts, runConfig } from "../../../functions/_shared/pipelines/competitive/nodes";
import { completedCompetitiveReport } from "../../../functions/_shared/competitive/reportWriter";
import { competitiveReportQuality, sourceCompetitiveSummary } from "../../../functions/_shared/competitive/reportEvidence";
import { systemPromptFor, analysisRequest, FOLLOWERS_PROMPT_EDITS } from "../../../functions/_shared/pipelines/competitive/analysis";
import { ANALYSIS_SYSTEM_PROMPT } from "../../../functions/_shared/pipelines/competitive/prompt";
import { formatRate } from "../../../functions/_shared/competitive/rateFormat";
import { quotedFigures } from "../../../functions/_shared/reports/reportText";

const STARTED = new Date("2026-11-29T10:00:00Z");
const cfg = runConfig({ report_id: "r1", client_id: "c1", client_name: "Olo", set_id: "s1", date_range_start: "2026-10-01", date_range_end: "2026-10-31", source: "public" }, STARTED);

const post = (id: string, profile: string, platform: string, at: string) => ({ id, profile_id: profile, platform, post_key: id, published_at: at, url: `https://x/${id}`, text: `post ${id}`, format: "image", paid: null, media_url: null });
const metric = (post_id: string, likes: number | null, comments: number, shares: number, views: number | null = null) => ({ post_id, read_id: "first", read_at: "2026-11-29T08:00:00Z", likes, comments, shares, views, engagement: likes === null ? null : likes + comments + shares });

function db() {
  return fakeDb({
    clients: [{ id: "c1", name: "Olo", website_url: "https://olo.com" }],
    competitors: [
      { id: "k1", set_id: "s1", name: "Toast", website_url: "https://toasttab.com", is_selected: true, selected_rank: 1 },
      { id: "k2", set_id: "s1", name: "Square", website_url: "https://squareup.com", is_selected: true, selected_rank: 2 },
    ],
    social_profiles: [
      { id: "pc", client_id: "c1", competitor_id: null, platform: "instagram", handle: "olo", url: "https://www.instagram.com/olo/", followers: 1000, active: true, confirmed: true },
      { id: "pk", client_id: "c1", competitor_id: "k1", platform: "instagram", handle: "toast", url: "https://www.instagram.com/toast/", followers: 5000, active: true, confirmed: true },
      { id: "pl", client_id: "c1", competitor_id: "k1", platform: "linkedin", handle: "toast", url: "https://www.linkedin.com/company/toast", followers: 800, active: true, confirmed: true },
      { id: "pt", client_id: "c1", competitor_id: "k1", platform: "tiktok", handle: "toast", url: "https://www.tiktok.com/@toast", followers: 70, active: true, confirmed: true },
      // A page a logged-out visitor cannot see (European Wax Center's Facebook, 1 Dec 2026), and one still waiting for its first check.
      { id: "px", client_id: "c1", competitor_id: "k2", platform: "facebook", handle: "square", url: "https://www.facebook.com/square", followers: null, active: true, confirmed: false, confirmed_reason: "private" },
      { id: "pn", client_id: "c1", competitor_id: "k2", platform: "instagram", handle: "square", url: "https://www.instagram.com/square/", followers: null, active: true, confirmed: null, confirmed_reason: null },
    ],
    social_reads: [
      { id: "first", profile_id: "pc", status: "done", window_start: "2026-08-31", window_end: "2026-11-29", posts: 4 },
      { id: "first-k", profile_id: "pk", status: "done", window_start: "2026-08-31", window_end: "2026-11-29", posts: 3 },
      { id: "first-l", profile_id: "pl", status: "done", window_start: "2026-08-31", window_end: "2026-11-29", posts: 2 },
      // A read that covers only late November: TikTok is not compared for October.
      { id: "late-t", profile_id: "pt", status: "done", window_start: "2026-11-15", window_end: "2026-11-29", posts: 1 },
    ],
    social_posts: [
      post("c-oct-1", "pc", "instagram", "2026-10-05T10:00:00Z"), post("c-oct-2", "pc", "instagram", "2026-10-20T10:00:00Z"), post("c-sep", "pc", "instagram", "2026-09-10T10:00:00Z"),
      post("k-oct-1", "pk", "instagram", "2026-10-03T10:00:00Z"), post("k-oct-2", "pk", "instagram", "2026-10-30T10:00:00Z"), post("k-sep", "pk", "instagram", "2026-09-12T10:00:00Z"),
      post("l-oct", "pl", "linkedin", "2026-10-15T10:00:00Z"), post("l-sep", "pl", "linkedin", "2026-09-15T10:00:00Z"),
      post("t-oct", "pt", "tiktok", "2026-10-10T10:00:00Z"),
    ],
    social_post_metrics: [
      metric("c-oct-1", 40, 5, 0), metric("c-oct-2", null, 3, 0), metric("c-sep", 20, 1, 0),
      metric("k-oct-1", 300, 20, 0), metric("k-oct-2", 100, 10, 0), metric("k-sep", 150, 5, 0),
      metric("l-oct", 60, 4, 6), metric("l-sep", 30, 2, 1),
      metric("t-oct", 900, 30, 20, 40000),
    ],
    social_profile_snapshots: [
      { profile_id: "pc", day: "2026-11-29", followers: 1000 },
      { profile_id: "pk", day: "2026-11-29", followers: 5000 },
      { profile_id: "pl", day: "2026-11-29", followers: 800 },
    ],
  });
}

/** The report as the pipeline makes it, from the database through assembly. */
async function report() {
  const s = buildPublicSources(await loadPublicSources(db(), cfg));
  const merged = mergeOwnedPosts(cfg, s.landscape, s.collected, s.linkedin);
  const aggregates = aggregateCompetitive({
    cfg, landscape: s.landscape, companiesResp: s.companies, postsResp: merged, metricsResp: s.metrics.summary, metricsPrevResp: s.metrics.previous,
    seriesResp: s.metrics.timeseries, audienceResp: s.metrics.audience, body: { source: "public" },
  });
  const assembled = assembleReportData({ landscape: s.landscape, aggregates, pages: 0, analysis: { executive_summary: "x" }, startedAt: cfg.started_at, now: STARTED });
  return { s, merged, aggregates, rd: assembled.report_data };
}

describe("buildPublicSources", () => {
  it("builds RivalIQ-shaped rows from the reads: the period's counts per network, LinkedIn apart, followers only in the audience rows", async () => {
    const { s } = await report();
    expect(s.landscape).toMatchObject({ landscape_id: "public", source: "public", client_company_id: "client:c1", selected_company_ids: ["k1"] });
    // Square has no read profile: it is left out, never shown as 0.
    expect(s.companies.companies.map((c) => c.id)).toEqual(["client:c1", "k1"]);
    const client = s.metrics.summary.metrics.find((r: { companyId: string }) => r.companyId === "client:c1");
    expect(client).toMatchObject({ mainPeriodStart: "2026-10-01", mainPeriodEnd: "2026-10-31", instagramPosts: 2, instagramPostsEngagementTotal: 45, instagramRatedPosts: 1, crossChannelSocialActivity: 2, crossChannelSocialAudience: null, crossChannelEstimatedImpressions: null });
    expect(client.instagramFollowedBy).toBeUndefined();
    const toast = s.metrics.summary.metrics.find((r: { companyId: string }) => r.companyId === "k1");
    expect(toast).toMatchObject({ instagramPosts: 2, instagramPostsEngagementTotal: 430, crossChannelSocialActivity: 2 });
    expect(toast.tikTokPosts).toBeUndefined();
    expect(s.metrics.previous.metrics.find((r: { companyId: string }) => r.companyId === "k1")).toMatchObject({ mainPeriodStart: "2026-08-31", mainPeriodEnd: "2026-09-30", instagramPosts: 1 });
    expect(s.metrics.audience.metrics.find((r: { companyId: string }) => r.companyId === "k1")).toMatchObject({ mainPeriodEnd: "2026-11-29", crossChannelSocialAudience: 5000, instagramFollowedBy: 5000 });
    expect(s.linkedin.additional_metrics.k1).toMatchObject({
      provider: "public", period: { start: "2026-10-01", end: "2026-10-31" }, posts: 1, engagement: 70, rated_posts: 1, coverage: "complete",
      previous: { period: { start: "2026-08-31", end: "2026-09-30" }, posts: 1, engagement: 33, coverage: "complete" }, audience_snapshot: { followers: 800, as_of: "2026-11-29" },
    });
    expect(s.rival).toMatchObject({ expected_windows: 1, failed_windows: 0, truncated_pages: 0 });
    // Only compared profiles' posts of the period: no TikTok, no September.
    expect(s.rival.socialPosts.map((p: { postId: string }) => p.postId).sort()).toEqual(["instagram:c-oct-1", "instagram:c-oct-2", "instagram:k-oct-1", "instagram:k-oct-2", "linkedin:l-oct"]);
  });

  it("names every profile it leaves out and why: one not confirmed with its reason, one whose reads do not cover the period; never one still waiting for its check", async () => {
    const { s } = await report();
    expect(s.landscape.not_compared).toEqual([
      { company: "Square", platform: "facebook", reason: "private" },
      { company: "Toast", platform: "tiktok", reason: "reads_incomplete" },
    ]);
    const assembled = assembleReportData({ landscape: s.landscape, aggregates: (await report()).aggregates, pages: 0, analysis: { executive_summary: "x" }, startedAt: cfg.started_at, now: STARTED });
    expect(assembled.report_data.landscape.not_compared).toHaveLength(2);
  });

  it("stops with a plain reason when the client has no profile read for the period", async () => {
    const input = await loadPublicSources(db(), cfg);
    input.cover = input.cover.filter((w) => w.profile_id !== "pc");
    expect(() => buildPublicSources(input)).toThrow(/No public profile of Olo was read/);
  });
});

describe("a report made from the reads", () => {
  it("compares every company per post per follower, with no impressions, dated followers and no previous rate", async () => {
    const { aggregates } = await report();
    expect(aggregates).toMatchObject({ metric_basis: "followers", source: "public", metrics_available: true });
    const client = aggregates.companies.find((c: { is_client: boolean }) => c.is_client);
    // 45 engagements over the 1 post that shows its likes, per 1,000 followers: 45 per 1,000.
    expect(client.comparison_metrics.engagement_rate.current).toBeCloseTo(45 / 1 / 1000, 6);
    expect(client.comparison_metrics.engagement_rate.previous).toBeNull();
    expect(client.comparison_metrics.impressions).toEqual({ current: null, previous: null });
    expect(client.comparison_metrics.audience).toEqual({ current: 1000, previous: null });
    expect(client.comparison_metrics.audience_as_of).toBe("2026-11-29");
    expect(client.comparison_metrics.metric_scopes).toMatchObject({ engagement_rate: "public", audience: "public" });
    const toast = aggregates.companies.find((c: { name: string }) => c.name === "Toast");
    // Instagram and LinkedIn together: (430 + 70) engagements over (2 + 1) posts per (5,000 + 800) followers.
    expect(toast.comparison_metrics.engagement_rate.current).toBeCloseTo(500 / 3 / 5800, 8);
    expect(toast.comparison_metrics.engagement_rate_networks.sort()).toEqual(["instagram", "linkedin"]);
    expect(toast.engagement_rate_avg).toBeCloseTo(500 / 3 / 5800, 8);
    expect(toast.impressions_total ?? null).toBeNull();
    expect(toast.comparison_metrics.posts.current).toBe(3);
    // The benchmark has no Impressions dimension.
  });

  it("passes the quality check and the writer stores it as complete", async () => {
    const { rd, merged } = await report();
    expect(rd).toMatchObject({ source: "public", provider_status: 1 });
    expect(rd.totals.rivaliq_calls).toBeUndefined();
    expect(competitiveReportQuality(rd)).toEqual({ ready: true, reasons: [] });
    expect(completedCompetitiveReport(rd, merged).status).toBe("complete");
    expect(rd.ai_analysis.benchmark_scorecard.dimensions.map((d: { dimension: string }) => d.dimension)).not.toContain("Impressions");
  });

  it("writes its summary per 1,000 followers, never as a percent", async () => {
    const { rd } = await report();
    const summary = sourceCompetitiveSummary(rd)!;
    expect(summary).toContain("Engagement: Olo averaged 45 engagements per post per 1,000 followers on Instagram.");
    expect(quotedFigures(summary).filter((c) => c.kind === "per_thousand").map((c) => c.value)).toEqual([45]);
    expect(summary).not.toMatch(/\d%/);
    expect(summary).toContain("as of 2026-11-29");
  });
});

describe("its words", () => {
  it("gives the writer the followers definition only on a followers basis, every edit applying", () => {
    expect(systemPromptFor({})).toBe(ANALYSIS_SYSTEM_PROMPT);
    const followers = systemPromptFor({ metric_basis: "followers" });
    for (const [from, to] of FOLLOWERS_PROMPT_EDITS) {
      expect(followers).not.toContain(from);
      expect(followers).toContain(to);
    }
    expect(followers).not.toMatch(/engagements divided by impressions/);
    expect(String(analysisRequest({ metric_basis: "followers" }, []).system)).toBe(followers);
  });

  it("formats a rate per 1,000 followers or views on a followers basis and as a percent otherwise", () => {
    expect(formatRate(0.0052, "followers")).toBe("5.2 per 1,000 followers");
    expect(formatRate(0.03, "followers", { views: true })).toBe("30 per 1,000 views");
    expect(formatRate(0.0123, "impressions")).toBe("1.23%");
    expect(formatRate(null, "followers")).toBe("");
  });

  it("reads '5.2 per 1,000 followers' in report text as one rate, not as 1,000 followers", () => {
    const claims = quotedFigures("Toast drew 5.2 per 1,000 followers a post, and Olo 45 engagements per post per 1,000 followers.");
    expect(claims.map((c) => [c.value, c.kind])).toEqual([[5.2, "per_thousand"], [45, "per_thousand"]]);
  });
});

describe("helpers", () => {
  it("covers: windows must reach every day of the period", () => {
    expect(covers([{ start: "2026-08-31", end: "2026-11-29" }], { start: "2026-10-01", end: "2026-10-31" })).toBe(true);
    expect(covers([{ start: "2026-10-05", end: "2026-11-29" }], { start: "2026-10-01", end: "2026-10-31" })).toBe(false);
    expect(covers([{ start: "2026-09-01", end: "2026-10-10" }, { start: "2026-10-11", end: "2026-11-01" }], { start: "2026-10-01", end: "2026-10-31" })).toBe(true);
    expect(covers([{ start: "2026-09-01", end: "2026-10-10" }, { start: "2026-10-12", end: "2026-11-01" }], { start: "2026-10-01", end: "2026-10-31" })).toBe(false);
  });
  it("followersNear: the newest reading on or before the day, else the oldest after", () => {
    const snaps = [{ profile_id: "p", day: "2026-11-29", followers: 10 }, { profile_id: "p", day: "2026-12-06", followers: 12 }];
    expect(followersNear(snaps, "2026-10-31")?.followers).toBe(10);
    expect(followersNear(snaps, "2026-12-31")?.followers).toBe(12);
  });
  it("readCover: a read that reached its post cap covers only back to its oldest post", () => {
    const cover = readCover([{ id: "r", profile_id: "p", window_start: "2026-08-31", window_end: "2026-11-29", posts: 150 }], new Map([["r", "2026-10-20"]]));
    expect(cover).toEqual([{ profile_id: "p", start: "2026-10-20", end: "2026-11-29" }]);
  });

  it("readCover: a read marked post_cap is capped whatever its count (posts and reels together pass the cap)", () => {
    const reads = [{ id: "r", profile_id: "p", window_start: "2026-11-15", window_end: "2026-11-29", posts: 61, reason: "post_cap" }, { id: "s", profile_id: "q", window_start: "2026-11-15", window_end: "2026-11-29", posts: 61, reason: null }];
    expect(readCover(reads, new Map([["r", "2026-11-20"], ["s", "2026-11-20"]]))).toEqual([
      { profile_id: "p", start: "2026-11-20", end: "2026-11-29" },
      { profile_id: "q", start: "2026-11-15", end: "2026-11-29" },
    ]);
  });
});
