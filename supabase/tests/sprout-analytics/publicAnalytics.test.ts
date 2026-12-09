// @vitest-environment node
// Analytics for a client that is not on Sprout (Lital, 9 Dec 2026: "socialytics should auto use sprout when it's connected
// to that client in the main dashboard, but if it's not, it should auto-scrape the linkedin"; Analytics only). The figures
// come from the client's own public profile reads (social_profiles with no competitor, social_posts, the newest
// social_post_metrics of each post), in the shape Sprout's answer has, with the measures a public read cannot see named.
import { describe, expect, it } from "vitest";
import { fakeDb } from "../support/lifecycleFakeDb";
import { publicAnalytics } from "../../functions/sprout-analytics/public/publicAnalytics";

const C = "client-1";
function world() {
  return fakeDb({
    social_profiles: [
      { id: "li", client_id: C, competitor_id: null, platform: "linkedin", handle: "acme", display_name: "Acme", active: true, confirmed: true },
      { id: "ig", client_id: C, competitor_id: null, platform: "instagram", handle: "acme.hq", display_name: null, active: true, confirmed: true },
      // Not the client's own, not confirmed, switched off: never counted.
      { id: "rival", client_id: C, competitor_id: "comp-1", platform: "linkedin", handle: "rival", active: true, confirmed: true },
      { id: "maybe", client_id: C, competitor_id: null, platform: "tiktok", handle: "acme.maybe", active: true, confirmed: false },
      { id: "off", client_id: C, competitor_id: null, platform: "facebook", handle: "acme.old", active: false, confirmed: true },
    ],
    social_posts: [
      { id: "p1", profile_id: "li", platform: "linkedin", post_key: "1", published_at: "2026-12-02T10:00:00Z", url: "https://linkedin.com/p/1", text: "We opened a new community", format: "image", paid: false, media_url: "https://img/1.jpg" },
      { id: "p2", profile_id: "li", platform: "linkedin", post_key: "2", published_at: "2026-12-05T10:00:00Z", url: "https://linkedin.com/p/2", text: "Hiring", format: "text", paid: false, media_url: null },
      { id: "p3", profile_id: "ig", platform: "instagram", post_key: "3", published_at: "2026-12-05T18:00:00Z", url: "https://instagram.com/p/3", text: "Reel", format: "video", paid: false, media_url: "https://img/3.jpg" },
      // The window before: compared with.
      { id: "p0", profile_id: "li", platform: "linkedin", post_key: "0", published_at: "2026-11-27T10:00:00Z", url: "https://linkedin.com/p/0", text: "Last week", format: "text", paid: false, media_url: null },
      { id: "px", profile_id: "rival", platform: "linkedin", post_key: "x", published_at: "2026-12-03T10:00:00Z", url: null, text: "Rival", format: "text", paid: false, media_url: null },
      { id: "pm", profile_id: "maybe", platform: "tiktok", post_key: "m", published_at: "2026-12-03T10:00:00Z", url: null, text: "?", format: "video", paid: false, media_url: null },
    ],
    social_post_metrics: [
      // An older read of p1 and its newest: the newest counts.
      { post_id: "p1", read_id: "r1", read_at: "2026-12-03T00:00:00Z", likes: 10, comments: 1, shares: 0, views: null, engagement: 11 },
      { post_id: "p1", read_id: "r2", read_at: "2026-12-08T00:00:00Z", likes: 40, comments: 4, shares: 2, views: null, engagement: 46 },
      { post_id: "p2", read_id: "r2", read_at: "2026-12-08T00:00:00Z", likes: 5, comments: 0, shares: 1, views: null, engagement: 6 },
      { post_id: "p3", read_id: "r2", read_at: "2026-12-08T00:00:00Z", likes: 20, comments: 2, shares: 0, views: 900, engagement: 22 },
      { post_id: "p0", read_id: "r2", read_at: "2026-12-08T00:00:00Z", likes: 30, comments: 3, shares: 0, views: null, engagement: 33 },
      { post_id: "px", read_id: "r2", read_at: "2026-12-08T00:00:00Z", likes: 999, comments: 0, shares: 0, views: null, engagement: 999 },
      { post_id: "pm", read_id: "r2", read_at: "2026-12-08T00:00:00Z", likes: 999, comments: 0, shares: 0, views: 999, engagement: 999 },
    ],
  });
}

const WINDOW = { start: "2026-12-01", end: "2026-12-07" };
const BEFORE = { start: "2026-11-24", end: "2026-11-30" };

describe("Analytics from the client's own public reads", () => {
  it("adds up the newest counts of the client's own confirmed pages, compares with the window before, and ranks posts by engagement", async () => {
    const out = (await publicAnalytics(world(), C, WINDOW, BEFORE))!;
    expect(out.source).toBe("public");
    expect(out.missing_measures).toEqual(["impressions", "post_link_clicks"]);
    expect(out.totals).toEqual({ impressions: 0, reactions: 65, post_link_clicks: 0, video_views: 900, comments: 6, shares: 3 });
    expect(out.previous_totals).toEqual({ impressions: 0, reactions: 30, post_link_clicks: 0, video_views: 0, comments: 3, shares: 0 });
    expect(out.changes.reactions).toEqual({ current: 65, previous: 30, absolute: 35, percent: 116.7 });
    expect(out.daily).toEqual([
      { date: "2026-12-02", impressions: 0, reactions: 40, post_link_clicks: 0, video_views: 0, comments: 4, shares: 2 },
      { date: "2026-12-05", impressions: 0, reactions: 25, post_link_clicks: 0, video_views: 900, comments: 2, shares: 1 },
    ]);
    expect(out.profiles).toEqual([
      { id: "li", name: "Acme", network: "linkedin_company" },
      { id: "ig", name: "acme.hq", network: "instagram" },
    ]);
    expect(out.by_profile.map((p) => [p.profile_id, p.reactions, p.previous?.reactions])).toEqual([["li", 45, 30], ["ig", 20, 0]]);
    expect(out.top_posts.map((p) => [p.permalink, p.reactions + p.comments + p.shares, p.network_type, p.thumbnail_url])).toEqual([
      ["https://linkedin.com/p/1", 46, "linkedin_company", "https://img/1.jpg"],
      ["https://instagram.com/p/3", 22, "instagram", "https://img/3.jpg"],
      ["https://linkedin.com/p/2", 6, "linkedin_company", null],
    ]);
    expect(out.top_posts_failed_networks).toEqual([]);
  });

  it("names views as missing when none of the pages is on a network that shows them, and skips the comparison when asked", async () => {
    const db = world();
    db.tables.social_profiles = db.tables.social_profiles.filter((p) => p.id !== "ig");
    const out = (await publicAnalytics(db, C, WINDOW, null))!;
    expect(out.missing_measures).toEqual(["impressions", "post_link_clicks", "video_views"]);
    expect(out.previous_totals).toBeNull();
    expect(out.changes).toEqual({});
    expect(out.by_profile[0].previous).toBeNull();
  });

  it("answers nothing for a client none of whose own pages has been read", async () => {
    const db = world();
    db.tables.social_profiles = db.tables.social_profiles.filter((p) => p.competitor_id || !p.confirmed || !p.active);
    expect(await publicAnalytics(db, C, WINDOW, BEFORE)).toBeNull();
  });
});
