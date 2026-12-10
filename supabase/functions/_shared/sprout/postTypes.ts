// Which rows of Sprout's analytics/posts are a brand's own published posts. Sprout lists the ad creatives a page
// runs beside its posts (post_type FACEBOOK_AD, FB_INSTAGRAM_AD_POST, TIKTOK_AD: Sprout API "Post Types"); they
// have no organic reach and Sprout's own export leaves them out. BetterBee, Nov 2026: 15 Facebook rows, 6 of them
// FACEBOOK_AD, 9 posts in Sprout's export. Every reader that counts or ranks a brand's posts drops them here
// (supabase/tests/_shared/sprout/adPosts.guard.test.ts fails on a reader that does not).

/** The post-counting rule a stored report's figures were counted under (sprout_performance.count_rule): a report
 * counted under an older rule is counted again by the recount (run-scheduled-jobs/reports/recountOrganic.ts). */
export const POST_COUNT_RULE = "sprout_ads_excluded";

export const AD_POST_TYPES: readonly string[] = ["FACEBOOK_AD", "FB_INSTAGRAM_AD_POST", "TIKTOK_AD"];

/** An ad creative, not a post the brand published. A row without a post_type is kept. */
export function isAdPost(row: { post_type?: unknown } | null | undefined): boolean {
  return AD_POST_TYPES.includes(String(row?.post_type ?? "").toUpperCase());
}

/** The rows that are the brand's own posts. */
export function publishedPosts<T extends { post_type?: unknown } | null | undefined>(rows: readonly T[]): T[] {
  return rows.filter((r) => !isAdPost(r));
}
