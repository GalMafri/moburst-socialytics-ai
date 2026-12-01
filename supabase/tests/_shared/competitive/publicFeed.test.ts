// @vitest-environment node
// The competitor feed of a set no RivalIQ landscape is linked to, built from
// Socialytics' own public profile reads (plan of 25 Nov 2026, step 3): the
// week's posts of the confirmed profiles, in the RivalIQ feed's shape, with
// no RivalIQ call; the weekly job waits for the week's reads; the strategy
// keeps its own 90-day read for those companies.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../support/lifecycleFakeDb";

vi.mock("../../../functions/_shared/competitive/rivaliqFetch", () => ({
  rivalIqFetch: vi.fn(async () => { throw new Error("RivalIQ must not be called for a set Socialytics reads itself"); }),
}));
vi.mock("../../../functions/_shared/competitive/ownedSource", () => ({
  collectOwnedCompetitive: vi.fn(async () => ({ profiles: [], coverage: "not_connected", metrics: null, posts: [] })),
  mergeOwnedCompetitivePosts: vi.fn((posts: unknown[]) => posts),
}));

const { refreshCompetitorFeed } = await import("../../../functions/_shared/competitive/refreshFeed");
const { feedPostOf, PUBLIC_LANDSCAPE, clientCompanyKey, readsPublicly } = await import("../../../functions/_shared/competitive/publicFeed");
const { runFeedJob, READS_PENDING } = await import("../../../functions/run-scheduled-jobs/feed");
const { feedPosts } = await import("../../../functions/_shared/strategy/publicRead");
const { rivalIqFetch } = await import("../../../functions/_shared/competitive/rivaliqFetch");
import type { ScheduledJob } from "../../../functions/_shared/scheduled-jobs/types";

const C = "c1";
const NOW = new Date("2026-11-30T06:00:00Z"); // the window is 23 to 29 Nov

function db(extra: Record<string, Array<Record<string, unknown>>> = {}) {
  return fakeDb({
    clients: [{ id: C, name: "Olo", website_url: "https://olo.com", harvested_design_references: [] }],
    competitor_sets: [{ id: "set-1", client_id: C, status: "confirmed", rivaliq_landscape_id: null, confirmed_at: "2026-11-01T00:00:00Z" }],
    competitors: [{ id: "k1", set_id: "set-1", name: "Toast", is_selected: true }],
    social_profiles: [
      { id: "p1", client_id: C, competitor_id: "k1", platform: "instagram", handle: "toasttab", followers: 9000, active: true, confirmed: true },
      { id: "p2", client_id: C, competitor_id: null, platform: "linkedin", handle: "olo", followers: 500, active: true, confirmed: true },
      { id: "p3", client_id: C, competitor_id: "k1", platform: "tiktok", handle: "nottoast", followers: 10, active: true, confirmed: false },
    ],
    social_posts: [
      { id: "s1", profile_id: "p1", platform: "instagram", post_key: "A1", published_at: "2026-11-25T10:00:00Z", url: "https://www.instagram.com/p/A1/", text: "Holiday menu", format: "carousel", paid: false, media_url: "https://img/a1.jpg" },
      { id: "s2", profile_id: "p1", platform: "instagram", post_key: "OLD", published_at: "2026-11-10T10:00:00Z", url: null, text: "old", format: "image", paid: null, media_url: null },
      { id: "s3", profile_id: "p2", platform: "linkedin", post_key: "L1", published_at: "2026-11-29T23:30:00Z", url: "https://www.linkedin.com/posts/l1", text: "We are hiring", format: "text", paid: null, media_url: null },
      { id: "s4", profile_id: "p3", platform: "tiktok", post_key: "T1", published_at: "2026-11-26T10:00:00Z", url: null, text: "not theirs", format: "short_video", paid: null, media_url: null },
    ],
    social_post_metrics: [
      { post_id: "s1", read_id: "r0", read_at: "2026-11-29T07:00:00Z", likes: 40, comments: 2, shares: null, views: null, engagement: 42 },
      { post_id: "s1", read_id: "r1", read_at: "2026-11-30T03:10:00Z", likes: 90, comments: 5, shares: null, views: null, engagement: 95 },
      { post_id: "s3", read_id: "r1", read_at: "2026-11-30T03:10:00Z", likes: null, comments: 1, shares: 0, views: null, engagement: null },
    ],
    scheduled_jobs: [],
    rivaliq_snapshots: [],
    competitive_alerts: [],
    client_lifecycle_steps: [],
    ...extra,
  });
}

const ENV = { rivaliqKey: undefined, secret: null, by: { actor: "schedule" as const } };

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); });

describe("the feed of a set Socialytics reads itself", () => {
  it("is built from the week's posts of the confirmed profiles, in the RivalIQ feed's shape, with no RivalIQ call", async () => {
    const d = db();
    const r = await refreshCompetitorFeed(d, C, ENV);
    expect(r).toMatchObject({ landscape_id: PUBLIC_LANDSCAPE, window: { start: "2026-11-23", end: "2026-11-29" }, posts: 2 });
    expect(rivalIqFetch).not.toHaveBeenCalled();
    const snap = d.tables.rivaliq_snapshots[0];
    expect(snap).toMatchObject({ client_id: C, landscape_id: "public", endpoint: "feed" });
    expect(snap.payload).toMatchObject({ source: "public", client_company_id: clientCompanyKey(C), window: { start: "2026-11-23", end: "2026-11-29" } });
    const posts = snap.payload.socialPosts as Array<Record<string, unknown>>;
    expect(posts.map((p) => p.postId).sort()).toEqual(["instagram:A1", "linkedin:L1"]);
    // The newest read's counts; a hidden like count stays unknown.
    expect(posts.find((p) => p.postId === "instagram:A1")).toMatchObject({ companyId: "k1", companyName: "Toast", channel: "instagram", engagementTotal: 95, presenceReach: 9000, imageLarge: "https://img/a1.jpg", type: "carousel" });
    expect(posts.find((p) => p.postId === "linkedin:L1")).toMatchObject({ companyId: clientCompanyKey(C), companyName: "Olo", engagementTotal: null });
  });

  it("waits for the week's reads in the weekly job, and builds from what is read for a person", async () => {
    const pending = { scheduled_jobs: [{ id: "j", client_id: C, kind: "social_read", status: "queued" }] };
    const d = db(pending);
    expect(await refreshCompetitorFeed(d, C, ENV)).toMatchObject({ reads_pending: true, posts: 0 });
    expect(d.tables.rivaliq_snapshots).toHaveLength(0);
    const p = db(pending);
    expect(await refreshCompetitorFeed(p, C, { ...ENV, by: { actor: "user" as const, userId: "u" } })).toMatchObject({ posts: 2 });
  });

  it("the feed job asks again later while the reads run, without counting an attempt", async () => {
    const job = { id: "f", kind: "feed_refresh", client_id: C, attempts: 1, max_attempts: 3, payload: null } as unknown as ScheduledJob;
    const out = await runFeedJob(job, { now: () => NOW, refreshFeed: async () => ({ reads_pending: true }) });
    expect(out).toMatchObject({ status: "queued", reason: READS_PENDING, deferred: true });
    expect(Date.parse(out.available_at!)).toBe(NOW.getTime() + 15 * 60_000);
  });

  it("every set is read publicly, a set linked to a RivalIQ landscape too (1 Dec 2026)", () => {
    expect(readsPublicly({ rivaliq_landscape_id: "587615" })).toBe(true);
    expect(readsPublicly({ rivaliq_landscape_id: null, tracking_check: { code: "ok", found_landscape_id: "587615" } })).toBe(true);
    expect(readsPublicly({ rivaliq_landscape_id: " " })).toBe(true);
    expect(readsPublicly(null)).toBe(false);
  });

  it("feedPostOf keeps TikTok views where the readers look for them", () => {
    const post = feedPostOf(
      { id: "s", profile_id: "p", platform: "tiktok", post_key: "9", published_at: "2026-11-25T00:00:00Z", url: null, text: "", format: "short_video", paid: true, media_url: null },
      { id: "p", competitor_id: "k", platform: "tiktok", handle: "x", followers: 3 }, { id: "k", name: "X" },
      { likes: 1, comments: 1, shares: 1, views: 400, engagement: 3 },
    );
    expect(post).toMatchObject({ tiktokViews: 400, paid: true, engagementTotal: 3 });
  });

  it("the strategy keeps its own 90-day read for companies in a feed built from the reads", () => {
    const snaps = [{ payload: { source: "public", client_company_id: "client:c1", socialPosts: [{ postId: "x", companyId: "k1", companyName: "Toast", channel: "instagram", publishedAt: "2026-11-25T00:00:00Z" }] } }];
    expect(feedPosts(snaps, "Olo", "2026-09-01")).toEqual([]);
  });
});

describe("publicReadsReady", () => {
  const ready = async (rows: Array<Record<string, unknown>>) => {
    const { publicReadsReady } = await import("../../../functions/_shared/competitive/publicFeed");
    return publicReadsReady(fakeDb({ social_profiles: rows.map((r, i) => ({ id: `p${i}`, client_id: "c", active: true, ...r })) }), "c");
  };
  it("waits until one of the client's own profiles is read and every active profile has had its first read", async () => {
    expect(await ready([{ competitor_id: "k", confirmed: true, last_read_status: "done" }])).toBe(false);
    expect(await ready([{ competitor_id: null, confirmed: true, last_read_status: "done" }, { competitor_id: "k", confirmed: null, last_read_status: null }])).toBe(false);
    expect(await ready([{ competitor_id: null, confirmed: true, last_read_status: "done" }, { competitor_id: "k", confirmed: false, last_read_status: "not_confirmed" }, { competitor_id: "k", confirmed: true, last_read_status: "failed" }])).toBe(true);
    expect(await ready([{ competitor_id: null, confirmed: true, last_read_status: "done", active: false }, { competitor_id: null, confirmed: true, last_read_status: "done" }])).toBe(true);
  });
});
