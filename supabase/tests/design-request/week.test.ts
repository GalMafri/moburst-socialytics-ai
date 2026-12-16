import { describe, expect, it, vi } from "vitest";
import { fakeDb, type FakeDb } from "../support/lifecycleFakeDb";
import { AuthzError } from "../../functions/_shared/auth/authz";
import { type WeekDeps, weekContinue, weekPreview, weekStart, weekStop } from "../../functions/design-request/week";

// Tuesday 3 Nov 2026, noon UTC; the week on screen runs Monday 2 to Sunday 8 Nov.
const NOW = new Date("2026-11-03T12:00:00Z");
const WEEK = "2026-11-02";
const STAFF = "person-1";

// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;
const calendarPost = (key: string, over: Row = {}): Row => ({
  id: `id-${key}`, client_id: "c1", post_key: key, post_date: "2026-11-05", posting_time: "9:00 AM", platform: "Instagram", format: "Static",
  copy: `Copy for ${key}`, report_id: null, visual_direction: null, ...over,
});

function world(tables: Record<string, Row[]> = {}): FakeDb {
  const leases = new Map<string, string>();
  return fakeDb({
    clients: [{ id: "c1", name: "Pay The Pyper", timezone: "UTC" }],
    design_brand_settings: [{ client_id: "c1", confirmed_at: "2026-10-20T10:00:00Z", logo_path: "c1/logo.png", placement: {}, background: "#000000", reference_paths: ["c1/a.jpg"] }],
    calendar_posts: [],
    calendar_plans: [{ client_id: "c1", week_start: WEEK, status: "ready", pending_revision: null }],
    design_requests: [],
    post_iterations: [],
    design_week_runs: [],
    canva_finish_jobs: [],
    client_lifecycle_steps: [],
    ...tables,
  }, {
    claim_worker_lease: ({ p_name, p_holder }) => {
      const held = leases.get(p_name);
      if (held && held !== p_holder) return false;
      leases.set(p_name, p_holder);
      return true;
    },
    release_worker_lease: ({ p_name, p_holder }) => { if (leases.get(p_name) === p_holder) leases.delete(p_name); },
  });
}

/** Deps as design-request wires them, with the person and the system faked. */
function deps(db: FakeDb, over: Partial<WeekDeps> = {}): WeekDeps & { started: Row[]; woken: number } {
  const d = {
    started: [] as Row[],
    woken: 0,
    db,
    now: () => NOW,
    wait: async () => {},
    requireStaff: async () => STAFF,
    isSystem: async () => true,
    balance: vi.fn(async () => 500),
    // Higgsfield's live price for the one clip (get_cost is never called from tests).
    quoteClip: vi.fn(async (): Promise<number | null> => 128),
    // The single post's path, as far as the week needs it: a request named for who added the post, carrying the week.
    startPost: vi.fn(async (s: Row) => {
      const id = `req-${s.post_key}`;
      db.tables.design_requests.push({ id, client_id: s.client_id, calendar_post_key: s.post_key, status: "preparing", stage: "planning", batch_id: s.batchId, requested_by: s.added_by, post_copy: s.copy, created_at: NOW.toISOString(), updated_at: NOW.toISOString() });
      d.started.push(s);
      return { requestId: id, filming: false };
    }),
    wake: () => { d.woken++; },
    ...over,
  };
  return d as WeekDeps & { started: Row[]; woken: number };
}

const clientUser = async () => { throw new AuthzError(403, "Moburst staff only."); };

describe("week_preview and week_start: who may press", () => {
  it("refuses a client's own user, and writes nothing", async () => {
    const db = world({ calendar_posts: [calendarPost("a")] });
    await expect(weekStart(deps(db, { requireStaff: clientUser }), { client_id: "c1", week_start: WEEK })).rejects.toThrow(AuthzError);
    await expect(weekPreview(deps(db, { requireStaff: clientUser }), { client_id: "c1", week_start: WEEK })).rejects.toThrow(AuthzError);
    expect(db.tables.design_week_runs).toEqual([]);
  });

  it("asks for a Monday", async () => {
    const r = await weekStart(deps(world()), { client_id: "c1", week_start: "2026-11-03" });
    expect(r.status).toBe(400);
  });

  it("answers a client whose design settings don't exist yet with a code and what its setup waits for", async () => {
    const db = world({
      design_brand_settings: [],
      calendar_posts: [calendarPost("a")],
      client_lifecycle_steps: [{ client_id: "c1", step: "design_refs", status: "waiting", result: { waiting_for: "designed_posts" } }],
    });
    expect((await weekPreview(deps(db), { client_id: "c1", week_start: WEEK })).body).toEqual({ code: "not_set_up", waiting_for: "designed_posts", client_name: "Pay The Pyper" });
    expect((await weekStart(deps(db), { client_id: "c1", week_start: WEEK })).body).toMatchObject({ code: "not_set_up" });
    expect(db.tables.design_week_runs).toEqual([]);
    db.tables.client_lifecycle_steps = [{ client_id: "c1", step: "design_refs", status: "done", result: {} }, { client_id: "c1", step: "design_settings", status: "waiting", result: { waiting_for: "logo_file" } }];
    expect((await weekPreview(deps(db), { client_id: "c1", week_start: WEEK })).body).toMatchObject({ waiting_for: "logo_file" });
    db.tables.client_lifecycle_steps = [];
    expect((await weekPreview(deps(db), { client_id: "c1", week_start: WEEK })).body).toMatchObject({ waiting_for: "look" });
  });
});

describe("week_preview", () => {
  it("counts what a press would design and estimates it, spending nothing", async () => {
    const db = world({
      calendar_posts: [
        calendarPost("single"),
        calendarPost("carousel", { format: "Carousel" }),
        calendarPost("video", { format: "Reel" }),
        calendarPost("filmed", { format: "Reel" }),
        calendarPost("designed"),
        calendarPost("text", { format: "Text only" }),
        calendarPost("passed", { post_date: "2026-11-02" }),
        calendarPost("next-week", { post_date: "2026-11-09" }),
      ],
      design_requests: [{ id: "f", client_id: "c1", calendar_post_key: "filmed", status: "needs_filming", created_at: "2026-11-02T08:00:00Z" }],
      post_iterations: [{ client_id: "c1", calendar_post_key: "designed", variant_angle: "Design option 1", media_urls: ["https://x/d.png"], is_selected: true, created_at: "2026-11-02T08:00:00Z" }],
    });
    const d = deps(db);
    const r = await weekPreview(d, { client_id: "c1", week_start: WEEK });
    expect(r.body).toMatchObject({ client_name: "Pay The Pyper", counts: { single: 1, carousel: 1, video: 1, copy_waits: 0, filming: 1 }, credits: 128, credits_per_clip: 128, run_id: null, credits_used: null });
    // The clip's price is Higgsfield's own, read live; reading it spends nothing.
    expect(d.quoteClip).toHaveBeenCalledTimes(1);
    expect(r.body.price_unavailable).toBeUndefined();
    expect(d.balance).not.toHaveBeenCalled();
    expect(d.startPost).not.toHaveBeenCalled();
    expect(db.tables.design_week_runs).toEqual([]);
  });

  it("counts a post whose only design was turned down with Not right, though its request is ready", async () => {
    const db = world({
      calendar_posts: [calendarPost("turned"), calendarPost("kept")],
      design_requests: [
        { id: "r1", client_id: "c1", calendar_post_key: "turned", status: "ready", created_at: "2026-11-02T08:00:00Z" },
        { id: "r2", client_id: "c1", calendar_post_key: "kept", status: "ready", created_at: "2026-11-02T08:00:00Z" },
      ],
      post_iterations: [
        { client_id: "c1", calendar_post_key: "turned", variant_angle: "Design option 1", media_urls: ["https://x/t.png"], is_selected: false, rejected_at: "2026-11-02T10:00:00Z", created_at: "2026-11-02T09:00:00Z" },
        { client_id: "c1", calendar_post_key: "kept", variant_angle: "Design option 1", media_urls: ["https://x/k.png"], is_selected: true, created_at: "2026-11-02T09:00:00Z" },
      ],
    });
    const r = await weekPreview(deps(db), { client_id: "c1", week_start: WEEK });
    expect(r.body).toMatchObject({ counts: { single: 1, carousel: 0, video: 0 } });
  });

  it("says when the video price cannot be read, and prices nothing", async () => {
    const db = world({ calendar_posts: [calendarPost("single"), calendarPost("video", { format: "Reel" })] });
    const d = deps(db, { quoteClip: vi.fn(async () => null) });
    const r = await weekPreview(d, { client_id: "c1", week_start: WEEK });
    expect(r.body).toMatchObject({ counts: { single: 1, video: 1 }, credits: null, credits_per_clip: null, price_unavailable: true });
  });

  it("counts the week's Stories on their own, as stills that need no credits", async () => {
    const db = world({ calendar_posts: [calendarPost("feed"), calendarPost("story", { format: "Story" }), calendarPost("fb-story", { format: "Story", platform: "Facebook" })] });
    const still = deps(db, { quoteClip: vi.fn(async () => null) });
    const r = await weekPreview(still, { client_id: "c1", week_start: WEEK });
    expect(r.body).toMatchObject({ counts: { single: 1, story: 2, carousel: 0, video: 0, story_platform: null }, credits: 0 });
    // A week without videos asks no price, and an unread one does not matter to it.
    expect(still.quoteClip).not.toHaveBeenCalled();
    expect(r.body.price_unavailable).toBeUndefined();
    // Stories on one network are named for it.
    const ig = world({ calendar_posts: [calendarPost("feed"), calendarPost("story", { format: "Story" })] });
    expect((await weekPreview(deps(ig), { client_id: "c1", week_start: WEEK })).body).toMatchObject({ counts: { story: 1, story_platform: calendarPost("x").platform } });
  });

  it("gives staff the credits a finished week used, from the quote recorded on each clip", async () => {
    const db = world({
      design_week_runs: [{ id: "run-1", client_id: "c1", week_start: WEEK, status: "done", posts: [], requested_by: STAFF, created_at: "2026-11-03T08:00:00Z" }],
      design_requests: [{ id: "req-v", client_id: "c1", calendar_post_key: "v", status: "ready", batch_id: "run-1", created_at: "2026-11-03T08:00:00Z" }],
      canva_finish_jobs: [
        { design_request_id: "req-v", status: "done", input: { kind: "video" }, state: {}, clip_order: { price: 128, at: "x", job_id: "hf-1", credits: 128 }, created_at: "2026-11-03T09:00:00Z" },
        // A job from before 11 Nov kept its clips in state.
        { design_request_id: "req-v", status: "done", input: { kind: "video" }, state: { credits: [{ what: "footage", job_id: "j", credits: 100, at: "x" }, { what: "clean", job_id: "k", credits: 45, at: "x" }] }, clip_order: null, created_at: "2026-11-03T09:00:00Z" },
      ],
    });
    expect((await weekPreview(deps(db), { client_id: "c1", week_start: WEEK })).body).toMatchObject({ run_id: "run-1", credits_used: 273 });
  });
});

describe("week_start", () => {
  it("queues every eligible post, named for who pressed, keeps the estimate shown, and starts at once", async () => {
    const db = world({ calendar_posts: [calendarPost("a"), calendarPost("b", { post_date: "2026-11-06" }), calendarPost("done")], post_iterations: [{ client_id: "c1", calendar_post_key: "done", variant_angle: "Design option 1", created_at: "x" }] });
    const d = deps(db);
    const r = await weekStart(d, { client_id: "c1", week_start: WEEK, estimate: { posts: 2, single: 2, carousel: 0, video: 0, credits: 0, minutes: 7, note: "ignored" } });
    expect(r.body.added).toEqual(["a", "b"]);
    expect(db.tables.design_week_runs).toHaveLength(1);
    const run = db.tables.design_week_runs[0];
    expect(run).toMatchObject({ client_id: "c1", week_start: WEEK, status: "running", requested_by: STAFF, estimate: { posts: 2, single: 2, carousel: 0, video: 0, credits: 0, minutes: 7 } });
    expect(run.posts.map((p: Row) => [p.post_key, p.state, p.added_by])).toEqual([["a", "queued", STAFF], ["b", "queued", STAFF]]);
    expect(d.woken).toBe(1);
  });

  it("returns the one running week on a double press, adding nothing; a post added later joins it", async () => {
    const db = world({ calendar_posts: [calendarPost("a")] });
    const first = await weekStart(deps(db), { client_id: "c1", week_start: WEEK });
    const second = await weekStart(deps(db, { requireStaff: async () => "person-2" }), { client_id: "c1", week_start: WEEK });
    expect(db.tables.design_week_runs).toHaveLength(1);
    expect((second.body.run as Row).id).toBe((first.body.run as Row).id);
    expect(second.body.added).toEqual([]);
    db.tables.calendar_posts.push(calendarPost("late", { post_date: "2026-11-07" }));
    const third = await weekStart(deps(db, { requireStaff: async () => "person-2" }), { client_id: "c1", week_start: WEEK });
    expect(third.body.added).toEqual(["late"]);
    expect(db.tables.design_week_runs[0].posts.find((p: Row) => p.post_key === "late").added_by).toBe("person-2");
  });

  it("designs a Story like any still post, and keeps the Stories shown in the estimate", async () => {
    const db = world({ calendar_posts: [calendarPost("story", { format: "Story" })] });
    const r = await weekStart(deps(db), { client_id: "c1", week_start: WEEK, estimate: { posts: 1, single: 0, story: 1, carousel: 0, video: 0, credits: 0, minutes: 10 } });
    expect(r.body.added).toEqual(["story"]);
    expect(db.tables.design_week_runs[0].posts[0]).toMatchObject({ post_key: "story", kind: "single", state: "queued" });
    expect(db.tables.design_week_runs[0].estimate).toEqual({ posts: 1, single: 0, story: 1, carousel: 0, video: 0, credits: 0, minutes: 10 });
  });

  it("keeps the price shown per clip in the estimate", async () => {
    const db = world({ calendar_posts: [calendarPost("v", { format: "Reel" })] });
    await weekStart(deps(db), { client_id: "c1", week_start: WEEK, estimate: { posts: 1, single: 0, story: 0, carousel: 0, video: 1, credits: 128, credits_per_clip: 128, minutes: 20 } });
    expect(db.tables.design_week_runs[0].estimate).toEqual({ posts: 1, single: 0, story: 0, carousel: 0, video: 1, credits: 128, credits_per_clip: 128, minutes: 20 });
    // A price that could not be read is not kept as a price of nothing.
    const unread = world({ calendar_posts: [calendarPost("a")] });
    await weekStart(deps(unread), { client_id: "c1", week_start: WEEK, estimate: { posts: 1, single: 1, video: 0, credits: 0, credits_per_clip: null, minutes: 10 } });
    expect(unread.tables.design_week_runs[0].estimate).toEqual({ posts: 1, single: 1, video: 0, credits: 0, minutes: 10 });
  });

  it("leaves the video posts out and says so when the price cannot be read; the next press counts them again", async () => {
    const db = world({ calendar_posts: [calendarPost("still"), calendarPost("video", { format: "Reel", post_date: "2026-11-06" })] });
    const d = deps(db, { quoteClip: vi.fn(async () => null) });
    const r = await weekStart(d, { client_id: "c1", week_start: WEEK });
    expect(d.quoteClip).toHaveBeenCalledTimes(1);
    expect(r.body).toMatchObject({ added: ["still"], left_out_no_price: 1 });
    const run = db.tables.design_week_runs[0];
    expect(run.posts.map((p: Row) => [p.post_key, p.state, p.why ?? null])).toEqual([["still", "queued", null], ["video", "left_out", "no_price"]]);
    // The still starts; the video never does.
    const pass = deps(db);
    await weekContinue(pass);
    expect(pass.started.map((s) => s.post_key)).toEqual(["still"]);
    // The price can be read again: the next press adds the video, at that price.
    const again = await weekStart(deps(db, { quoteClip: vi.fn(async () => 140) }), { client_id: "c1", week_start: WEEK });
    expect(again.body).toMatchObject({ added: ["video"], left_out_no_price: 0 });
    expect(db.tables.design_week_runs[0].posts.find((p: Row) => p.post_key === "video")).toMatchObject({ state: "queued", why: null, approved_credits: 140 });
  });

  it("makes no run when the week's only posts are videos it cannot price", async () => {
    const db = world({ calendar_posts: [calendarPost("video", { format: "Reel" })] });
    const r = await weekStart(deps(db, { quoteClip: vi.fn(async () => null) }), { client_id: "c1", week_start: WEEK });
    expect(r.body).toEqual({ run: null, added: [], left_out_no_price: 1 });
    expect(db.tables.design_week_runs).toEqual([]);
  });

  it("passes the approved price to each video post it starts, and none to a still", async () => {
    const db = world({ calendar_posts: [calendarPost("video", { format: "Reel", post_date: "2026-11-04" }), calendarPost("still", { post_date: "2026-11-06" })] });
    const press = deps(db);
    const r = await weekStart(press, { client_id: "c1", week_start: WEEK });
    expect(r.body).toMatchObject({ added: ["video", "still"], left_out_no_price: 0 });
    expect(press.quoteClip).toHaveBeenCalledTimes(1);
    const d = deps(db);
    await weekContinue(d);
    expect(d.startPost).toHaveBeenCalledWith(expect.objectContaining({ post_key: "video", approvedCredits: 128 }));
    // The pass reads no price of its own: the one approved at the press holds.
    expect(d.quoteClip).not.toHaveBeenCalled();
    db.tables.design_requests[0].stage = "designing";
    await weekContinue(d);
    expect(d.startPost).toHaveBeenLastCalledWith(expect.objectContaining({ post_key: "still", approvedCredits: null }));
  });

  it("makes no run when nothing in the week needs a design", async () => {
    const db = world({ calendar_posts: [calendarPost("t", { format: "Text only" })] });
    const d = deps(db);
    expect((await weekStart(d, { client_id: "c1", week_start: WEEK })).body).toEqual({ run: null, added: [], left_out_no_price: 0 });
    expect(d.quoteClip).not.toHaveBeenCalled();
    expect(db.tables.design_week_runs).toEqual([]);
  });
});

describe("week_continue", () => {
  it("is the system's alone", async () => {
    const db = world();
    expect((await weekContinue(deps(db, { isSystem: async () => false }))).status).toBe(403);
  });

  it("starts the soonest post through the single post's path, naming who added it, then waits while the client plans", async () => {
    const db = world({ calendar_posts: [calendarPost("later", { post_date: "2026-11-07" }), calendarPost("sooner", { post_date: "2026-11-04" })] });
    await weekStart(deps(db), { client_id: "c1", week_start: WEEK });
    const d = deps(db);
    await weekContinue(d);
    expect(d.started.map((s) => [s.post_key, s.added_by, s.batchId, s.copy])).toEqual([["sooner", STAFF, db.tables.design_week_runs[0].id, "Copy for sooner"]]);
    const sooner = db.tables.design_week_runs[0].posts.find((p: Row) => p.post_key === "sooner");
    expect(sooner).toMatchObject({ state: "started", request_id: "req-sooner" });
    // The client's request is planning: nothing more starts for it.
    await weekContinue(d);
    expect(d.started).toHaveLength(1);
    // Planned: the next one starts.
    db.tables.design_requests[0].stage = "designing";
    await weekContinue(d);
    expect(d.started.map((s) => s.post_key)).toEqual(["sooner", "later"]);
  });

  it("stops holding a client for a plan that failed 10 minutes ago, but keeps holding it for one still running", async () => {
    const db = world({ calendar_posts: [calendarPost("later", { post_date: "2026-11-07" }), calendarPost("sooner", { post_date: "2026-11-04" })] });
    await weekStart(deps(db), { client_id: "c1", week_start: WEEK });
    const d = deps(db);
    await weekContinue(d);
    expect(d.started).toHaveLength(1);
    const minutesAgo = (m: number) => new Date(NOW.getTime() - m * 60000).toISOString();
    // Still running: no error written, 11 minutes without news. The client stays held.
    db.tables.design_requests[0].updated_at = minutesAgo(11);
    await weekContinue(d);
    expect(d.started).toHaveLength(1);
    // The plan reported its failure 11 minutes ago: the next post may start.
    db.tables.design_requests[0].error = "The options could not be planned.";
    await weekContinue(d);
    expect(d.started.map((s) => s.post_key)).toEqual(["sooner", "later"]);
  });

  it("starts a queued post from its copy as it is when it starts", async () => {
    const db = world({ calendar_posts: [calendarPost("a")] });
    await weekStart(deps(db), { client_id: "c1", week_start: WEEK });
    db.tables.post_iterations.push({ client_id: "c1", calendar_post_key: "a", post_copy: "Edited after the press", media_urls: null, created_at: "2026-11-03T11:00:00Z" });
    const d = deps(db);
    await weekContinue(d);
    expect(d.started[0].copy).toBe("Edited after the press");
  });

  it("starts nothing for a client archived meanwhile, and nothing can be pressed for one", async () => {
    const db = world({ calendar_posts: [calendarPost("a")] });
    await weekStart(deps(db), { client_id: "c1", week_start: WEEK });
    db.tables.clients[0].archived_at = "2026-11-03T11:00:00Z";
    const d = deps(db);
    await weekContinue(d);
    expect(d.started).toEqual([]);
    expect(db.tables.design_week_runs[0]).toMatchObject({ status: "done" });
    expect(db.tables.design_week_runs[0].posts[0]).toMatchObject({ state: "left_out", why: "not_set_up" });
    expect((await weekStart(deps(db), { client_id: "c1", week_start: WEEK })).status).toBe(409);
  });

  it("finishes the week once nothing is queued or being prepared", async () => {
    const db = world({ calendar_posts: [calendarPost("a")] });
    await weekStart(deps(db), { client_id: "c1", week_start: WEEK });
    const d = deps(db);
    await weekContinue(d);
    expect(db.tables.design_week_runs[0].status).toBe("running");
    db.tables.design_requests[0].status = "ready";
    await weekContinue(d);
    expect(db.tables.design_week_runs[0]).toMatchObject({ status: "done" });
    expect(db.tables.design_week_runs[0].finished_at).toBeTruthy();
  });
});

describe("week_stop", () => {
  it("leaves the queued posts out; the ones being designed go on", async () => {
    const db = world({ calendar_posts: [calendarPost("a", { post_date: "2026-11-04" }), calendarPost("b")] });
    await weekStart(deps(db), { client_id: "c1", week_start: WEEK });
    await weekContinue(deps(db));
    const id = db.tables.design_week_runs[0].id;
    const r = await weekStop(deps(db), { run_id: id });
    expect((r.body.run as Row).status).toBe("stopped");
    const run = db.tables.design_week_runs[0];
    expect(run).toMatchObject({ status: "stopped", stopped_by: STAFF });
    expect(run.posts.map((p: Row) => [p.post_key, p.state, p.why ?? null])).toEqual([["a", "started", null], ["b", "left_out", "stopped"]]);
    expect(db.tables.design_requests[0].status).toBe("preparing");
  });

  it("refuses a client's own user", async () => {
    const db = world({ design_week_runs: [{ id: "run-1", client_id: "c1", week_start: WEEK, status: "running", posts: [], requested_by: STAFF }] });
    await expect(weekStop(deps(db, { requireStaff: clientUser }), { run_id: "run-1" })).rejects.toThrow(AuthzError);
    expect(db.tables.design_week_runs[0].status).toBe("running");
  });
});

describe("each video priced in the aspect its clip is made in (18 Nov 2026)", () => {
  const sizes = [
    { platform: "youtube", format: "video", width: 1920, height: 1080 },
    { platform: "instagram", format: "short_video", width: 1080, height: 1920 },
  ];
  const posts = () => [
    calendarPost("yt", { platform: "YouTube", format: "Landscape video" }),
    calendarPost("reel", { platform: "Instagram", format: "Reel" }),
    calendarPost("reel2", { platform: "Instagram", format: "Reel", post_date: "2026-11-06" }),
  ];
  const byAspect = () => vi.fn(async (aspect?: string): Promise<number | null> => (aspect === "16:9" ? 140 : 128));

  it("reads one quote per aspect, and adds each video's own price to the estimate", async () => {
    const db = world({ calendar_posts: posts(), platform_sizes: sizes });
    const d = deps(db, { quoteClip: byAspect() });
    const r = await weekPreview(d, { client_id: "c1", week_start: WEEK });
    expect(d.quoteClip).toHaveBeenCalledTimes(2);
    expect(new Set((d.quoteClip as ReturnType<typeof vi.fn>).mock.calls.map((c) => c[0]))).toEqual(new Set(["16:9", "9:16"]));
    expect(r.body).toMatchObject({ counts: { video: 3 }, credits: 140 + 128 * 2, credits_per_clip: null });
  });

  it("approves each video at its own aspect's price at the press", async () => {
    const db = world({ calendar_posts: posts(), platform_sizes: sizes });
    await weekStart(deps(db, { quoteClip: byAspect() }), { client_id: "c1", week_start: WEEK });
    const run = db.tables.design_week_runs[0].posts as Row[];
    expect(run.find((p) => p.post_key === "yt")).toMatchObject({ state: "queued", approved_credits: 140 });
    expect(run.find((p) => p.post_key === "reel")).toMatchObject({ state: "queued", approved_credits: 128 });
  });

  it("leaves out only the videos whose aspect could not be priced", async () => {
    const db = world({ calendar_posts: posts(), platform_sizes: sizes });
    const r = await weekStart(deps(db, { quoteClip: vi.fn(async (aspect?: string) => (aspect === "16:9" ? null : 128)) }), { client_id: "c1", week_start: WEEK });
    expect(r.body.left_out_no_price).toBe(1);
    expect((db.tables.design_week_runs[0].posts as Row[]).find((p) => p.post_key === "yt")).toMatchObject({ state: "left_out", why: "no_price" });
  });

  it("counts and sums only the videos whose aspect could be priced, as the press queues them", async () => {
    const db = world({ calendar_posts: posts(), platform_sizes: sizes });
    const r = await weekPreview(deps(db, { quoteClip: vi.fn(async (aspect?: string) => (aspect === "16:9" ? null : 128)) }), { client_id: "c1", week_start: WEEK });
    expect(r.body).toMatchObject({ counts: { video: 2 }, credits: 256, credits_per_clip: 128, videos_unpriced: 1 });
    expect(r.body.price_unavailable).toBeUndefined();
  });

  it("keeps the size each video was priced for, and makes it in exactly that size", async () => {
    const db = world({ calendar_posts: posts(), platform_sizes: sizes });
    await weekStart(deps(db, { quoteClip: byAspect() }), { client_id: "c1", week_start: WEEK });
    const run = db.tables.design_week_runs[0].posts as Row[];
    expect(run.find((p) => p.post_key === "yt")!.priced_size).toEqual({ platform: "youtube", format: "video", width: 1920, height: 1080 });
    const d = deps(db);
    await weekContinue(d);
    expect(d.started).toHaveLength(1);
    expect(d.started[0]).toMatchObject({ post_key: "yt", approvedCredits: 140, uploadSize: { platform: "youtube", format: "video", width: 1920, height: 1080 } });
  });

  it("asks again for a video whose size changed since its price was read, never ordering it at another aspect's price", async () => {
    const db = world({ calendar_posts: [posts()[0]], platform_sizes: sizes.map((s) => ({ ...s })) });
    await weekStart(deps(db, { quoteClip: byAspect() }), { client_id: "c1", week_start: WEEK });
    db.tables.platform_sizes.find((s: Row) => s.platform === "youtube")!.width = 1080;
    db.tables.platform_sizes.find((s: Row) => s.platform === "youtube")!.height = 1920;
    const d = deps(db);
    await weekContinue(d);
    expect(d.started).toEqual([]);
    expect(db.tables.design_week_runs[0].posts[0]).toMatchObject({ post_key: "yt", state: "left_out", why: "no_price" });
  });

  it("starts a video queued before sizes were kept only while it is still vertical, as it was priced", async () => {
    const queued = (key: string) => ({ post_key: key, kind: "video", post_at: "2026-11-05T09:00:00.000Z", state: "queued", why: null, waits_for: null, added_by: STAFF, added_at: NOW.toISOString(), request_id: null, started_at: null, approved_credits: 128 });
    const run = (key: string) => ({ id: `run-${key}`, client_id: "c1", week_start: WEEK, status: "running", posts: [queued(key)], created_at: NOW.toISOString() });
    const reel = world({ calendar_posts: [posts()[1]], platform_sizes: sizes, design_week_runs: [run("reel")] });
    const d1 = deps(reel);
    await weekContinue(d1);
    expect(d1.started[0]).toMatchObject({ post_key: "reel", approvedCredits: 128, uploadSize: { width: 1080, height: 1920 } });
    const yt = world({ calendar_posts: [posts()[0]], platform_sizes: sizes, design_week_runs: [run("yt")] });
    const d2 = deps(yt);
    await weekContinue(d2);
    expect(d2.started).toEqual([]);
    expect(yt.tables.design_week_runs[0].posts[0]).toMatchObject({ state: "left_out", why: "no_price" });
  });

  it("prices every video vertical, once, with no stored sizes", async () => {
    const db = world({ calendar_posts: posts() });
    const d = deps(db);
    const r = await weekPreview(d, { client_id: "c1", week_start: WEEK });
    expect(d.quoteClip).toHaveBeenCalledTimes(1);
    expect(r.body).toMatchObject({ credits: 128 * 3, credits_per_clip: 128 });
  });
});

// 16 Dec 2026: a long video is not made (formats.ts); the week leaves it out with its reason and prices the rest.
describe("a long video in the week", () => {
  it("is left out with its reason, and only the other videos are counted and priced", async () => {
    const sizes = [{ platform: "instagram", format: "short_video", width: 1080, height: 1920 }];
    const posts = [
      calendarPost("long", { platform: "YouTube", format: "long_video" }),
      calendarPost("reel", { platform: "Instagram", format: "Reel" }),
    ];
    const db = world({ calendar_posts: posts, platform_sizes: sizes });
    const quote = vi.fn(async () => 128);
    const r = await weekPreview(deps(db, { quoteClip: quote }), { client_id: "c1", week_start: WEEK });
    expect(r.body).toMatchObject({ counts: { video: 1 }, credits: 128 });
  });
});
