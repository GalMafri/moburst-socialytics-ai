/* eslint-disable @typescript-eslint/no-explicit-any -- Sprout answers and stored reports are untyped JSON. */
// QA 10 Dec 2026 (BetterBee, November): the monthly report says "Organic social report ... Paid ad campaigns
// are not included", but its totals were Sprout's page totals, ads included: 237,430 impressions, 75,641 video
// views, 37 comments, 38 shares, 321 engagements (Instagram's page "likes" alone was 221). Sprout's own
// organic figures are what the posts carry: 1,082 impressions, 470 video views, 40 engagements, 37 likes.
// Fixture: BetterBee's Sprout answers for the run of 7 Dec (posts verbatim, two page days verbatim).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { aggregateSprout, generateRunSummary } from "../../../../functions/_shared/pipelines/social/nodes";
import { sproutRequests } from "../../../../functions/_shared/pipelines/social/providers";

const fx = JSON.parse(readFileSync("supabase/tests/_shared/pipelines/social/fixtures/betterbee-sprout-nov-2026.json", "utf8"));
const page = (data: unknown[]) => ({ data, paging: { current_page: 1, total_pages: 1 } });
const config = { current_month_start: "2026-11-01", current_month_end: "2026-11-30", previous_month_start: "2026-10-01", previous_month_end: "2026-10-31" };
const setup = { profiles: [{ id: 7762514, network: "facebook", name: "BetterBee.ai" }, { id: 7762538, network: "fb_instagram_account", name: "betterbee.ai" }] };
const run = (posts = fx.posts, days = fx.days) =>
  aggregateSprout({ pages: { current: [page(days)], previous: [page([])], posts: [page(posts)], previous_posts: [page([])] } as never, combined: null, config, setup }) as any;

describe("the monthly report's totals are the organic figures of the period's posts", () => {
  it("adds up to Sprout's organic figures for BetterBee's November", () => {
    expect(run().overall_totals).toEqual({ impressions: 1079, reactions: 37, link_clicks: 0, video_views: 470, comments: 0, shares: 1, engagements: 40 });
  });

  it("splits by platform the same way, counting the posts published", () => {
    const byNet = Object.fromEntries(run().platform_breakdown.map((p: any) => [p.network, { ...p.current, posts: p.post_count }]));
    // Sprout lists 15 Facebook rows for November; 6 are post_type FACEBOOK_AD (ad creatives, no organic reach), which
    // Sprout's own export leaves out: 9 posts published (Sprout API read, 10 Dec 2026).
    expect(byNet.Facebook).toEqual({ impressions: 306, reactions: 0, link_clicks: 0, video_views: 20, comments: 0, shares: 0, engagements: 0, posts: 9 });
    expect(byNet.Instagram).toEqual({ impressions: 773, reactions: 37, link_clicks: 0, video_views: 450, comments: 0, shares: 1, engagements: 40, posts: 9 });
  });

  it("leaves a boosted post's paid impressions out of the organic total", () => {
    const boosted = { network: "FACEBOOK", created_time: "2026-11-10T10:00:00Z", perma_link: "https://www.facebook.com/p/boosted", is_boosted: true,
      metrics: { "lifetime.impressions": 5000, "lifetime.impressions_organic": 400, "lifetime.impressions_paid": 4600, "lifetime.engagements": 12, "lifetime.reactions": 10, "lifetime.comments_count": 2, "lifetime.shares_count": 0 } };
    expect(run([...fx.posts, boosted]).overall_totals.impressions).toBe(1079 + 400);
  });

  // QA 10 Dec 2026: the month before was read without the organic share, so a boosted post there counted its paid
  // impressions and the change against it compared organic with paid.
  it("counts the month before the same way: the period's change compares organic with organic", () => {
    expect(sproutRequests({ profile_ids: [1], ...config }, null).previous_posts.body.metrics).toContain("lifetime.impressions_organic");
    const boostedBefore = { network: "FACEBOOK", created_time: "2026-10-10T10:00:00Z", perma_link: "https://www.facebook.com/p/before", is_boosted: true,
      metrics: { "lifetime.impressions": 5000, "lifetime.impressions_organic": 400, "lifetime.engagements": 12, "lifetime.reactions": 10, "lifetime.comments_count": 2, "lifetime.shares_count": 0 } };
    const out = aggregateSprout({ pages: { current: [page(fx.days)], previous: [page([])], posts: [page(fx.posts)], previous_posts: [page([boostedBefore])] } as never, combined: null, config, setup }) as any;
    expect(out.month_comparison.previous_month.impressions).toBe(400);
  });

  it("keeps the page's own totals, ads included, apart from the organic figures", () => {
    const out = run();
    expect(out.page_totals.current).toMatchObject({ impressions: 19382 + 8776, comments: 9, shares: 25 });
    expect(out.metric_scope).toBe("posts_published_organic");
  });
});

describe("followers from Sprout", () => {
  // BetterBee in Sprout: Instagram 95 (+38 in November), Facebook 8 (+6).
  const day = (id: number, date: string, followers: number | undefined) =>
    ({ dimensions: { customer_profile_id: id, "reporting_period.by(day)": date }, metrics: followers === undefined ? { impressions: 1 } : { impressions: 1, "lifetime_snapshot.followers_count": followers } });
  const out = () => aggregateSprout({
    pages: {
      current: [page([day(7762538, "2026-11-01", 58), day(7762538, "2026-11-30", 95), day(7762514, "2026-11-30", 8), day(7762514, "2026-11-29", 7)])],
      previous: [page([day(7762538, "2026-10-31", 57), day(7762514, "2026-10-31", 2)])],
      posts: [page(fx.posts)], previous_posts: [page([])],
    } as never, combined: null, config, setup,
  }) as any;

  it("gives each platform its newest follower count and the count at the end of the period before", () => {
    const byNet = Object.fromEntries(out().platform_breakdown.map((p: any) => [p.network, p.followers]));
    expect(byNet.Instagram).toEqual({ current: 95, previous: 57 });
    expect(byNet.Facebook).toEqual({ current: 8, previous: 2 });
  });

  it("has no count for a platform Sprout gave none for", () => {
    const res = aggregateSprout({ pages: { current: [page(fx.days)], previous: [page([])], posts: [page(fx.posts)], previous_posts: [page([])] } as never, combined: null, config, setup }) as any;
    for (const p of res.platform_breakdown) expect(p.followers).toEqual({ current: null, previous: null });
  });
});

describe("the stored report", () => {
  it("keeps the organic scope, the page totals and each platform's followers the aggregate gives", () => {
    const sprout = run();
    const stored = generateRunSummary({
      gamma: {}, presentation: {}, clientData: {}, combined: {}, config: {}, sprout, ai: { sprout_performance_analysis: {} }, prepared: {},
      industryTrends: null, startedAt: new Date("2026-12-07T00:00:00.000Z"), now: new Date("2026-12-07T00:05:00.000Z"),
    } as never) as any;
    expect(stored.sprout_performance.metric_scope).toBe("posts_published_organic");
    expect(stored.sprout_performance.overall_totals.impressions).toBe(1079);
    expect(stored.sprout_performance.page_totals).toEqual(sprout.page_totals);
    expect(stored.sprout_performance.platform_breakdown[0]).toHaveProperty("followers");
  });
});
