// @vitest-environment node
// A Satellite week's designs (spec 2026-12-09-satellite-publisher-design.md, section 4): text cards for each post
// (cards/make.ts), made for the person who linked the site, at most 3 a run; then, while a design request from before
// the cards is preparing, a check every 10 minutes (up to 3 hours after the job was queued); then one week.ready callback.
import { describe, expect, it, vi } from "vitest";

// The pack loads the card maker, which loads the renderer; these tests stand in for the cards themselves.
vi.mock("https://esm.sh/opentype.js@1.3.4", () => ({ default: {}, parse: () => ({}) }));
vi.mock("https://esm.sh/@resvg/resvg-wasm@2.6.2", () => ({ initWasm: async () => {}, Resvg: class {} }));
import { CARD_TRIES, CARDS_PER_RUN, PAUSED, runSatellitePack, type PackDeps } from "../../functions/satellite/pack.ts";
import { copyHash } from "../../functions/_shared/satellite/status.ts";
import { SPEND_OFF } from "../../functions/_shared/satellite/spend.ts";
import { eqs, fakeDb, op, type FakeCall } from "../support/dbFake";
import type { ScheduledJob } from "../../functions/_shared/scheduled-jobs/types.ts";

const CLIENT = "00000000-0000-4000-8000-0000000000aa";
const LINKER = "00000000-0000-4000-8000-0000000000bb";
const PLAN = "00000000-0000-4000-8000-0000000000cc";
const NOW = new Date("2026-12-09T08:00:00Z");
const job = (created_at = "2026-12-09T07:30:00Z", attempts = 1, payload: Record<string, unknown> = { plan_id: PLAN }) =>
  ({ id: "job-pack-1", kind: "satellite_pack", client_id: CLIENT, payload, attempts, max_attempts: 3, created_at }) as unknown as ScheduledJob;
/** The job on its last attempt: the worker's lease has counted it (attempts >= max_attempts). */
const lastTry = () => job(undefined, 3);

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
  /** Whether a post's cards fail: the error for that call (counted from 1), or nothing when they are made. */
  fail?: (n: number, postKey: string) => Error | undefined;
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
  const iterations = [...(w.iterations ?? [])];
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
      return w.iterationsFail ? { error: { message: "database away" } } : { data: iterations.map((i) => ({ id: `it-${i.calendar_post_key}`, client_id: CLIENT, created_at: "2026-12-09T06:00:00Z", ...i })) };
    }
    if (call.table === "satellite_post_reviews") return { data: w.reviews ?? [] };
    if (call.table === "satellite_post_results") return { data: w.results ?? [] };
    return { data: null };
  });
  let n = 0;
  const deps: PackDeps = {
    now: () => NOW,
    // Like cards/make.ts: the cards become the post's selected design.
    makeCards: vi.fn(async (_db: unknown, p: { post_key: string }) => {
      n += 1;
      const error = w.fail?.(n, p.post_key);
      if (error) throw error;
      iterations.push({ calendar_post_key: p.post_key, media_urls: [`https://cdn.example.com/${p.post_key}/1.png`] });
      return { iterationId: `it-${p.post_key}`, slides: 1 };
    }),
    deliverOnce: vi.fn(async () => ({ status: 200, error: null })),
  };
  return { db, calls, deps, requests, iterations, site };
}

const tables = (calls: FakeCall[]) => calls.map((c) => c.table);
const minutesFromNow = (m: number) => new Date(NOW.getTime() + m * 60_000).toISOString();

describe("runSatellitePack", () => {
  it("makes the cards of at most 3 posts a run, comes back for the rest, then calls back", async () => {
    const posts = [1, 2, 3, 4, 5].map(post);
    const w = world({ posts });

    // The first run: 3 posts' cards, made for the person who linked the site.
    expect(CARDS_PER_RUN).toBe(3);
    const first = await runSatellitePack(w.db, job(), w.deps);
    expect(first).toEqual({ status: "queued", reason: "Made the cards of 3 of 5 posts.", available_at: minutesFromNow(1), deferred: true });
    const calls = (w.deps.makeCards as ReturnType<typeof vi.fn>).mock.calls;
    expect(calls).toHaveLength(3);
    expect(calls[0].slice(1)).toEqual([
      { id: "p-1", client_id: CLIENT, post_key: "post:p-1", platform: "Facebook", format: "image", copy: "Copy 1" },
      { actAs: LINKER, actor: "schedule", executionId: "job-pack-1" },
    ]);
    expect(calls.map((c) => (c[1] as { post_key: string }).post_key)).toEqual(["post:p-1", "post:p-2", "post:p-3"]);
    // The week's posts, read by the job's plan; the requests and designs, read by the posts' keys.
    const postRead = w.calls.find((c) => c.table === "calendar_posts")!;
    expect(eqs(postRead)).toEqual({ client_id: CLIENT, plan_id: PLAN });
    const requestRead = w.calls.find((c) => c.table === "design_requests")!;
    expect(eqs(requestRead)).toEqual({ client_id: CLIENT });
    expect(op(requestRead, "in")).toEqual(["calendar_post_key", posts.map((p) => p.post_key)]);
    const designRead = w.calls.find((c) => c.table === "post_iterations")!;
    expect(eqs(designRead)).toEqual({ client_id: CLIENT, is_selected: true });
    expect(op(designRead, "is")).toEqual(["archived_at", null]);
    expect(w.deps.deliverOnce).not.toHaveBeenCalled();

    // The second run makes only the 2 left and, with nothing preparing, calls back at once.
    const second = await runSatellitePack(w.db, job(), w.deps);
    expect(second).toEqual({ status: "done", result: { posts: 5, with_design: 5, without_design: 0, notified: true } });
    expect(calls.slice(3).map((c) => (c[1] as { post_key: string }).post_key)).toEqual(["post:p-4", "post:p-5"]);
    expect(w.deps.deliverOnce).toHaveBeenCalledTimes(1);
    expect((w.deps.deliverOnce as ReturnType<typeof vi.fn>).mock.calls[0][1]).toMatchObject({
      event: "week.ready", posts: posts.map((p) => ({ id: p.id, status: "needs_review" })),
    });
  });

  it("never makes cards again for a post that has a design, or one a design request from before the cards started", async () => {
    const w = world({
      requests: [{ calendar_post_key: "post:p-1", status: "canceled" }],
      iterations: [{ calendar_post_key: "post:p-2", media_urls: ["https://cdn.example.com/2.png"] }, { calendar_post_key: "post:p-3", media_urls: [] }],
    });
    expect(await runSatellitePack(w.db, job(), w.deps)).toMatchObject({ status: "done" });
    // p-3's selected row is a saved copy edit with no picture: it still gets cards.
    expect((w.deps.makeCards as ReturnType<typeof vi.fn>).mock.calls.map((c) => (c[1] as { post_key: string }).post_key)).toEqual(["post:p-3"]);
  });

  it("waits for open requests, then calls back once", async () => {
    const keys = ["post:p-1", "post:p-2", "post:p-3"];
    const waiting = world({ requests: [{ calendar_post_key: keys[0], status: "ready" }, { calendar_post_key: keys[1], status: "preparing" }, { calendar_post_key: keys[2], status: "canceled" }] });
    expect(await runSatellitePack(waiting.db, job(), waiting.deps)).toEqual({ status: "queued", reason: "Waiting for 1 design to finish.", available_at: minutesFromNow(10), deferred: true });
    expect(waiting.deps.makeCards).not.toHaveBeenCalled();
    expect(waiting.deps.deliverOnce).not.toHaveBeenCalled();

    // Every request closed: p-1 has a design in use, p-2's selected design has no media, p-3 has none.
    const w = world({
      requests: [{ calendar_post_key: keys[0], status: "ready" }, { calendar_post_key: keys[1], status: "ready" }, { calendar_post_key: keys[2], status: "canceled" }],
      iterations: [{ calendar_post_key: keys[0], media_urls: ["https://cdn.example.com/1.png"] }, { calendar_post_key: keys[1], media_urls: [] }],
    });
    const out = await runSatellitePack(w.db, job(), w.deps);
    expect(out).toEqual({ status: "done", result: { posts: 3, with_design: 1, without_design: 2, notified: true } });
    expect(w.deps.makeCards).not.toHaveBeenCalled();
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
    expect(off.deps.makeCards).not.toHaveBeenCalled();
    expect(off.deps.deliverOnce).not.toHaveBeenCalled();

    // A paused site starts nothing either, and is not called back.
    const paused = world({ site: { paused: true } });
    expect(PAUSED).toBe("The site is paused in Satellites.");
    expect(await runSatellitePack(paused.db, job(), paused.deps)).toEqual({ status: "skipped", reason: PAUSED });
    expect(paused.deps.makeCards).not.toHaveBeenCalled();
    expect(paused.deps.deliverOnce).not.toHaveBeenCalled();
  });

  it("starts nothing more once spending is off after some starts, but waits for them and still calls back", async () => {
    const keys = ["post:p-1", "post:p-2", "post:p-3"];
    // p-1 done, p-2 preparing, p-3 never started.
    const waiting = world({ spend: "false", requests: [{ calendar_post_key: keys[0], status: "ready" }, { calendar_post_key: keys[1], status: "preparing" }] });
    expect(await runSatellitePack(waiting.db, job(), waiting.deps)).toEqual({ status: "queued", reason: "Waiting for 1 design to finish.", available_at: minutesFromNow(10), deferred: true });
    expect(waiting.deps.makeCards).not.toHaveBeenCalled();
    expect(waiting.deps.deliverOnce).not.toHaveBeenCalled();

    const w = world({
      spend: "false",
      requests: [{ calendar_post_key: keys[0], status: "ready" }, { calendar_post_key: keys[1], status: "ready" }],
      iterations: [{ calendar_post_key: keys[0], media_urls: ["https://cdn.example.com/1.png"] }, { calendar_post_key: keys[1], media_urls: ["https://cdn.example.com/2.png"] }],
    });
    expect(await runSatellitePack(w.db, job(), w.deps)).toEqual({
      status: "done", reason: `${SPEND_OFF} 1 post was not designed.`, result: { posts: 3, with_design: 2, without_design: 1, notified: true },
    });
    expect(w.deps.makeCards).not.toHaveBeenCalled();
    expect(w.deps.deliverOnce).toHaveBeenCalledTimes(1);
    expect((w.deps.deliverOnce as ReturnType<typeof vi.fn>).mock.calls[0][1]).toMatchObject({
      posts: [{ id: "p-1", status: "needs_review" }, { id: "p-2", status: "needs_review" }, { id: "p-3", status: "no_design" }],
    });

    // A site paused after some starts ends the same way.
    const paused = world({ site: { paused: true }, requests: [{ calendar_post_key: keys[0], status: "ready" }] });
    expect(await runSatellitePack(paused.db, job(), paused.deps)).toMatchObject({ status: "done", reason: `${PAUSED} 2 posts were not designed.` });
    expect(paused.deps.makeCards).not.toHaveBeenCalled();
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

  it("tries a post whose cards fail once more in a later run, then reports it with no design and calls back", async () => {
    const w = world({ fail: (_n, key) => (key === "post:p-2" ? new Error("The card words did not pass their checks.") : undefined) });
    // The first run makes p-1 and p-3, and keeps p-2's failure in the job's payload.
    const first = await runSatellitePack(w.db, job(), w.deps);
    const failures = { "post:p-2": { tries: 1, error: "The card words did not pass their checks." } };
    expect(first).toEqual({ status: "queued", reason: "Made the cards of 2 of 3 posts.", available_at: minutesFromNow(1), deferred: true, payload: { plan_id: PLAN, card_failures: failures } });
    expect(w.iterations.map((i) => i.calendar_post_key)).toEqual(["post:p-1", "post:p-3"]);
    expect(w.deps.deliverOnce).not.toHaveBeenCalled();

    // The second try fails too: p-2 is given up, and the week calls back.
    expect(CARD_TRIES).toBe(2);
    const second = await runSatellitePack(w.db, job(undefined, 1, (first as { payload: Record<string, unknown> }).payload), w.deps);
    expect(second).toEqual({
      status: "done", reason: "The cards of 1 post could not be made. post:p-2: The card words did not pass their checks.",
      result: { posts: 3, with_design: 2, without_design: 1, notified: true },
      payload: { plan_id: PLAN, card_failures: { "post:p-2": { tries: 2, error: "The card words did not pass their checks." } } },
    });
    expect((w.deps.makeCards as ReturnType<typeof vi.fn>).mock.calls.map((c) => (c[1] as { post_key: string }).post_key)).toEqual(["post:p-1", "post:p-2", "post:p-3", "post:p-2"]);
    expect((w.deps.deliverOnce as ReturnType<typeof vi.fn>).mock.calls[0][1]).toMatchObject({
      posts: [{ id: "p-1", status: "needs_review" }, { id: "p-2", status: "no_design" }, { id: "p-3", status: "needs_review" }],
    });

    // A post given up is never tried again.
    await runSatellitePack(w.db, job(undefined, 1, (second as { payload: Record<string, unknown> }).payload), w.deps);
    expect(w.deps.makeCards).toHaveBeenCalledTimes(4);
  });

  it("makes a post's cards on its second try after one failure", async () => {
    const w = world({ fail: (n) => (n === 1 ? new Error("Anthropic answered 529.") : undefined) });
    const first = await runSatellitePack(w.db, job(), w.deps);
    expect(first).toMatchObject({ status: "queued", reason: "Made the cards of 2 of 3 posts." });
    expect(await runSatellitePack(w.db, job(undefined, 1, (first as { payload: Record<string, unknown> }).payload), w.deps))
      .toMatchObject({ status: "done", result: { posts: 3, with_design: 3, without_design: 0, notified: true } });
  });

  it("starts no new post once the run has used its time, and comes back for the rest", async () => {
    const w = world();
    let clock = NOW.getTime();
    w.deps.now = () => new Date(clock);
    // Each post's cards take 50 seconds.
    const make = w.deps.makeCards;
    w.deps.makeCards = vi.fn(async (...args: Parameters<PackDeps["makeCards"]>) => { clock += 50_000; return make(...args); });
    const out = await runSatellitePack(w.db, job(), w.deps);
    expect(out).toMatchObject({ status: "queued", reason: "Made the cards of 1 of 3 posts.", deferred: true });
    expect(w.deps.makeCards).toHaveBeenCalledTimes(1);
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
    expect(w.deps.makeCards).not.toHaveBeenCalled();
  });

  it("never designs a video post or a post with no copy, and reports them with no design", async () => {
    const posts = [
      { ...post(1), platform: "TikTok", format: "image" },
      { ...post(2), platform: "Instagram", format: "Reel" },
      { ...post(3), platform: "Facebook", format: "video" },
      { ...post(4), platform: "Facebook", format: "carousel" },
      { ...post(5), copy: "  " },
    ];
    const w = world({ posts });
    expect(await runSatellitePack(w.db, job(), w.deps)).toEqual({ status: "done", result: { posts: 5, with_design: 1, without_design: 4, notified: true } });
    expect((w.deps.makeCards as ReturnType<typeof vi.fn>).mock.calls.map((c) => (c[1] as { post_key: string }).post_key)).toEqual(["post:p-4"]);
    expect((w.deps.deliverOnce as ReturnType<typeof vi.fn>).mock.calls[0][1]).toMatchObject({
      posts: [{ id: "p-1", status: "no_design" }, { id: "p-2", status: "no_design" }, { id: "p-3", status: "no_design" }, { id: "p-4", status: "needs_review" }, { id: "p-5", status: "no_design" }],
    });
  });

  it("never sends a week with no start date", async () => {
    const w = world({ plan: { week_start: null } });
    expect(await runSatellitePack(w.db, job(), w.deps)).toEqual({ status: "skipped", reason: "The week is gone or was canceled." });
    expect(w.deps.makeCards).not.toHaveBeenCalled();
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
