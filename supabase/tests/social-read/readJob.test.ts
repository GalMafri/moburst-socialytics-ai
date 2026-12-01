// @vitest-environment node
// One public profile read as a social_read job: profile check, then posts,
// then stored rows; an unconfirmed profile is not read; a failed run is
// started again and then recorded as failed, never as "no posts"; no token
// means no read.
import { describe, expect, it } from "vitest";
import { ApifyTokenMissing, type ApifyClient, type ApifyRun } from "../../functions/_shared/apify/client";
import { emptyAnswer, engagementOf, FIRST_READ_DAYS, fullReadDone, runSocialRead, RUN_RETRIES, WEEKLY_READ_DAYS } from "../../functions/social-read/readJob";
import type { JobOutcome, ScheduledJob } from "../../functions/_shared/scheduled-jobs/types";
import { memDb } from "./memDb";

const NOW = new Date("2026-11-26T10:00:00.000Z");

function fakeApify(script: Record<string, { status: string; items: unknown[]; usd?: number }[]>) {
  const started: Array<{ actor: string; input: unknown }> = [];
  const runs = new Map<string, { status: string; items: unknown[]; usd?: number }>();
  const client: ApifyClient = {
    async startRun(actor, input) {
      started.push({ actor, input });
      const next = script[actor]?.shift() ?? { status: "SUCCEEDED", items: [] };
      const id = `run-${started.length}`;
      runs.set(id, next);
      return { id, status: "RUNNING", defaultDatasetId: `ds-${id}` } as ApifyRun;
    },
    async getRun(id) {
      const r = runs.get(id)!;
      return { id, status: r.status, defaultDatasetId: `ds-${id}`, usageTotalUsd: r.usd ?? 0.01 } as ApifyRun;
    },
    async datasetPage() { return []; },
    async datasetItems(ds) { return runs.get(ds.replace(/^ds-/, ""))!.items; },
  };
  return { client, started };
}

function setup(profile: Record<string, unknown> = {}, extra: Record<string, Record<string, unknown>[]> = {}) {
  return memDb({
    clients: [{ id: "c1", name: "Client", website_url: "https://client.com" }],
    competitors: [{ id: "k1", name: "Brand Co", website_url: "https://brand.com" }],
    competitor_handles: [{ competitor_id: "k1", platform: "instagram", handle: "brand", detection_confidence: 0.95, source: "auto" }],
    social_profiles: [{ id: "p1", client_id: "c1", competitor_id: "k1", platform: "instagram", handle: "brand", url: "https://www.instagram.com/brand/", handle_source: "auto", active: true, confirmed: null, ...profile }],
    ...extra,
  });
}

const job = (payload: Record<string, unknown>, id = "j1"): ScheduledJob => ({ id, kind: "social_read", client_id: "c1", payload, attempts: 1, max_attempts: 3 } as unknown as ScheduledJob);

/** Runs the job, feeding each outcome's payload back in, until it ends. */
async function drive(db: unknown, apify: ApifyClient, now = NOW) {
  let payload: Record<string, unknown> = { profile_id: "p1" };
  const outcomes: JobOutcome[] = [];
  for (let i = 0; i < 12; i++) {
    const out = await runSocialRead(db, job(payload), { now: () => new Date(now.getTime() + i * 3 * 60_000), apify: () => apify });
    outcomes.push(out);
    if (out.status !== "queued") break;
    payload = out.payload as Record<string, unknown>;
  }
  return outcomes;
}

const profileItem = { username: "brand", fullName: "Brand Co", externalUrl: "https://brand.com", followersCount: 1500 };
const post = (id: string, at: string, likes = 10) => ({ id, type: "Image", url: `https://www.instagram.com/p/${id}/`, likesCount: likes, commentsCount: 2, timestamp: at, ownerUsername: "brand" });

describe("runSocialRead", () => {
  it("checks the profile, reads 90 days of posts on the first read and stores them", async () => {
    const m = setup();
    const { client, started } = fakeApify({
      "apify~instagram-profile-scraper": [{ status: "SUCCEEDED", items: [profileItem], usd: 0.002 }],
      "apify~instagram-post-scraper": [{ status: "SUCCEEDED", items: [post("a", "2026-11-20T10:00:00.000Z"), post("b", "2026-10-01T10:00:00.000Z", -1), post("old", "2026-08-01T10:00:00.000Z")], usd: 0.004 }],
    });
    const outcomes = await drive(m.db, client);
    expect(outcomes.map((o) => o.status)).toEqual(["queued", "queued", "queued", "done"]);
    expect(outcomes.slice(0, 3).every((o) => o.deferred)).toBe(true);
    expect(started.map((s) => s.actor)).toEqual(["apify~instagram-profile-scraper", "apify~instagram-post-scraper", "apify~instagram-reel-scraper"]);
    expect(started[2].input).toMatchObject({ username: ["brand"], resultsLimit: 150 });
    const since = new Date(NOW.getTime() - FIRST_READ_DAYS * 86_400_000).toISOString().slice(0, 10);
    expect(started[1].input).toMatchObject({ onlyPostsNewerThan: since, resultsLimit: 150 });
    expect(m.rows("social_posts").map((p) => p.post_key).sort()).toEqual(["a", "b"]);
    expect(m.rows("social_post_metrics").map((x) => x.engagement).sort()).toEqual([12, null]);
    const read = m.rows("social_reads")[0];
    expect(read).toMatchObject({ status: "done", reason: null, posts: 2, followers: 1500, usd: 0.016 });
    expect(m.rows("social_profiles")[0]).toMatchObject({ confirmed: true, confirmed_reason: "links_brand_site", followers: 1500, last_read_status: "done", display_name: "Brand Co" });
    expect(m.rows("social_profile_snapshots")).toEqual([expect.objectContaining({ profile_id: "p1", day: "2026-11-26", followers: 1500 })]);
  });

  it("reads 14 days once the profile has a read, and adds a second counts row to a post read before", async () => {
    const m = setup({ confirmed: true }, { social_reads: [{ id: "r0", profile_id: "p1", client_id: "c1", status: "done", runs: [{ stage: "reels" }] }] });
    const { client, started } = fakeApify({
      "apify~instagram-profile-scraper": [{ status: "SUCCEEDED", items: [profileItem] }, { status: "SUCCEEDED", items: [profileItem] }],
      "apify~instagram-post-scraper": [{ status: "SUCCEEDED", items: [post("a", "2026-11-20T10:00:00.000Z", 10)] }, { status: "SUCCEEDED", items: [post("a", "2026-11-20T10:00:00.000Z", 30)] }],
    });
    await drive(m.db, client);
    await drive(m.db, client, new Date(NOW.getTime() + 7 * 86_400_000));
    const since = new Date(NOW.getTime() - WEEKLY_READ_DAYS * 86_400_000).toISOString().slice(0, 10);
    expect(started[1].input).toMatchObject({ onlyPostsNewerThan: since, resultsLimit: 60 });
    expect(m.rows("social_posts")).toHaveLength(1);
    expect(m.rows("social_post_metrics").map((x) => x.likes)).toEqual([10, 30]);
  });

  it("does not read an unconfirmed profile, and says why", async () => {
    const m = setup({}, { competitor_handles: [{ competitor_id: "k1", platform: "instagram", handle: "brand", detection_confidence: 0.6, source: "auto" }] });
    const { client, started } = fakeApify({ "apify~instagram-profile-scraper": [{ status: "SUCCEEDED", items: [{ ...profileItem, externalUrl: "https://elsewhere.com" }] }] });
    const outcomes = await drive(m.db, client);
    expect(outcomes.at(-1)).toMatchObject({ status: "done", result: { confirmed: false, reason: "no_link_to_brand" } });
    expect(started).toHaveLength(1);
    expect(m.rows("social_reads")[0]).toMatchObject({ status: "not_confirmed", reason: "no_link_to_brand" });
    expect(m.rows("social_profiles")[0]).toMatchObject({ confirmed: false, confirmed_reason: "no_link_to_brand", last_read_status: "not_confirmed" });
    expect(m.rows("social_posts")).toHaveLength(0);
  });

  it("starts a failed run again, then records the read as failed, never as no posts", async () => {
    const m = setup({ confirmed: true, handle_source: "manual" });
    const failed = { status: "FAILED", items: [] };
    const { client, started } = fakeApify({
      "apify~instagram-profile-scraper": [{ status: "SUCCEEDED", items: [profileItem] }],
      "apify~instagram-post-scraper": Array.from({ length: RUN_RETRIES + 1 }, () => ({ ...failed })),
    });
    const outcomes = await drive(m.db, client);
    expect(started.filter((s) => s.actor === "apify~instagram-post-scraper")).toHaveLength(RUN_RETRIES + 1);
    expect(outcomes.at(-1)).toMatchObject({ status: "done", result: { failed: "posts_run_failed" } });
    expect(m.rows("social_reads")[0]).toMatchObject({ status: "failed", reason: "posts_run_failed", posts: null });
    expect(m.rows("social_profiles")[0]).toMatchObject({ last_read_status: "failed" });
  });

  it("takes a profile still missing after the retries as not there", async () => {
    const m = setup();
    const { client } = fakeApify({ "apify~instagram-profile-scraper": Array.from({ length: RUN_RETRIES + 1 }, () => ({ status: "SUCCEEDED", items: [{ error: "not_found" }] })) });
    const outcomes = await drive(m.db, client);
    expect(outcomes.at(-1)).toMatchObject({ status: "done", result: { confirmed: false, reason: "profile_not_found" } });
  });

  it("skips the read without an Apify token, with nothing started", async () => {
    const m = setup();
    const out = await runSocialRead(m.db, job({ profile_id: "p1" }), { now: () => NOW, apify: () => { throw new ApifyTokenMissing(); } });
    expect(out).toMatchObject({ status: "skipped", reason: "no_apify_token" });
    expect(m.rows("social_reads")).toHaveLength(0);
  });

  it("skips a profile no longer read", async () => {
    const m = setup({ active: false });
    const { client, started } = fakeApify({});
    expect((await runSocialRead(m.db, job({ profile_id: "p1" }), { now: () => NOW, apify: () => client })).status).toBe("skipped");
    expect(started).toHaveLength(0);
  });

  it("engagement is unknown when likes are hidden", () => {
    expect(engagementOf({ likes: null, comments: 4, shares: null })).toBeNull();
    expect(engagementOf({ likes: 3, comments: 4, shares: null })).toBe(7);
  });
  it("reads the reels tab after the posts: a reel only there is stored, a post in both once", async () => {
    const m = setup({ confirmed: true, handle_source: "manual" });
    const reel = (id: string, at: string, likes: number) => ({ ...post(id, at, likes), type: "Video", productType: "clips", url: `https://www.instagram.com/reel/${id}/`, videoPlayCount: 900 });
    const { client } = fakeApify({
      "apify~instagram-profile-scraper": [{ status: "SUCCEEDED", items: [profileItem] }],
      "apify~instagram-post-scraper": [{ status: "SUCCEEDED", items: [post("a", "2026-11-20T10:00:00.000Z"), reel("r1", "2026-11-21T10:00:00.000Z", 40)] }],
      "apify~instagram-reel-scraper": [{ status: "SUCCEEDED", items: [reel("r1", "2026-11-21T10:00:00.000Z", 45), reel("r2", "2026-11-22T10:00:00.000Z", 70), { ...reel("x", "2026-11-22T10:00:00.000Z", 5), ownerUsername: "someone_else" }] }],
    });
    const outcomes = await drive(m.db, client);
    expect(outcomes.at(-1)).toMatchObject({ status: "done", result: { posts: 3 } });
    expect(m.rows("social_posts").map((p) => p.post_key).sort()).toEqual(["a", "r1", "r2"]);
    expect(m.rows("social_posts").find((p) => p.post_key === "r2")).toMatchObject({ format: "reel", url: "https://www.instagram.com/reel/r2/" });
    expect(m.rows("social_reads")[0]).toMatchObject({ status: "done", posts: 3 });
  });

  it("starts a failed reels run again, then records the read as failed with the posts kept", async () => {
    const m = setup({ confirmed: true, handle_source: "manual" });
    const { client, started } = fakeApify({
      "apify~instagram-profile-scraper": [{ status: "SUCCEEDED", items: [profileItem] }],
      "apify~instagram-post-scraper": [{ status: "SUCCEEDED", items: [post("a", "2026-11-20T10:00:00.000Z")] }],
      "apify~instagram-reel-scraper": Array.from({ length: RUN_RETRIES + 1 }, () => ({ status: "FAILED", items: [] })),
    });
    const outcomes = await drive(m.db, client);
    expect(started.filter((s) => s.actor === "apify~instagram-reel-scraper")).toHaveLength(RUN_RETRIES + 1);
    expect(outcomes.at(-1)).toMatchObject({ status: "done", result: { failed: "reels_run_failed" } });
    expect(m.rows("social_reads")[0]).toMatchObject({ status: "failed", reason: "reels_run_failed" });
    expect(m.rows("social_posts").map((p) => p.post_key)).toEqual(["a"]);
  });

  it("marks a read whose run brought back as many posts as it asked for", async () => {
    const m = setup({ confirmed: true, handle_source: "manual" }, { social_reads: [{ id: "r0", profile_id: "p1", client_id: "c1", status: "done", runs: [{ stage: "reels" }] }] });
    const many = Array.from({ length: 60 }, (_, i) => post(`p${i}`, new Date(NOW.getTime() - (i + 1) * 3_600_000).toISOString()));
    const { client } = fakeApify({
      "apify~instagram-profile-scraper": [{ status: "SUCCEEDED", items: [profileItem] }],
      "apify~instagram-post-scraper": [{ status: "SUCCEEDED", items: many }],
      "apify~instagram-reel-scraper": [{ status: "SUCCEEDED", items: [{ ...post("extra", "2026-11-25T10:00:00.000Z"), type: "Video", productType: "clips" }] }],
    });
    await drive(m.db, client);
    expect(m.rows("social_reads").find((r) => r.id !== "r0")).toMatchObject({ status: "done", reason: "post_cap", posts: 61 });
  });
  it("reads an Instagram profile over 90 days once more when its earlier reads never ran the reels tab", async () => {
    const m = setup({ confirmed: true, handle_source: "manual" }, { social_reads: [{ id: "r0", profile_id: "p1", client_id: "c1", status: "done", runs: [{ stage: "profile" }, { stage: "posts" }] }] });
    const { client, started } = fakeApify({ "apify~instagram-profile-scraper": [{ status: "SUCCEEDED", items: [profileItem] }] });
    await drive(m.db, client);
    const since = new Date(NOW.getTime() - FIRST_READ_DAYS * 86_400_000).toISOString().slice(0, 10);
    expect(started.map((x) => x.actor)).toEqual(["apify~instagram-profile-scraper", "apify~instagram-post-scraper", "apify~instagram-reel-scraper"]);
    expect(started[1].input).toMatchObject({ onlyPostsNewerThan: since, resultsLimit: 150 });
    expect(started[2].input).toMatchObject({ onlyPostsNewerThan: since, resultsLimit: 150 });
  });

  it("fullReadDone: any done read on a platform with no reels run; a read that ran the reels tab on Instagram", () => {
    expect(fullReadDone("tiktok", [{ runs: [{ stage: "posts" }] }])).toBe(true);
    expect(fullReadDone("tiktok", [])).toBe(false);
    expect(fullReadDone("instagram", [{ runs: [{ stage: "posts" }] }, { runs: null }])).toBe(false);
    expect(fullReadDone("instagram", [{ runs: [{ stage: "posts" }] }, { runs: [{ stage: "reels" }] }])).toBe(true);
  });
  it("fails a read whose posts run answered only with an error, after its retries, and stores no week of posts (European Wax Center, 1 Dec 2026)", async () => {
    const m = setup({ confirmed: true, handle_source: "sprout" });
    const notAvailable = { status: "SUCCEEDED", items: [{ url: "https://www.instagram.com/brand", error: "not_available", errorDescription: "This content isn't available" }] };
    const { client, started } = fakeApify({
      "apify~instagram-profile-scraper": [{ status: "SUCCEEDED", items: [profileItem] }],
      "apify~instagram-post-scraper": Array.from({ length: RUN_RETRIES + 1 }, () => ({ ...notAvailable })),
    });
    const outcomes = await drive(m.db, client);
    expect(started.filter((s) => s.actor === "apify~instagram-post-scraper")).toHaveLength(RUN_RETRIES + 1);
    expect(started.map((s) => s.actor)).not.toContain("apify~instagram-reel-scraper");
    expect(outcomes.at(-1)).toMatchObject({ status: "done", result: { failed: "posts_run_unavailable" } });
    expect(m.rows("social_reads")[0]).toMatchObject({ status: "failed", reason: "posts_run_unavailable", posts: null });
    expect(m.rows("social_profiles")[0]).toMatchObject({ last_read_status: "failed" });
    expect(m.rows("social_posts")).toHaveLength(0);
  });

  it("fails an empty posts answer when the profile's own record shows a post inside the window", async () => {
    const m = setup({ confirmed: true, handle_source: "manual" });
    const empty = { status: "SUCCEEDED", items: [{ error: "no_items", errorDescription: "Empty or private data for provided input" }] };
    const { client } = fakeApify({
      "apify~instagram-profile-scraper": [{ status: "SUCCEEDED", items: [{ ...profileItem, latestPosts: [{ timestamp: "2026-11-24T10:00:00.000Z" }] }] }],
      "apify~instagram-post-scraper": Array.from({ length: RUN_RETRIES + 1 }, () => ({ ...empty })),
    });
    const outcomes = await drive(m.db, client);
    expect(outcomes.at(-1)).toMatchObject({ status: "done", result: { failed: "posts_run_empty" } });
    expect(m.rows("social_reads")[0]).toMatchObject({ status: "failed", reason: "posts_run_empty" });
  });

  it("takes an empty answer as an empty window when the profile has not posted in it, and a reels answer with none as no reels", async () => {
    const m = setup({ confirmed: true, handle_source: "manual" });
    const empty = { status: "SUCCEEDED", items: [{ error: "no_items" }] };
    const { client, started } = fakeApify({
      "apify~instagram-profile-scraper": [{ status: "SUCCEEDED", items: [{ ...profileItem, latestPosts: [{ timestamp: "2026-06-01T10:00:00.000Z" }] }] }],
      "apify~instagram-post-scraper": [{ ...empty }],
      "apify~instagram-reel-scraper": [{ ...empty }],
    });
    const outcomes = await drive(m.db, client);
    expect(started).toHaveLength(3);
    expect(outcomes.at(-1)).toMatchObject({ status: "done", result: { posts: 0 } });
    expect(m.rows("social_reads")[0]).toMatchObject({ status: "done", posts: 0 });
  });

  it("emptyAnswer: an error other than no_items is unavailable; no_items is empty only against a recent post in the record, and never on the reels run", () => {
    const state = (stage: "posts" | "reels", latestPostAt: string | null) => ({ stage, window: { start: "2026-11-16", end: "2026-11-30", max: 60 }, record: { found: true, private: false, page: true, name: null, links: [], bio: "", followers: 1, latestPostAt } });
    expect(emptyAnswer(["not_available"], state("posts", null))).toBe("UNAVAILABLE");
    expect(emptyAnswer(["not_available"], state("reels", null))).toBe("UNAVAILABLE");
    expect(emptyAnswer(["no_items"], state("posts", "2026-11-20T00:00:00Z"))).toBe("EMPTY");
    expect(emptyAnswer(["no_items"], state("posts", "2026-11-01T00:00:00Z"))).toBeNull();
    expect(emptyAnswer(["no_items"], state("reels", "2026-11-20T00:00:00Z"))).toBeNull();
    // No row at all while the record shows a recent post is no empty window either.
    expect(emptyAnswer([], state("posts", "2026-11-20T00:00:00Z"))).toBe("EMPTY");
    expect(emptyAnswer([], state("posts", null))).toBeNull();
  });
});
