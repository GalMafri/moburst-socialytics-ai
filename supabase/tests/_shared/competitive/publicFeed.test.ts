// @vitest-environment node
// The competitor feed, built from Socialytics' own public profile reads (plan
// of 25 Nov 2026, step 3; every set since 1 Dec 2026, when RivalIQ was taken
// out): the week's posts of the confirmed profiles, in the feed's stored
// shape; the weekly job waits for the week's reads; the topic pass and its
// retry; the strategy keeps its own 90-day read for those companies.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../../support/lifecycleFakeDb";

vi.mock("../../../functions/_shared/competitive/ownedSource", () => ({
  collectOwnedCompetitive: vi.fn(async () => ({ profiles: [], coverage: "not_connected", metrics: null, posts: [] })),
  mergeOwnedCompetitivePosts: vi.fn((posts: unknown[]) => posts),
}));

const { refreshCompetitorFeed, refreshCompetitorFeedOnDemand, NO_COMPETITOR_SET } = await import("../../../functions/_shared/competitive/refreshFeed");
const { feedPostOf, PUBLIC_LANDSCAPE, clientCompanyKey, readsPublicly } = await import("../../../functions/_shared/competitive/publicFeed");
const { bindRefreshFeed, runFeedJob, FEED_RETRY_MINUTES, READS_PENDING, TOPICS_NOT_DETECTED } = await import("../../../functions/run-scheduled-jobs/feed");
const { feedPosts } = await import("../../../functions/_shared/strategy/publicRead");
const { collectOwnedCompetitive } = await import("../../../functions/_shared/competitive/ownedSource");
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

const ENV = { by: { actor: "schedule" as const } };

beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); });
afterEach(() => { vi.useRealTimers(); });

describe("the feed of a set Socialytics reads itself", () => {
  it("is built from the week's posts of the confirmed profiles, in the feed's stored shape", async () => {
    const d = db();
    const r = await refreshCompetitorFeed(d, C, ENV);
    expect(r).toMatchObject({ landscape_id: PUBLIC_LANDSCAPE, window: { start: "2026-11-23", end: "2026-11-29" }, posts: 2 });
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

describe("a client with no confirmed competitors", () => {
  it("has no feed: the refresh says so with its code, and the feed job skips it as setup still to do", async () => {
    const d = db({ competitor_sets: [] });
    await expect(refreshCompetitorFeed(d, C, ENV)).rejects.toMatchObject({ status: 422, code: NO_COMPETITOR_SET });
    const job = { id: "f", kind: "feed_refresh", client_id: C, attempts: 1, max_attempts: 3, payload: null } as unknown as ScheduledJob;
    expect(await runFeedJob(job, { now: () => NOW, refreshFeed: bindRefreshFeed(d) })).toMatchObject({ status: "skipped", result: { code: NO_COMPETITOR_SET } });
  });
});

describe("the topic pass of a feed refresh", () => {
  // The paying desk has the model's key (a stubbed function secret).
  beforeEach(() => vi.stubGlobal("Deno", { env: { get: (n: string) => (n === "ANTHROPIC_API_KEY" ? "model-key" : undefined) } }));
  afterEach(() => vi.unstubAllGlobals());
  const topicReply = JSON.stringify({ topics: [{ key: "", topic: "Holiday menus", summary: "Two companies posted holiday menus.", companies: ["Toast", "Olo"], platforms: ["instagram"], post_urls: ["https://www.instagram.com/p/A1/"], confidence: 0.8 }] });
  /** The model: answers with the given status and text; nothing else is fetched. */
  const model = (status: number, text = "") => vi.stubGlobal("fetch", vi.fn(async () => new Response(status === 200 ? JSON.stringify({ content: [{ type: "text", text }] }) : "model down", { status })));
  const feedJob = (attempts: number, payload: Record<string, unknown> | null = null) => ({ id: "f", kind: "feed_refresh", client_id: C, attempts, max_attempts: 3, payload } as unknown as ScheduledJob);
  const run = (d: ReturnType<typeof db>, attempts: number, payload?: Record<string, unknown> | null) => runFeedJob(feedJob(attempts, payload ?? null), { now: () => NOW, refreshFeed: bindRefreshFeed(d) });

  it("a model that answers 500 ends the job queued with the topics reason and the saved snapshot, and failed on its last attempt", async () => {
    model(500);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const d = db();
    const first = await run(d, 1);
    expect(first).toMatchObject({ status: "queued", reason: TOPICS_NOT_DETECTED, available_at: new Date(NOW.getTime() + FEED_RETRY_MINUTES * 60_000).toISOString() });
    const snapshotId = d.tables.rivaliq_snapshots[0].id;
    expect(first.payload).toEqual({ topics_snapshot_id: snapshotId });
    expect(d.tables.competitive_alerts).toEqual([]);
    expect(await run(d, 3)).toMatchObject({ status: "failed", reason: TOPICS_NOT_DETECTED });
  });

  it("an unreadable model reply is the same: queued, not done; a reply with no shared topic is done with none", async () => {
    model(200, "I could not find any topics.");
    expect(await run(db(), 1)).toMatchObject({ status: "queued", reason: TOPICS_NOT_DETECTED });
    model(200, JSON.stringify({ topics: [] }));
    expect(await run(db(), 1)).toMatchObject({ status: "done", result: { alerts: 0 } });
  });

  it("the retry runs the topic pass on the saved snapshot only: nothing is collected again, and the topics are saved", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    model(500);
    const d = db();
    const first = await run(d, 1);
    vi.mocked(collectOwnedCompetitive).mockClear();
    model(200, topicReply);
    const retry = await run(d, 2, first.payload as Record<string, unknown>);
    expect(retry).toMatchObject({ status: "done", result: { alerts: 1, posts: 2 } });
    expect(d.tables.rivaliq_snapshots).toHaveLength(1);
    expect(collectOwnedCompetitive).not.toHaveBeenCalled();
    expect(d.tables.competitive_alerts[0]).toMatchObject({ client_id: C, topic: "Holiday menus" });
  });

  it("a person's refresh whose topic pass failed answers with the saved feed and queues the feed job on that snapshot", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    model(500);
    const d = db();
    const answer = await refreshCompetitorFeedOnDemand(d, C, { by: { actor: "user" as const, userId: "u" } });
    expect(answer).toMatchObject({ posts: 2, topics_not_detected: true });
    expect(d.tables.scheduled_jobs).toHaveLength(1);
    expect(d.tables.scheduled_jobs[0]).toMatchObject({ kind: "feed_refresh", client_id: C, payload: { topics_snapshot_id: d.tables.rivaliq_snapshots[0].id } });
  });
});
