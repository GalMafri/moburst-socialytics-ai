// supabase/functions/design-request/week.ts
//
// The week's design button (Lital, 2 Nov 2026: "one button to design a whole
// week's posts, on request only, never automatic"). Spec:
// docs/superpowers/specs/2026-11-02-design-week-button-design.md
//
//   week_preview {client_id, week_start}   staff with write access: what a
//        press would design and roughly what it costs, spending nothing
//        (database reads, and Higgsfield's live price for one clip)
//   week_start {client_id, week_start, estimate}   staff with write access:
//        the week's eligible posts join its running run (made on the first
//        press); a second press adds only posts that became eligible since
//   week_stop {run_id}   staff with write access: posts not started yet are
//        left out; the ones being designed finish
//   week_continue   the system only (the design worker's minute pass): the
//        next posts of every running week start, at the pace weekRules.ts sets
//
// Every post starts through the same path a single post's "Create design"
// takes (index.ts startRequest), naming the person who added it. Free of
// Deno and network imports: index.ts hands in the database, the caller
// checks, the start, the Higgsfield balance and the clip's price, so the
// actions run against a fake database in tests.

import { type PassRun, type PassStart, type PostFacts, type RunPost, WEEK_AT_ONCE, classifyPost, currentCopyOf, keepStarts, mediaOf, mergeIntoRun, planPass, weekCounts } from "./design/weekRules.ts";
import { planningStalled } from "../_shared/design/requestRules.ts";
import { DESIGN_SETUP_STEPS, designWaitingFor, type DesignStepRow, type DesignWaitingFor } from "../_shared/design/setup.ts";
import { CLIP_CREDIT_FLOOR, creditsUsed } from "../_shared/video/credits.ts";
import { readVideoSize } from "./video/videoSizeDb.ts";
import { videoFrameOf, type VideoUploadSize } from "../_shared/video/videoSize.ts";

// deno-lint-ignore no-explicit-any
type Db = any;
// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;

export interface WeekDeps {
  db: Db;
  now: () => Date;
  wait: (ms: number) => Promise<void>;
  /** Moburst staff with write access to the client: their user id. Throws AuthzError otherwise. */
  requireStaff(clientId: string): Promise<string>;
  /** Whether the caller is the project's own system call (the operational secret, no person). */
  isSystem(): Promise<boolean>;
  /** Higgsfield credits on the account, or null when unknown. A read: nothing is spent. */
  balance(): Promise<number | null>;
  /**
   * Higgsfield's live price for a video's one clip (estimate_video_cost) in the aspect it
   * is made in (vertical when not given), or null when it could not be read.
   * A read: nothing is spent.
   */
  quoteClip(aspect?: string): Promise<number | null>;
  /**
   * Start one post the way a single post's button does: its request's id, or
   * filming when its video is filmed instead. approvedCredits is the clip's
   * price approved at the press that added a video; null for a still.
   */
  startPost(start: PassStart & { batchId: string; settings: Row; post: Row; approvedCredits: number | null; uploadSize?: VideoUploadSize | null }): Promise<{ requestId: string | null; filming: boolean }>;
  /** Start the week's next posts now, in the background (after a press). */
  wake(): void;
}

export interface Answer { status?: number; body: Record<string, unknown> }

/** How long a press or a stop waits for a pass that holds its week. */
const LEASE_TRIES = 20;
const LEASE_PAUSE_MS = 1000;
const LEASE_SECONDS = 120;
/** The run's columns screens and answers carry; the estimate stays in the database. */
const RUN_COLUMNS = "id, client_id, week_start, status, posts, requested_by, stopped_by, created_at, updated_at, finished_at";

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400_000).toISOString().slice(0, 10);
const isMonday = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) && new Date(`${day}T00:00:00Z`).getUTCDay() === 1;

// ── Reading a week ──────────────────────────────────────────────────────────

/** What the rules need about one calendar post (weekRules PostFacts). Asked post by post: a report post's key is JSON text, which an in() filter does not survive. */
async function factsOf(db: Db, clientId: string, post: Row): Promise<PostFacts> {
  const [{ data: requests }, { data: iterations }] = await Promise.all([
    db.from("design_requests").select("status, end_reason, ended_at, created_at, video_route").eq("client_id", clientId).eq("calendar_post_key", post.post_key),
    db.from("post_iterations").select("post_copy, media_urls, created_at, variant_angle, is_selected, archived_at, rejected_at")
      .eq("client_id", clientId).eq("calendar_post_key", post.post_key).order("created_at", { ascending: false }).limit(50),
  ]);
  return {
    post: { post_key: post.post_key, post_date: post.post_date, posting_time: post.posting_time ?? null, format: post.format ?? null, platform: post.platform ?? null },
    requests: requests ?? [],
    ...mediaOf(iterations ?? []),
    copy: currentCopyOf(iterations ?? [], post.copy),
  };
}

/** The week's posts, Monday to Sunday, each with its facts and whether a press would design it. */
async function readWeek(db: Db, client: Row, week: string, now: Date) {
  const { data: posts, error } = await db.from("calendar_posts").select("*").eq("client_id", client.id).gte("post_date", week).lte("post_date", addDays(week, 6)).order("post_date");
  if (error) throw new Error(`Could not read the week's posts: ${error.message}`);
  return Promise.all((posts ?? []).map(async (post: Row) => {
    const facts = await factsOf(db, client.id, post);
    return { post, facts, result: classifyPost(facts, client.timezone, now) };
  }));
}

/** What the client's setup waits for before designs can start, in the lifecycle's own words (_shared/design/setup.ts). */
async function waitingFor(db: Db, clientId: string): Promise<DesignWaitingFor> {
  const { data } = await db.from("client_lifecycle_steps").select("step, status, result").eq("client_id", clientId).in("step", [...DESIGN_SETUP_STEPS]);
  return designWaitingFor((data ?? []) as DesignStepRow[]);
}

async function setUp(db: Db, clientId: string): Promise<Row | null> {
  const { data } = await db.from("design_brand_settings").select("*").eq("client_id", clientId).maybeSingle();
  return data?.confirmed_at ? data : null;
}

async function runningRun(db: Db, clientId: string, week: string): Promise<Row | null> {
  const { data } = await db.from("design_week_runs").select(RUN_COLUMNS).eq("client_id", clientId).eq("week_start", week).eq("status", "running").maybeSingle();
  return data ?? null;
}

/** One video post's price as the press reads it: the live price of its clip, and the stored size it was read for (null: none, priced vertical). */
interface ClipPrice { price: number | null; size: VideoUploadSize | null }

/** Two stored sizes are the same row: both none, or the same platform, format and size. */
export function sameSize(a: VideoUploadSize | null | undefined, b: VideoUploadSize | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return a.platform === b.platform && a.format === b.format && a.width === b.width && a.height === b.height;
}

/**
 * The live price of each video post's clip, by post key, read once per
 * aspect the week's videos are made in (18 Nov 2026, _shared/video/videoSize.ts:
 * a YouTube video is landscape), with the stored size it was read for: each
 * video is priced in the aspect its clip is ordered in, and made in exactly
 * that size (weekContinue), so the price approved is the price spent. A
 * null price: its aspect's price could not be read.
 */
async function clipPrices(d: WeekDeps, posts: Row[]): Promise<Map<string, ClipPrice>> {
  const sizes = new Map<string, VideoUploadSize | null>();
  for (const post of posts) sizes.set(String(post.post_key), await readVideoSize(d.db, { platform: post.platform ?? null, format: post.format ?? null }));
  const quotes = new Map<string, number | null>();
  for (const size of sizes.values()) {
    const aspect = videoFrameOf(size).aspect;
    if (!quotes.has(aspect)) quotes.set(aspect, await d.quoteClip(aspect));
  }
  return new Map([...sizes].map(([key, size]) => [key, { price: quotes.get(videoFrameOf(size).aspect) ?? null, size }]));
}

/** Credits quoted on every clip and cleaning of the run's videos. */
async function creditsOfRun(db: Db, runId: string): Promise<number> {
  const { data: requests } = await db.from("design_requests").select("id").eq("batch_id", runId);
  const ids = (requests ?? []).map((r: Row) => r.id);
  if (!ids.length) return 0;
  const { data: jobs } = await db.from("canva_finish_jobs").select("state, clip_order").in("design_request_id", ids);
  return creditsUsed((jobs ?? []).map((j: Row) => ({ state: j.state, clip_order: j.clip_order })));
}

/** Run the work while holding the week's lease, waiting briefly for a pass that holds it; null when it stayed held. */
async function withLease<T>(d: WeekDeps, runId: string, work: () => Promise<T>, tries = LEASE_TRIES): Promise<T | null> {
  const name = `week:${runId}`;
  const holder = crypto.randomUUID();
  for (let i = 0; ; i++) {
    const { data: got } = await d.db.rpc("claim_worker_lease", { p_name: name, p_holder: holder, p_seconds: LEASE_SECONDS });
    if (got) break;
    if (i + 1 >= tries) return null;
    await d.wait(LEASE_PAUSE_MS);
  }
  try {
    return await work();
  } finally {
    await d.db.rpc("release_worker_lease", { p_name: name, p_holder: holder });
  }
}

const notSetUp = async (db: Db, client: Row): Promise<Answer> => ({ body: { code: "not_set_up", waiting_for: await waitingFor(db, client.id), client_name: client.name ?? null } });

async function clientOf(db: Db, clientId: string): Promise<Row | null> {
  const { data } = await db.from("clients").select("id, name, timezone, archived_at").eq("id", clientId).maybeSingle();
  return data ?? null;
}

/** An archived client gets nothing made. */
const archived: Answer = { status: 409, body: { error: "This client is archived." } };

// ── week_preview ────────────────────────────────────────────────────────────

export async function weekPreview(d: WeekDeps, body: Row): Promise<Answer> {
  const clientId = String(body.client_id || "");
  const week = String(body.week_start || "");
  if (!clientId || !isMonday(week)) return { status: 400, body: { error: "client_id and a Monday week_start are required." } };
  await d.requireStaff(clientId);
  const client = await clientOf(d.db, clientId);
  if (!client) return { status: 404, body: { error: "No such client." } };
  if (client.archived_at) return archived;
  if (!(await setUp(d.db, clientId))) return notSetUp(d.db, client);

  const running = await runningRun(d.db, clientId, week);
  const queued = new Set(((running?.posts ?? []) as RunPost[]).filter((p) => p.state === "queued").map((p) => p.post_key));
  const posts = (await readWeek(d.db, client, week, d.now())).filter((p) => !queued.has(p.post.post_key));
  const counts = weekCounts(posts.map((p) => ({ post_key: p.post.post_key, copy: p.facts.copy, result: p.result, platform: p.post.platform })));
  // The price is Higgsfield's own, read only when the week has videos, in the aspect each is made in; unread, the
  // screen says so and prices nothing.
  const videos = posts.filter((p) => p.result.in && !p.result.story && p.result.kind === "video").map((p) => p.post);
  const prices = counts.video ? await clipPrices(d, videos) : new Map<string, ClipPrice>();
  // As the press queues them: a video whose aspect could not be priced is left out, the others are counted and summed.
  const known = [...prices.values()].map((p) => p.price).filter((v): v is number => v !== null);
  const left = [...prices.values()].length - known.length;
  const unpriced = counts.video > 0 && !known.length;
  if (!unpriced && left > 0) counts.video = known.length;
  // One price for every clip of the week (every video in one aspect, or priced the same): that price; otherwise none.
  const distinct = [...new Set(known)];
  const perClip = !unpriced && distinct.length === 1 ? distinct[0] : null;
  const { data: latest } = await d.db.from("design_week_runs").select("id").eq("client_id", clientId).eq("week_start", week).order("created_at", { ascending: false }).limit(1).maybeSingle();
  return {
    body: {
      client_name: client.name ?? null,
      week_start: week,
      counts,
      credits: unpriced ? null : known.reduce<number>((sum, v) => sum + v, 0),
      credits_per_clip: perClip,
      ...(unpriced ? { price_unavailable: true } : {}),
      // Videos left out of a press now because their aspect's price could not be read; the others go ahead.
      ...(!unpriced && left > 0 ? { videos_unpriced: left } : {}),
      run_id: latest?.id ?? null,
      credits_used: latest ? await creditsOfRun(d.db, latest.id) : null,
    },
  };
}

// ── week_start ──────────────────────────────────────────────────────────────

/** The estimate staff were shown at the press, kept as numbers only; a price that could not be read is left out. */
function estimateOf(raw: unknown): Record<string, number> | null {
  if (!raw || typeof raw !== "object") return null;
  const out: Record<string, number> = {};
  for (const k of ["posts", "single", "story", "carousel", "video", "credits", "credits_per_clip", "minutes"]) {
    const v = (raw as Row)[k];
    if (v === null || v === undefined || v === "") continue;
    const n = Number(v);
    if (Number.isFinite(n) && n >= 0) out[k] = Math.round(n * 100) / 100;
  }
  return Object.keys(out).length ? out : null;
}

export async function weekStart(d: WeekDeps, body: Row): Promise<Answer> {
  const clientId = String(body.client_id || "");
  const week = String(body.week_start || "");
  if (!clientId || !isMonday(week)) return { status: 400, body: { error: "client_id and a Monday week_start are required." } };
  const userId = await d.requireStaff(clientId);
  const client = await clientOf(d.db, clientId);
  if (!client) return { status: 404, body: { error: "No such client." } };
  if (client.archived_at) return archived;
  if (!(await setUp(d.db, clientId))) return notSetUp(d.db, client);

  const now = d.now();
  const inWeek = (await readWeek(d.db, client, week, now)).filter((p) => p.result.in);
  const eligible = inWeek.flatMap((p) => (p.result.in ? [{ post_key: p.post.post_key, kind: p.result.kind, postAt: p.result.postAt }] : []));
  // Each video joins at Higgsfield's live price for its clip in the aspect it is made in, read once per aspect for
  // the press; unread, the videos wait for the next press.
  const prices = await clipPrices(d, inWeek.filter((p) => p.result.in && p.result.kind === "video").map((p) => p.post));
  const price = (key: string) => prices.get(key)?.price ?? null;
  const sizeOf = (key: string) => prices.get(key)?.size ?? null;

  const addTo = async (run: Row): Promise<Answer> => {
    const merged = await withLease(d, run.id, async () => {
      const current = await runningRun(d.db, clientId, week);
      if (!current) return null;
      const { posts, added, noPrice } = mergeIntoRun((current.posts ?? []) as RunPost[], eligible, userId, now, price, sizeOf);
      if (!added.length && !noPrice.length) return { run: current, added, left_out_no_price: 0 };
      const { data: written } = await d.db.from("design_week_runs").update({ posts, updated_at: now.toISOString() })
        .eq("id", current.id).eq("status", "running").select(RUN_COLUMNS);
      return { run: written?.[0] ?? { ...current, posts }, added, left_out_no_price: noPrice.length };
    });
    // Held by a pass that outlasted the wait: the browser sends the press again quietly.
    if (merged === null) return { status: 503, body: { error: "The week is being updated." } };
    if (merged.added.length) d.wake();
    return { body: merged };
  };

  const running = await runningRun(d.db, clientId, week);
  if (running) return addTo(running);
  const { posts, added, noPrice } = mergeIntoRun([], eligible, userId, now, price, sizeOf);
  // Nothing to design now (or only videos that could not be priced): no run is made.
  if (!added.length) return { body: { run: null, added: [], left_out_no_price: noPrice.length } };

  const { data: created, error } = await d.db.from("design_week_runs").insert({
    client_id: clientId, week_start: week, status: "running", posts, estimate: estimateOf(body.estimate), requested_by: userId,
  }).select(RUN_COLUMNS).single();
  if (error) {
    // Two presses at once: the unique index let one through; this press adds to it.
    const raced = await runningRun(d.db, clientId, week);
    if (raced) return addTo(raced);
    throw new Error(`Could not start designing the week: ${error.message}`);
  }
  d.wake();
  return { body: { run: created, added, left_out_no_price: noPrice.length } };
}

// ── week_stop ───────────────────────────────────────────────────────────────

export async function weekStop(d: WeekDeps, body: Row): Promise<Answer> {
  const { data: run } = await d.db.from("design_week_runs").select(RUN_COLUMNS).eq("id", String(body.run_id || "")).maybeSingle();
  if (!run) return { status: 404, body: { error: "No such week." } };
  const userId = await d.requireStaff(run.client_id);
  if (run.status !== "running") return { body: { run } };
  const stopped = await withLease(d, run.id, async () => {
    const { data: current } = await d.db.from("design_week_runs").select(RUN_COLUMNS).eq("id", run.id).maybeSingle();
    if (!current || current.status !== "running") return current;
    const now = d.now().toISOString();
    const posts = ((current.posts ?? []) as RunPost[]).map((p) => (p.state === "queued" ? { ...p, state: "left_out" as const, why: "stopped" as const, waits_for: null } : p));
    const { data: written } = await d.db.from("design_week_runs").update({ status: "stopped", stopped_by: userId, posts, finished_at: now, updated_at: now })
      .eq("id", run.id).eq("status", "running").select(RUN_COLUMNS);
    return written?.[0] ?? current;
  });
  if (stopped === null) return { status: 503, body: { error: "The week is being updated." } };
  return { body: { run: stopped } };
}

// ── week_continue ───────────────────────────────────────────────────────────

/**
 * One pass over every running week: queued posts are checked again and the
 * next ones start (weekRules.ts planPass); a week with nothing queued and
 * nothing being prepared is done. Each week is held under its lease for the
 * pass, so two passes never start the same post.
 */
export async function weekContinue(d: WeekDeps): Promise<Answer> {
  if (!(await d.isSystem())) return { status: 403, body: { error: "Not allowed." } };
  const { data: open } = await d.db.from("design_week_runs").select(RUN_COLUMNS).eq("status", "running").order("created_at").limit(20);
  if (!open?.length) return { body: { runs: 0, started: 0 } };

  const held: Array<{ run: Row; holder: string }> = [];
  for (const run of open) {
    const holder = crypto.randomUUID();
    const { data: got } = await d.db.rpc("claim_worker_lease", { p_name: `week:${run.id}`, p_holder: holder, p_seconds: LEASE_SECONDS });
    if (got) held.push({ run, holder });
  }
  let started = 0;
  try {
    if (!held.length) return { body: { runs: 0, started: 0 } };
    const now = d.now();
    const runs = held.map((h) => h.run);
    const clientIds = [...new Set(runs.map((r) => String(r.client_id)))];

    // Every request being prepared, across clients: week posts take places, and a client planning waits.
    const { data: preparing } = await d.db.from("design_requests").select("id, client_id, stage, status, updated_at, batch_id, error").eq("status", "preparing").limit(1000);
    const live = (preparing ?? []) as Row[];
    const moving = live.filter((r) => r.batch_id && !planningStalled(r as { status: string; stage: string; updated_at: string; error?: string | null }, now)).length;
    const planning = new Set(live.filter((r) => r.stage === "planning" && !planningStalled(r as { status: string; stage: string; updated_at: string; error?: string | null }, now)).map((r) => String(r.client_id)));

    const [{ data: clients }, { data: settingsRows }, { data: plans }] = await Promise.all([
      d.db.from("clients").select("id, name, timezone, archived_at").in("id", clientIds),
      d.db.from("design_brand_settings").select("*").in("client_id", clientIds),
      d.db.from("calendar_plans").select("client_id, week_start, pending_revision").in("client_id", clientIds),
    ]);
    const zones = new Map<string, string | null>((clients ?? []).map((c: Row) => [String(c.id), c.timezone ?? null]));
    // A client archived meanwhile gets nothing more made: its queued posts leave, as when its settings are gone.
    const active = new Set((clients ?? []).filter((c: Row) => !c.archived_at).map((c: Row) => String(c.id)));
    const settings = new Map<string, Row>((settingsRows ?? []).filter((s: Row) => s.confirmed_at && active.has(String(s.client_id))).map((s: Row) => [String(s.client_id), s]));
    // Nothing starts while the week's revision is queued or running.
    const revising = new Set((plans ?? []).filter((p: Row) => p.pending_revision).map((p: Row) => `${p.client_id}|${String(p.week_start).slice(0, 10)}`));

    // Each queued post, read again now; a post moved out of the week or off the calendar has left.
    const facts = new Map<string, PostFacts | null>();
    const rows = new Map<string, Row>();
    for (const run of runs) {
      for (const p of (run.posts ?? []) as RunPost[]) {
        if (p.state !== "queued") continue;
        const key = `${run.client_id}|${p.post_key}`;
        const { data: post } = await d.db.from("calendar_posts").select("*").eq("client_id", run.client_id).eq("post_key", p.post_key).maybeSingle();
        const inWeek = post && post.post_date >= run.week_start && post.post_date <= addDays(String(run.week_start).slice(0, 10), 6);
        facts.set(key, inWeek ? await factsOf(d.db, run.client_id, post) : null);
        if (inWeek) rows.set(key, post);
      }
    }
    const videoQueued = runs.some((r) => ((r.posts ?? []) as RunPost[]).some((p) => p.state === "queued" && p.kind === "video"));
    const balance = videoQueued ? await d.balance() : null;

    const pass = planPass({
      now,
      room: Math.max(0, WEEK_AT_ONCE - moving),
      runs: runs.map((r): PassRun => ({ id: r.id, client_id: String(r.client_id), posts: (r.posts ?? []) as RunPost[], revising: revising.has(`${r.client_id}|${String(r.week_start).slice(0, 10)}`) })),
      facts,
      zones,
      planning,
      preparing: new Set(live.map((r) => String(r.id))),
      settings: new Set(settings.keys()),
      // An unread balance does not hold a clip back: the video worker checks it again before the footage.
      clipAffordable: balance === null || balance >= CLIP_CREDIT_FLOOR,
    });

    for (const s of pass.starts) {
      const posts = pass.runs.get(s.runId) ?? [];
      const entry = posts.find((p) => p.post_key === s.post_key);
      try {
        // A video carries the price approved at the press that added it; the clip step orders at that price or less.
        const approvedCredits = s.kind === "video" ? entry?.approved_credits ?? null : null;
        const post = rows.get(`${s.client_id}|${s.post_key}`)!;
        // And it is made in exactly the size it was priced for. A size that changed since (or a post queued
        // before sizes were kept, unless it is still vertical, as it was priced) is priced again at the next press.
        let uploadSize: VideoUploadSize | null | undefined;
        if (s.kind === "video") {
          const current = await readVideoSize(d.db, { platform: post?.platform ?? null, format: post?.format ?? null });
          const priced = entry?.priced_size;
          const same = priced === undefined ? videoFrameOf(current).aspect === videoFrameOf(null).aspect : sameSize(priced as VideoUploadSize | null, current);
          if (!same) {
            if (entry) Object.assign(entry, { state: "left_out", why: "no_price", waits_for: null });
            continue;
          }
          uploadSize = priced === undefined ? current : (priced as VideoUploadSize | null);
        }
        const out = await d.startPost({ ...s, batchId: s.runId, settings: settings.get(s.client_id)!, post, approvedCredits, ...(uploadSize !== undefined ? { uploadSize } : {}) });
        if (entry) Object.assign(entry, { state: out.filming ? "filming" : "started", request_id: out.requestId, started_at: now.toISOString(), waits_for: null, why: null });
        started++;
      } catch (e) {
        // Left queued: the next pass starts it.
        console.error(`[design-request] week ${s.runId} post ${s.post_key}:`, e instanceof Error ? e.message : e);
      }
    }

    for (const run of runs) {
      const posts = pass.runs.get(run.id) ?? [];
      const finished = pass.finished.includes(run.id);
      const at = new Date().toISOString();
      const { data: written } = await d.db.from("design_week_runs")
        .update({ posts, updated_at: at, ...(finished ? { status: "done", finished_at: at } : {}) })
        .eq("id", run.id).eq("status", "running").select("id");
      if (written?.length) continue;
      // Stopped meanwhile: the stop stands, with the posts this pass did start.
      const { data: stored } = await d.db.from("design_week_runs").select("posts").eq("id", run.id).maybeSingle();
      if (stored) await d.db.from("design_week_runs").update({ posts: keepStarts((stored.posts ?? []) as RunPost[], posts), updated_at: at }).eq("id", run.id);
    }
    return { body: { runs: runs.length, started } };
  } finally {
    for (const h of held) await d.db.rpc("release_worker_lease", { p_name: `week:${h.run.id}`, p_holder: h.holder });
  }
}
