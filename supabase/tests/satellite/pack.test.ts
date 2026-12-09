// @vitest-environment node
// A Satellite week's designs (spec 2026-12-09-satellite-publisher-design.md, section 4): one design request per post
// through design-request's create, acting as the person who linked the site, at most 6 a run; then a check every
// 10 minutes until no request is preparing (up to 3 hours after the job was queued); then one week.ready callback.
import { describe, expect, it, vi } from "vitest";
import { isVideoPost, NOT_SET_UP, PAUSED, runSatellitePack, type PackDeps } from "../../functions/satellite/pack.ts";
import { designKind } from "../../functions/design-request/design/weekRules.ts";
import { copyHash } from "../../functions/_shared/satellite/status.ts";
import { SPEND_OFF } from "../../functions/_shared/satellite/spend.ts";
import { eqs, fakeDb, op, type FakeCall } from "../support/dbFake";
import type { ScheduledJob } from "../../functions/_shared/scheduled-jobs/types.ts";

const CLIENT = "00000000-0000-4000-8000-0000000000aa";
const LINKER = "00000000-0000-4000-8000-0000000000bb";
const PLAN = "00000000-0000-4000-8000-0000000000cc";
const NOW = new Date("2026-12-09T08:00:00Z");
const job = (created_at = "2026-12-09T07:30:00Z", attempts = 1) =>
  ({ id: "job-pack-1", kind: "satellite_pack", client_id: CLIENT, payload: { plan_id: PLAN }, attempts, max_attempts: 3, created_at }) as unknown as ScheduledJob;
/** The job on its last attempt: the worker's lease has counted it (attempts >= max_attempts). */
const lastTry = () => job(undefined, 3);
type Answer = { ok: boolean; status: number; data: unknown; text: string };
const BUSY: Answer = { ok: false, status: 503, data: { error: "Busy." }, text: "{\"error\":\"Busy.\"}" };

const post = (n: number) => ({ id: `p-${n}`, post_key: `post:p-${n}`, platform: n % 2 ? "Facebook" : "LinkedIn", format: n % 3 ? "image" : "carousel", copy: `Copy ${n}` });

interface World {
  spend?: string;
  site?: Record<string, unknown>;
  posts?: ReturnType<typeof post>[];
  /** design_requests rows: one per started post unless the test says otherwise. */
  requests?: Array<{ calendar_post_key: string; status: string }>;
  plan?: Record<string, unknown>;
  /** Selected iterations: the post key and its media. */
  iterations?: Array<{ calendar_post_key: string; media_urls: string[] | null }>;
  /** What design-request answers a create with: one answer, or one per call (counted from 1). */
  answer?: Answer | ((n: number) => Answer | undefined);
  /** The week's posts cannot be read. */
  postsFail?: boolean;
  /** The week's designs cannot be read. */
  iterationsFail?: boolean;
  reviews?: unknown[];
  results?: unknown[];
}

function world(w: World = {}) {
  const posts = w.posts ?? [1, 2, 3].map(post);
  const requests = [...(w.requests ?? [])];
  const site = {
    site_id: 24, paused: false, review_required: true, callback_url: "https://satellites.example.com/hooks/socialytics", callback_key_hash: "hash-abc",
    linked_by: LINKER, clients: { archived_at: null }, ...w.site,
  };
  const { db, calls } = fakeDb((call: FakeCall) => {
    if (call.table === "app_settings") return { data: { value: w.spend ?? "true" } };
    if (call.table === "satellite_sites") return { data: site };
    if (call.table === "calendar_plans") return { data: { id: PLAN, week_start: "2026-12-14", canceled_at: null, ...w.plan } };
    if (call.table === "calendar_posts") return w.postsFail ? { error: { message: "database away" } } : { data: posts };
    // Like PostgREST, a status filter keeps the requests in that state only.
    if (call.table === "design_requests") return { data: requests.filter((r) => !eqs(call).status || r.status === eqs(call).status).map((r) => ({ client_id: CLIENT, ...r })) };
    if (call.table === "post_iterations") {
      return w.iterationsFail ? { error: { message: "database away" } } : { data: (w.iterations ?? []).map((i) => ({ id: `it-${i.calendar_post_key}`, client_id: CLIENT, created_at: "2026-12-09T06:00:00Z", ...i })) };
    }
    if (call.table === "satellite_post_reviews") return { data: w.reviews ?? [] };
    if (call.table === "satellite_post_results") return { data: w.results ?? [] };
    return { data: null };
  });
  let n = 0;
  const deps: PackDeps = {
    now: () => NOW,
    call: vi.fn(async (_name: string, body: unknown) => {
      const b = body as { calendar_post_key: string };
      n += 1;
      const given = typeof w.answer === "function" ? w.answer(n) : w.answer;
      const answer = given ?? { ok: true, status: 200, data: { request: { id: `r-${b.calendar_post_key}`, status: "preparing" } }, text: "" };
      if (answer.ok && (answer.data as { request?: unknown }).request) requests.push({ calendar_post_key: b.calendar_post_key, status: "preparing" });
      return answer;
    }),
    deliverOnce: vi.fn(async () => ({ status: 200, error: null })),
  };
  return { db, calls, deps, requests, site };
}

const tables = (calls: FakeCall[]) => calls.map((c) => c.table);
const minutesFromNow = (m: number) => new Date(NOW.getTime() + m * 60_000).toISOString();

describe("runSatellitePack", () => {
  it("starts at most 6 designs a run and comes back for the rest", async () => {
    const posts = [1, 2, 3, 4, 5, 6, 7, 8].map(post);
    const w = world({ posts });

    // The first run: 6 starts, the same body the Create design button sends, acting as the person who linked the site.
    const first = await runSatellitePack(w.db, job(), w.deps);
    expect(first).toEqual({ status: "queued", reason: "Started 6 of 8 designs.", available_at: minutesFromNow(1), deferred: true });
    const calls = (w.deps.call as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls).toHaveLength(6);
    expect(calls[0]).toEqual(["design-request", { action: "create", client_id: CLIENT, calendar_post_key: "post:p-1", platform: "Facebook", format: "image", post_copy: "Copy 1" }, LINKER]);
    expect(calls.map((c) => (c[1] as { calendar_post_key: string }).calendar_post_key)).toEqual(posts.slice(0, 6).map((p) => p.post_key));
    // The week's posts, read by the job's plan; the requests, read by the posts' keys.
    const postRead = w.calls.find((c) => c.table === "calendar_posts")!;
    expect(eqs(postRead)).toEqual({ client_id: CLIENT, plan_id: PLAN });
    const requestRead = w.calls.find((c) => c.table === "design_requests")!;
    expect(eqs(requestRead)).toEqual({ client_id: CLIENT });
    expect(op(requestRead, "in")).toEqual(["calendar_post_key", posts.map((p) => p.post_key)]);
    expect(w.deps.deliverOnce).not.toHaveBeenCalled();

    // The second run starts only the 2 left, then waits 10 minutes for them all.
    const second = await runSatellitePack(w.db, job(), w.deps);
    expect(second).toEqual({ status: "queued", reason: "Waiting for 8 designs to finish.", available_at: minutesFromNow(10), deferred: true });
    expect(calls.slice(6).map((c) => (c[1] as { calendar_post_key: string }).calendar_post_key)).toEqual(["post:p-7", "post:p-8"]);
    expect(w.deps.deliverOnce).not.toHaveBeenCalled();
  });

  it("waits for open requests, then calls back once", async () => {
    const keys = ["post:p-1", "post:p-2", "post:p-3"];
    const waiting = world({ requests: [{ calendar_post_key: keys[0], status: "ready" }, { calendar_post_key: keys[1], status: "preparing" }, { calendar_post_key: keys[2], status: "canceled" }] });
    expect(await runSatellitePack(waiting.db, job(), waiting.deps)).toEqual({ status: "queued", reason: "Waiting for 1 design to finish.", available_at: minutesFromNow(10), deferred: true });
    expect(waiting.deps.call).not.toHaveBeenCalled();
    expect(waiting.deps.deliverOnce).not.toHaveBeenCalled();

    // Every request closed: p-1 has a design in use, p-2's selected design has no media, p-3 has none.
    const w = world({
      requests: [{ calendar_post_key: keys[0], status: "ready" }, { calendar_post_key: keys[1], status: "ready" }, { calendar_post_key: keys[2], status: "canceled" }],
      iterations: [{ calendar_post_key: keys[0], media_urls: ["https://cdn.example.com/1.png"] }, { calendar_post_key: keys[1], media_urls: [] }],
    });
    const out = await runSatellitePack(w.db, job(), w.deps);
    expect(out).toEqual({ status: "done", result: { posts: 3, with_design: 1, without_design: 2, notified: true } });
    expect(w.deps.call).not.toHaveBeenCalled();
    expect(w.deps.deliverOnce).toHaveBeenCalledTimes(1);
    expect(w.deps.deliverOnce).toHaveBeenCalledWith("https://satellites.example.com/hooks/socialytics", {
      event: "week.ready", site_id: 24, week_start: "2026-12-14",
      posts: [{ id: "p-1", status: "needs_review" }, { id: "p-2", status: "no_design" }, { id: "p-3", status: "no_design" }],
    }, "hash-abc");
    // The design in use: the selected iteration that is not archived.
    const iterationRead = w.calls.find((c) => c.table === "post_iterations")!;
    expect(eqs(iterationRead)).toEqual({ client_id: CLIENT, is_selected: true });
    expect(op(iterationRead, "is")).toEqual(["archived_at", null]);
    expect(op(iterationRead, "in")).toEqual(["calendar_post_key", keys]);
  });

  it("finishes done when the callback is not delivered, and does not try again itself", async () => {
    const w = world({ requests: [1, 2, 3].map((n) => ({ calendar_post_key: `post:p-${n}`, status: "ready" })) });
    w.deps.deliverOnce = vi.fn(async () => ({ status: 503, error: "HTTP 503" }));
    expect(await runSatellitePack(w.db, job(), w.deps)).toEqual({
      status: "done", result: { posts: 3, with_design: 0, without_design: 3, notified: false, callback_error: "HTTP 503" },
    });
    expect(w.deps.deliverOnce).toHaveBeenCalledTimes(1);
  });

  it("finishes without calling back when the site has no callback URL", async () => {
    const w = world({ site: { callback_url: null }, requests: [1, 2, 3].map((n) => ({ calendar_post_key: `post:p-${n}`, status: "ready" })) });
    expect(await runSatellitePack(w.db, job(), w.deps)).toEqual({ status: "done", result: { posts: 3, with_design: 0, without_design: 3, notified: false } });
    expect(w.deps.deliverOnce).not.toHaveBeenCalled();
  });

  it("spends nothing while Satellite spending is off", async () => {
    // Before any design of the week started: skipped, nothing started, no callback.
    const off = world({ spend: "false" });
    expect(await runSatellitePack(off.db, job(), off.deps)).toEqual({ status: "skipped", reason: SPEND_OFF });
    // The switch is read first; nothing is written.
    expect(tables(off.calls)[0]).toBe("app_settings");
    expect(off.calls.filter((c) => ["insert", "upsert", "update", "delete"].some((o) => op(c, o)))).toEqual([]);
    expect(off.deps.call).not.toHaveBeenCalled();
    expect(off.deps.deliverOnce).not.toHaveBeenCalled();

    // A paused site starts nothing either, and is not called back.
    const paused = world({ site: { paused: true } });
    expect(PAUSED).toBe("The site is paused in Satellites.");
    expect(await runSatellitePack(paused.db, job(), paused.deps)).toEqual({ status: "skipped", reason: PAUSED });
    expect(paused.deps.call).not.toHaveBeenCalled();
    expect(paused.deps.deliverOnce).not.toHaveBeenCalled();
  });

  it("starts nothing more once spending is off after some starts, but waits for them and still calls back", async () => {
    const keys = ["post:p-1", "post:p-2", "post:p-3"];
    // p-1 done, p-2 preparing, p-3 never started.
    const waiting = world({ spend: "false", requests: [{ calendar_post_key: keys[0], status: "ready" }, { calendar_post_key: keys[1], status: "preparing" }] });
    expect(await runSatellitePack(waiting.db, job(), waiting.deps)).toEqual({ status: "queued", reason: "Waiting for 1 design to finish.", available_at: minutesFromNow(10), deferred: true });
    expect(waiting.deps.call).not.toHaveBeenCalled();
    expect(waiting.deps.deliverOnce).not.toHaveBeenCalled();

    const w = world({
      spend: "false",
      requests: [{ calendar_post_key: keys[0], status: "ready" }, { calendar_post_key: keys[1], status: "ready" }],
      iterations: [{ calendar_post_key: keys[0], media_urls: ["https://cdn.example.com/1.png"] }, { calendar_post_key: keys[1], media_urls: ["https://cdn.example.com/2.png"] }],
    });
    expect(await runSatellitePack(w.db, job(), w.deps)).toEqual({
      status: "done", reason: `${SPEND_OFF} 1 post was not started.`, result: { posts: 3, with_design: 2, without_design: 1, notified: true },
    });
    expect(w.deps.call).not.toHaveBeenCalled();
    expect(w.deps.deliverOnce).toHaveBeenCalledTimes(1);
    expect((w.deps.deliverOnce as ReturnType<typeof vi.fn>).mock.calls[0][1]).toMatchObject({
      posts: [{ id: "p-1", status: "needs_review" }, { id: "p-2", status: "needs_review" }, { id: "p-3", status: "no_design" }],
    });

    // A site paused after some starts ends the same way.
    const paused = world({ site: { paused: true }, requests: [{ calendar_post_key: keys[0], status: "ready" }] });
    expect(await runSatellitePack(paused.db, job(), paused.deps)).toMatchObject({ status: "done", reason: `${PAUSED} 2 posts were not started.` });
    expect(paused.deps.call).not.toHaveBeenCalled();
    expect(paused.deps.deliverOnce).toHaveBeenCalledTimes(1);
  });

  it("stops waiting after 3 hours and reports a post still being designed as designing", async () => {
    const keys = ["post:p-1", "post:p-2", "post:p-3"];
    const w = world({
      site: { review_required: false },
      requests: [{ calendar_post_key: keys[0], status: "ready" }, { calendar_post_key: keys[1], status: "preparing" }, { calendar_post_key: keys[2], status: "ready" }],
      iterations: [{ calendar_post_key: keys[0], media_urls: ["https://cdn.example.com/1.png"] }, { calendar_post_key: keys[2], media_urls: ["https://cdn.example.com/3.png"] }],
    });
    // Queued 3 hours ago to the second.
    const out = await runSatellitePack(w.db, job("2026-12-09T05:00:00Z"), w.deps);
    expect(out).toEqual({
      status: "done", reason: "Stopped waiting after 3 hours.",
      result: { posts: 3, with_design: 2, without_design: 1, notified: true },
    });
    expect(w.deps.deliverOnce).toHaveBeenCalledWith("https://satellites.example.com/hooks/socialytics", {
      event: "week.ready", site_id: 24, week_start: "2026-12-14",
      posts: [{ id: "p-1", status: "ready" }, { id: "p-2", status: "designing" }, { id: "p-3", status: "ready" }],
    }, "hash-abc");
    // A minute earlier it still waits.
    const early = world({ requests: [{ calendar_post_key: keys[0], status: "preparing" }, { calendar_post_key: keys[1], status: "ready" }, { calendar_post_key: keys[2], status: "ready" }] });
    expect((await runSatellitePack(early.db, job("2026-12-09T05:01:00Z"), early.deps)).status).toBe("queued");
  });

  it("calls back with the posts as they stand when the site's designs are not set up", async () => {
    const w = world({ answer: { ok: true, status: 200, data: { code: "not_set_up" }, text: "" } });
    expect(await runSatellitePack(w.db, job(), w.deps)).toEqual({
      status: "done", reason: `${NOT_SET_UP} The posts left have no design.`, result: { posts: 3, with_design: 0, without_design: 3, notified: true },
    });
    expect(w.deps.call).toHaveBeenCalledTimes(1);
    expect(w.deps.deliverOnce).toHaveBeenCalledWith("https://satellites.example.com/hooks/socialytics", {
      event: "week.ready", site_id: 24, week_start: "2026-12-14",
      posts: [{ id: "p-1", status: "no_design" }, { id: "p-2", status: "no_design" }, { id: "p-3", status: "no_design" }],
    }, "hash-abc");
  });

  it("lets the worker retry a refused start while attempts remain, and calls back on the last attempt", async () => {
    const early = world({ answer: BUSY });
    await expect(runSatellitePack(early.db, job(), early.deps)).rejects.toThrow("A design could not be started (503): Busy.");
    expect(early.deps.deliverOnce).not.toHaveBeenCalled();

    const last = world({ answer: BUSY });
    expect(await runSatellitePack(last.db, lastTry(), last.deps)).toEqual({
      status: "done", reason: "A design could not be started (503): Busy. The posts left have no design.",
      result: { posts: 3, with_design: 0, without_design: 3, notified: true },
    });
    expect(last.deps.deliverOnce).toHaveBeenCalledTimes(1);
  });

  it("calls back on the last attempt after a read error, and ends failed when the week itself cannot be read", async () => {
    const early = world({ iterationsFail: true, requests: [1, 2, 3].map((n) => ({ calendar_post_key: `post:p-${n}`, status: "ready" })) });
    await expect(runSatellitePack(early.db, job(), early.deps)).rejects.toThrow("Could not read the week's designs: database away");

    // The designs cannot be read on the last attempt either: the week ends failed, without a callback.
    const designs = world({ iterationsFail: true, requests: [1, 2, 3].map((n) => ({ calendar_post_key: `post:p-${n}`, status: "ready" })) });
    expect(await runSatellitePack(designs.db, lastTry(), designs.deps)).toEqual({
      status: "failed", reason: "Could not read the week's designs: database away",
    });
    expect(designs.deps.deliverOnce).not.toHaveBeenCalled();

    const posts = world({ postsFail: true });
    expect(await runSatellitePack(posts.db, lastTry(), posts.deps)).toEqual({
      status: "failed", reason: "Could not read the week's posts: database away",
    });
    expect(posts.deps.deliverOnce).not.toHaveBeenCalled();
  });

  it("calls back on the last attempt when the requests cannot be read", async () => {
    let reads = 0;
    const w = world();
    const db = {
      ...w.db,
      from(table: string) {
        if (table === "design_requests" && ++reads === 1) return { select: () => ({ eq: () => ({ in: async () => ({ data: null, error: { message: "database away" } }) }) }) };
        return w.db.from(table);
      },
    };
    expect(await runSatellitePack(db, lastTry(), w.deps)).toEqual({
      status: "done", reason: "Could not read the week's design requests: database away The posts left have no design.",
      result: { posts: 3, with_design: 0, without_design: 3, notified: true },
    });
    expect(w.deps.call).not.toHaveBeenCalled();
  });

  it("never starts a video design, and reports a video post with no design", async () => {
    const posts = [
      { ...post(1), platform: "TikTok", format: "image" },
      { ...post(2), platform: "Instagram", format: "Reel" },
      { ...post(3), platform: "Facebook", format: "video" },
      { ...post(4), platform: "Facebook", format: "carousel" },
    ];
    const w = world({ posts });
    expect(await runSatellitePack(w.db, job(), w.deps)).toMatchObject({ status: "queued", reason: "Waiting for 1 design to finish." });
    expect((w.deps.call as ReturnType<typeof vi.fn>).mock.calls.map((c) => (c[1] as { calendar_post_key: string }).calendar_post_key)).toEqual(["post:p-4"]);

    const done = world({ posts, requests: [{ calendar_post_key: "post:p-4", status: "ready" }], iterations: [{ calendar_post_key: "post:p-4", media_urls: ["https://cdn.example.com/4.png"] }] });
    expect(await runSatellitePack(done.db, job(), done.deps)).toEqual({ status: "done", result: { posts: 4, with_design: 1, without_design: 3, notified: true } });
    expect((done.deps.deliverOnce as ReturnType<typeof vi.fn>).mock.calls[0][1]).toMatchObject({
      posts: [{ id: "p-1", status: "no_design" }, { id: "p-2", status: "no_design" }, { id: "p-3", status: "no_design" }, { id: "p-4", status: "needs_review" }],
    });
  });

  it("tells a video post the same way design-request's designKind does", () => {
    const cases: Array<[string | null, string | null]> = [
      ["image", "Facebook"], ["carousel", "Instagram"], ["Reel", "Instagram"], ["video", "LinkedIn"], ["short", "YouTube"], [null, "TikTok"], [null, "YouTube"],
      ["image", "TikTok"], ["carousel", "TikTok"], ["document", "LinkedIn"], ["story", "Instagram"], ["text only", "LinkedIn"], [null, "Facebook"], ["Story video", "Facebook"],
    ];
    for (const [format, platform] of cases) expect(isVideoPost(format, platform), `${format} on ${platform}`).toBe(designKind(format, platform) === "video");
  });

  it("starts only the posts left when a run stopped partway through its batch", async () => {
    const posts = [1, 2, 3, 4, 5].map(post);
    // The third start of the first run is refused.
    const w = world({ posts, answer: (n) => (n === 3 ? BUSY : undefined) });
    await expect(runSatellitePack(w.db, job(), w.deps)).rejects.toThrow("A design could not be started (503): Busy.");
    expect(w.requests.map((r) => r.calendar_post_key)).toEqual(["post:p-1", "post:p-2"]);

    expect(await runSatellitePack(w.db, job(), w.deps)).toMatchObject({ status: "queued", reason: "Waiting for 5 designs to finish." });
    const keys = (w.deps.call as ReturnType<typeof vi.fn>).mock.calls.map((c) => (c[1] as { calendar_post_key: string }).calendar_post_key);
    expect(keys.slice(3)).toEqual(["post:p-3", "post:p-4", "post:p-5"]);
  });

  it("never sends a week with no start date", async () => {
    const w = world({ plan: { week_start: null } });
    expect(await runSatellitePack(w.db, job(), w.deps)).toEqual({ status: "skipped", reason: "The week is gone or was canceled." });
    expect(w.deps.call).not.toHaveBeenCalled();
    expect(w.deps.deliverOnce).not.toHaveBeenCalled();
  });

  it("gives each post the status the API gives it: its review and its result count", async () => {
    const keys = ["post:p-1", "post:p-2", "post:p-3"];
    const posts = [1, 2, 3].map((n) => ({ ...post(n), hashtags: ["#veterans"], cta: "Read the article" }));
    const w = world({
      posts,
      requests: keys.map((k) => ({ calendar_post_key: k, status: "ready" })),
      iterations: keys.map((k) => ({ calendar_post_key: k, media_urls: [`https://cdn.example.com/${k}.png`] })),
      reviews: [
        { post_id: "p-1", decision: "approved", note: null, iteration_id: "it-post:p-1", copy_hash: await copyHash(posts[0]), copy_at: "2026-12-09T07:00:00+00:00", decided_at: "2026-12-09T07:10:00Z" },
        // Approved on a copy that was edited since.
        { post_id: "p-2", decision: "approved", note: null, iteration_id: "it-post:p-2", copy_hash: await copyHash({ ...posts[1], copy: "The copy before the edit." }), copy_at: "2026-12-09T06:00:00+00:00", decided_at: "2026-12-09T06:10:00Z" },
      ],
      results: [{ post_id: "p-3", status: "failed", post_url: null, posted_at: null, error: "Token expired.", reported_at: "2026-12-09T07:20:00Z" }],
    });
    expect(await runSatellitePack(w.db, job(), w.deps)).toEqual({ status: "done", result: { posts: 3, with_design: 3, without_design: 0, notified: true } });
    expect((w.deps.deliverOnce as ReturnType<typeof vi.fn>).mock.calls[0][1]).toMatchObject({
      posts: [{ id: "p-1", status: "ready" }, { id: "p-2", status: "needs_review" }, { id: "p-3", status: "post_failed" }],
    });
  });
});
