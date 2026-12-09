// @vitest-environment node
// A Satellite week's designs (spec 2026-12-09-satellite-publisher-design.md, section 4): one design request per post
// through design-request's create, acting as the person who linked the site, at most 6 a run; then a check every
// 10 minutes until no request is preparing (up to 3 hours after the job was queued); then one week.ready callback.
import { describe, expect, it, vi } from "vitest";
import { NOT_SET_UP, packPostStatus, PAUSED, runSatellitePack, type PackDeps } from "../../functions/satellite/pack.ts";
import { SPEND_OFF } from "../../functions/satellite/spend.ts";
import { eqs, fakeDb, op, type FakeCall } from "../support/dbFake";
import type { ScheduledJob } from "../../functions/_shared/scheduled-jobs/types.ts";

const CLIENT = "00000000-0000-4000-8000-0000000000aa";
const LINKER = "00000000-0000-4000-8000-0000000000bb";
const PLAN = "00000000-0000-4000-8000-0000000000cc";
const NOW = new Date("2026-12-09T08:00:00Z");
const job = (created_at = "2026-12-09T07:30:00Z") =>
  ({ id: "job-pack-1", kind: "satellite_pack", client_id: CLIENT, payload: { plan_id: PLAN }, attempts: 1, max_attempts: 3, created_at }) as unknown as ScheduledJob;

const post = (n: number) => ({ id: `p-${n}`, post_key: `post:p-${n}`, platform: n % 2 ? "Facebook" : "LinkedIn", format: n % 3 ? "image" : "carousel", copy: `Copy ${n}` });

interface World {
  spend?: string;
  site?: Record<string, unknown>;
  posts?: ReturnType<typeof post>[];
  /** design_requests rows: one per started post unless the test says otherwise. */
  requests?: Array<{ calendar_post_key: string; status: string }>;
  /** Selected iterations: the post key and its media. */
  iterations?: Array<{ calendar_post_key: string; media_urls: string[] | null }>;
  /** What design-request answers a create with. */
  answer?: { ok: boolean; status: number; data: unknown; text: string };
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
    if (call.table === "calendar_plans") return { data: { id: PLAN, week_start: "2026-12-14", canceled_at: null } };
    if (call.table === "calendar_posts") return { data: posts };
    if (call.table === "design_requests") return { data: requests.map((r) => ({ ...r })) };
    if (call.table === "post_iterations") return { data: w.iterations ?? [] };
    return { data: null };
  });
  const deps: PackDeps = {
    now: () => NOW,
    call: vi.fn(async (_name: string, body: unknown) => {
      const b = body as { calendar_post_key: string };
      const answer = w.answer ?? { ok: true, status: 200, data: { request: { id: `r-${b.calendar_post_key}`, status: "preparing" } }, text: "" };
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
    const off = world({ spend: "false" });
    expect(await runSatellitePack(off.db, job(), off.deps)).toEqual({ status: "skipped", reason: SPEND_OFF });
    // The switch is read first and is the only read.
    expect(tables(off.calls)).toEqual(["app_settings"]);
    expect(off.deps.call).not.toHaveBeenCalled();
    expect(off.deps.deliverOnce).not.toHaveBeenCalled();

    // A paused site starts nothing either, and is not called back.
    const paused = world({ site: { paused: true } });
    expect(PAUSED).toBe("The site is paused in Satellites.");
    expect(await runSatellitePack(paused.db, job(), paused.deps)).toEqual({ status: "skipped", reason: PAUSED });
    expect(tables(paused.calls)).toEqual(["app_settings", "satellite_sites"]);
    expect(paused.deps.call).not.toHaveBeenCalled();
    expect(paused.deps.deliverOnce).not.toHaveBeenCalled();
  });

  it("stops waiting after 3 hours and reports the posts with no design", async () => {
    const keys = ["post:p-1", "post:p-2", "post:p-3"];
    const w = world({
      site: { review_required: false },
      requests: [{ calendar_post_key: keys[0], status: "ready" }, { calendar_post_key: keys[1], status: "preparing" }, { calendar_post_key: keys[2], status: "ready" }],
      iterations: [{ calendar_post_key: keys[0], media_urls: ["https://cdn.example.com/1.png"] }, { calendar_post_key: keys[2], media_urls: ["https://cdn.example.com/3.png"] }],
    });
    // Queued 3 hours ago to the second.
    const out = await runSatellitePack(w.db, job("2026-12-09T05:00:00Z"), w.deps);
    expect(out).toEqual({
      status: "done", reason: "Stopped waiting after 3 hours: 1 post has no design.",
      result: { posts: 3, with_design: 2, without_design: 1, notified: true },
    });
    expect(w.deps.deliverOnce).toHaveBeenCalledWith("https://satellites.example.com/hooks/socialytics", {
      event: "week.ready", site_id: 24, week_start: "2026-12-14",
      posts: [{ id: "p-1", status: "ready" }, { id: "p-2", status: "no_design" }, { id: "p-3", status: "ready" }],
    }, "hash-abc");
    // A minute earlier it still waits.
    const early = world({ requests: [{ calendar_post_key: keys[0], status: "preparing" }, { calendar_post_key: keys[1], status: "ready" }, { calendar_post_key: keys[2], status: "ready" }] });
    expect((await runSatellitePack(early.db, job("2026-12-09T05:01:00Z"), early.deps)).status).toBe("queued");
  });

  it("ends failed when the site's designs are not set up, and lets the worker retry a refused start", async () => {
    const unset = world({ answer: { ok: true, status: 200, data: { code: "not_set_up" }, text: "" } });
    expect(await runSatellitePack(unset.db, job(), unset.deps)).toEqual({ status: "failed", reason: NOT_SET_UP });
    expect(unset.deps.call).toHaveBeenCalledTimes(1);

    const refused = world({ answer: { ok: false, status: 503, data: { error: "Busy." }, text: "{\"error\":\"Busy.\"}" } });
    await expect(runSatellitePack(refused.db, job(), refused.deps)).rejects.toThrow("A design could not be started (503): Busy.");
  });

  it("gives a post's status from its design and the site's review setting", () => {
    expect(packPostStatus(true, true)).toBe("needs_review");
    expect(packPostStatus(true, false)).toBe("ready");
    expect(packPostStatus(false, true)).toBe("no_design");
    expect(packPostStatus(false, false)).toBe("no_design");
  });
});
