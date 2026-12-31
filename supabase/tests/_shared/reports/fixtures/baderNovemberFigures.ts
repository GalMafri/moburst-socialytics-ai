/* eslint-disable @typescript-eslint/no-explicit-any -- stored report JSON is untyped. */
// Bader Law's November 2026 report after the organic recount: its figures as stored, and the lines of its text the
// tests need. [impressions, video views, engagements, reactions, comments, shares, link clicks, posts, followers].
type Row = [number, number, number, number, number, number, number, number, number];
const m = ([impressions, video_views, engagements, reactions, comments, shares, link_clicks]: Row) => ({ impressions, video_views, engagements, reactions, comments, shares, link_clicks });
const KEYS = ["impressions", "video_views", "engagements", "reactions", "comments", "shares", "link_clicks"] as const;
const changes = (now: any, before: any) => Object.fromEntries(KEYS.map((k) => [k, {
  current: now[k], previous: before[k], absolute: now[k] - before[k],
  percent: before[k] ? Math.round(((now[k] - before[k]) / before[k]) * 1000) / 10 : now[k] ? null : 0,
}]));

const NETWORKS: Array<[string, Row, Row]> = [
  ["Instagram", [8209, 4463, 177, 118, 16, 40, 0, 11, 5355], [6968, 3975, 163, 123, 6, 32, 0, 15, 5266]],
  ["Facebook", [2868, 3891, 1431, 1360, 7, 10, 2, 14, 8424], [3294, 458, 61, 20, 2, 2, 0, 13, 8402]],
  ["LinkedIn", [2341, 372, 337, 43, 2, 1, 291, 11, 3765], [2698, 492, 355, 38, 2, 1, 314, 10, 3721]],
  ["TikTok", [2234, 2234, 34, 33, 1, 0, 0, 11, 449], [1018, 1018, 13, 9, 0, 4, 0, 10, 264]],
  ["YouTube", [0, 132353, 27, 26, 1, 0, 0, 10, 239], [0, 779, 17, 14, 0, 3, 0, 12, 238]],
];
const TOTAL = { impressions: 15652, video_views: 143313, engagements: 2006, reactions: 1580, comments: 27, shares: 51, link_clicks: 293 };
const TOTAL_BEFORE = { impressions: 13978, video_views: 6722, engagements: 609, reactions: 204, comments: 10, shares: 42, link_clicks: 314 };

export const baderReport = (): any => ({
  context: { languages: ["en"], content_pillars: ["From Injury to Action", "Community Visibility"] },
  sprout_performance: {
    overall_totals: { ...TOTAL },
    month_comparison: { current_month: { ...TOTAL }, previous_month: { ...TOTAL_BEFORE }, changes: changes(TOTAL, TOTAL_BEFORE) },
    platform_breakdown: NETWORKS.map(([network, now, before]) => ({
      network, current: m(now), previous: m(before), changes: changes(m(now), m(before)), post_count: now[7], previous_post_count: before[7], followers: { current: now[8], previous: before[8] },
    })),
    top_posts: [{ url: "https://www.facebook.com/reel/1/", platform_display: "Facebook", media_type: "VIDEO", boosted: true, content: "Jacket fans, we're giving away 4 tickets!", impressions: 25146, video_views: 3447, engagements: 1391, reactions: 1345, comments: 6, shares: 10, link_clicks: 2 }],
  },
  ai_analysis: {
    competitive_takeaways: ["Rivals post humor."],
    sprout_performance_analysis: {
      month_over_month_summary: "Engagements rose 229% while video views rose 2033%.",
      key_insights: ["One giveaway carried Facebook's month: it earned 1,391 engagements.", "A second line.", "A third line."],
      top_performing_content: ["Local giveaway Reels"],
      pillar_alignment: { well_represented: ["Community Visibility"], underrepresented: ["From Injury to Action"], recommendations: ["Post a weekly myth Reel."] },
      platform_breakdown: [
        { platform: "Facebook", headline: "Largest reach engine", insights: ["Impressions fell 12.9% to 2,868."] },
        { platform: "TikTok", headline: "Strongest home for comments", insights: ["TikTok drives conversation: It produced 58 of the firm's 95 comments and 229 shares, more than all other channels combined."] },
        { platform: "Instagram", headline: "Fastest-growing channel", insights: ["Impressions rose 16.8%."] },
        { platform: "LinkedIn", headline: "The firm's click driver", insights: ["Link clicks fell 7.30%."] },
        { platform: "YouTube", headline: "Views fell steeply as Shorts leaned on cross-posted clips", insights: ["Views rose 16890%."] },
      ],
    },
  },
});
