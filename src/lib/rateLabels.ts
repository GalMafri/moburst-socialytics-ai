/**
 * The names of the product's two engagement rates (Lital, 20 Oct 2026). They
 * are never shown under the same bare label:
 *
 * - the client's own performance uses Sprout's figures as Sprout reports
 *   them (clicks included where Sprout counts them), so the team can check
 *   them against Sprout's screen;
 * - a comparison with competitors counts the same actions for every company
 *   (likes, comments and shares; views as the impressions of video), because
 *   competitors have no click data.
 */
export const SPROUT_RATE_LABEL = "Reported engagement rate";
export const SPROUT_RATE_NOTE = "All engagements, including clicks, divided by impressions";
export const COMPARED_RATE_LABEL = "Engagement rate, compared on likes, comments and shares";
/** For a small tile beside the full label. */
export const COMPARED_RATE_SHORT = "Compared engagement rate";
export const COMPARED_RATE_NOTE = "likes, comments and shares divided by impressions (views on video), the same for every company";

/**
 * The comparison rate of a report made from Socialytics' own public profile
 * reads (metric_basis "followers", 29 Nov 2026): no impressions exist there,
 * so companies are compared on engagements per post per 1,000 followers
 * (per 1,000 views on video), the client measured the same way.
 */
export const FOLLOWER_RATE_LABEL = "Engagements per post per 1,000 followers";
export const FOLLOWER_RATE_SHORT = "Per 1,000 followers";
export const FOLLOWER_RATE_NOTE = "Likes, comments and shares per post, per 1,000 followers of the profile (per 1,000 views on TikTok), the same for every company";
