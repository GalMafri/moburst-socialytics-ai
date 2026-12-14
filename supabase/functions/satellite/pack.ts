// supabase/functions/satellite/pack.ts
//
// The designs for a Satellite week, one satellite_pack job per ready week (spec:
// docs/superpowers/specs/2026-12-09-satellite-publisher-design.md, section 4). The week planner queues it
// (_shared/calendar/runWeek.ts queueSatellitePack) with the week's plan_id. Each run:
//   1. while Satellite spending is off or the site is paused, makes nothing: before any design of the week was
//      made the job ends skipped; after, it ends with its callback as usual;
//   2. makes text cards (_shared/satellite/cards/make.ts) for up to 3 of the week's posts that have no design yet,
//      for the person who linked the site; with more left it comes back in a minute. A video post (a paid clip) is
//      never designed here. A post whose cards fail is tried once more in a later run (the job's payload keeps the
//      count), then reported with no design, so one bad post never holds the rest of the week;
//   3. while a design request from before the cards (design-request) is still preparing, comes back every 10
//      minutes, for up to 3 hours after the job was queued;
//   4. then calls the site's callback_url once with week.ready and ends done.
// Satellites hears about every week that got as far as a design: when a read fails on the job's last attempt, the
// posts as they stand are reported and the week ends done with its callback. A waiting run is deferred, so the
// worker does not count it as an attempt. The card words are paid for under the post's client (satellite.card_text).
// A callback that is not delivered is reported in the result and never tried again here.

import type { JobOutcome, ScheduledJob } from "../_shared/scheduled-jobs/types.ts";
import { deliverOnce } from "../_shared/api/callback.ts";
import { copyHash, OPEN_REQUEST, readPostFacts, satellitePostStatus } from "../_shared/satellite/status.ts";
import { SPEND_OFF, spendOn } from "../_shared/satellite/spend.ts";
import { isVideoPost } from "../_shared/satellite/video.ts";
import { makeCards, type CardOptions, type CardPost } from "../_shared/satellite/cards/make.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export const PAUSED = "The site is paused in Satellites.";
const NOT_SATELLITE = "This client is not a linked Satellite site.";
const ARCHIVED = "The client is archived.";
const NO_PLAN = "The job names no week.";
const NO_WEEK = "The week is gone or was canceled.";
const LEFT = "The posts left have no design.";

/** The most posts given cards in one run. */
export const CARDS_PER_RUN = 3;
/** The tries a post's cards get before the post is reported with no design. */
export const CARD_TRIES = 2;
/** After this long a run starts no new post's cards (each takes tens of seconds; the edge limit is about 150 s). */
const RUN_BUDGET_MS = 45_000;
/** When a run that left posts to design comes back. */
const NEXT_STARTS_MS = 60_000;
/** How often the open requests are checked. */
const CHECK_MS = 10 * 60_000;
/** How long after the job was queued the open requests are waited for. */
const WAIT_LIMIT_MS = 3 * 3_600_000;

/** Everything the pack calls outside the database, so the tests can stand in for it. */
export interface PackDeps {
  now(): Date;
  /** Makes a post's text cards and puts them on the post (cards/make.ts). */
  makeCards(db: Db, post: CardPost, opts: CardOptions): Promise<{ iterationId: string; slides: number }>;
  deliverOnce(url: string, payload: unknown, keyHash: string | null): Promise<{ status: number | null; error: string | null }>;
}

export function livePackDeps(_db: Db): PackDeps {
  return { now: () => new Date(), makeCards: (db, post, opts) => makeCards(db, post, opts), deliverOnce: (url, payload, keyHash) => deliverOnce(url, payload, keyHash) };
}

interface SiteRow {
  site_id: number; paused: boolean; review_required: boolean; callback_url: string | null; callback_key_hash: string | null; linked_by: string;
  clients: { archived_at: string | null } | null;
}
interface PostRow { id: string; post_key: string; platform: string; format: string | null; copy: string | null; hashtags: string[] | null; cta: string | null }

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const later = (now: Date, ms: number) => new Date(now.getTime() + ms).toISOString();
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The week a job is for: the site, the week's start and its posts. */
interface Week { clientId: string; site: SiteRow; weekStart: string; posts: PostRow[] }

/** The site, the plan and the week's posts, or the outcome when there is no week to work on. */
async function readWeek(db: Db, job: ScheduledJob): Promise<Week | JobOutcome> {
  const clientId = job.client_id;
  const { data: site, error: siteErr } = await db.from("satellite_sites")
    .select("site_id, paused, review_required, callback_url, callback_key_hash, linked_by, clients(archived_at)").eq("client_id", clientId).maybeSingle();
  if (siteErr) throw new Error(`Could not read the Satellite site: ${siteErr.message}`);
  if (!site) return { status: "skipped", reason: NOT_SATELLITE };
  if ((site as SiteRow).clients?.archived_at) return { status: "skipped", reason: ARCHIVED };

  const planId = job.payload?.plan_id;
  if (typeof planId !== "string" || !planId) return { status: "failed", reason: NO_PLAN };
  const { data: plan, error: planErr } = await db.from("calendar_plans").select("id, week_start, canceled_at").eq("id", planId).eq("client_id", clientId).maybeSingle();
  if (planErr) throw new Error(`Could not read the week: ${planErr.message}`);
  // A week with no start date is treated as gone, so the callback never says null.
  if (!plan || plan.canceled_at || typeof plan.week_start !== "string" || !plan.week_start) return { status: "skipped", reason: NO_WEEK };

  const { data: postRows, error: postErr } = await db.from("calendar_posts").select("id, post_key, platform, format, copy, hashtags, cta")
    .eq("client_id", clientId).eq("plan_id", planId).order("post_date", { ascending: true }).order("post_key", { ascending: true });
  if (postErr) throw new Error(`Could not read the week's posts: ${postErr.message}`);
  return { clientId, site: site as SiteRow, weekStart: plan.week_start, posts: (postRows ?? []) as PostRow[] };
}

const isWeek = (w: Week | JobOutcome): w is Week => "posts" in w;

type Failures = Record<string, { tries: number; error: string }>;
/** The failed tries of each post's cards so far, as the job's payload keeps them. */
function failuresOf(job: ScheduledJob): Failures {
  const raw = job.payload?.card_failures;
  const out: Failures = {};
  if (raw && typeof raw === "object") {
    for (const [key, v] of Object.entries(raw as Record<string, unknown>)) {
      const f = v as { tries?: unknown; error?: unknown };
      if (typeof f?.tries === "number") out[key] = { tries: f.tries, error: typeof f.error === "string" ? f.error : "" };
    }
  }
  return out;
}

export async function runSatellitePack(db: Db, job: ScheduledJob, deps: PackDeps = livePackDeps(db)): Promise<JobOutcome> {
  try {
    return await pack(db, job, deps);
  } catch (e) {
    // While attempts remain the worker tries again. On the last one Satellites still hears about the week.
    if (job.attempts < job.max_attempts) throw e;
    const reason = message(e);
    try {
      const week = await readWeek(db, job);
      if (!isWeek(week)) return { status: "failed", reason };
      return await finish(db, week, deps, [reason, LEFT]);
    } catch (again) {
      const why = message(again);
      return { status: "failed", reason: why === reason ? reason : `${reason} The week could not be finished: ${why}` };
    }
  }
}

async function pack(db: Db, job: ScheduledJob, deps: PackDeps): Promise<JobOutcome> {
  // The switch first. Off (or the site paused) starts nothing, but a week with designs started still ends with its callback.
  const on = await spendOn(db);
  const week = await readWeek(db, job);
  if (!isWeek(week)) return week;
  const { clientId, site, posts } = week;
  const stop = !on ? SPEND_OFF : site.paused ? PAUSED : null;
  const keys = posts.map((p) => p.post_key);

  // A post counts as designed once it has a design in use with a picture, or any design request (from before the
  // cards), open or closed.
  let requests: Array<{ calendar_post_key: string; status: string }> = [];
  let designed: string[] = [];
  if (keys.length) {
    const [req, its] = await Promise.all([
      db.from("design_requests").select("calendar_post_key, status").eq("client_id", clientId).in("calendar_post_key", keys),
      db.from("post_iterations").select("calendar_post_key, media_urls").eq("client_id", clientId).in("calendar_post_key", keys).eq("is_selected", true).is("archived_at", null),
    ]);
    if (req.error) throw new Error(`Could not read the week's design requests: ${req.error.message}`);
    if (its.error) throw new Error(`Could not read the week's designs: ${its.error.message}`);
    requests = req.data ?? [];
    designed = ((its.data ?? []) as Array<{ calendar_post_key: string; media_urls: string[] | null }>).filter((r) => Array.isArray(r.media_urls) && r.media_urls.length).map((r) => r.calendar_post_key);
  }
  const started = new Set([...requests.map((r) => r.calendar_post_key), ...designed]);
  if (stop && !started.size) return { status: "skipped", reason: stop };
  // Never designed, and reported with no design: a post with no copy (nothing to design from), a video post, and a
  // post whose cards failed CARD_TRIES times (the job's payload keeps the count, so one bad post never holds the week).
  const failures = failuresOf(job);
  const gaveUp = (p: PostRow) => (failures[p.post_key]?.tries ?? 0) >= CARD_TRIES;
  const toMake = stop ? [] : posts.filter((p) => !started.has(p.post_key) && p.copy?.trim() && !isVideoPost(p.format, p.platform) && !gaveUp(p));

  // Up to CARDS_PER_RUN posts, and no new post once the run has used its time, so a slow model never runs the
  // request past the edge limit.
  const began = deps.now().getTime();
  let tried = 0;
  for (const p of toMake.slice(0, CARDS_PER_RUN)) {
    if (tried > 0 && deps.now().getTime() - began > RUN_BUDGET_MS) break;
    tried += 1;
    try {
      await deps.makeCards(db, { id: p.id, client_id: clientId, post_key: p.post_key, platform: p.platform, format: p.format, copy: p.copy }, { actAs: site.linked_by, actor: "schedule", executionId: job.id });
      started.add(p.post_key);
    } catch (e) {
      failures[p.post_key] = { tries: (failures[p.post_key]?.tries ?? 0) + 1, error: message(e).slice(0, 300) };
    }
  }

  const now = deps.now();
  // The failures go back to the job only when there are any; an outcome with no payload leaves the job's as it is.
  const payload = Object.keys(failures).length ? { ...(job.payload ?? {}), card_failures: failures } : undefined;
  const left = toMake.filter((p) => !started.has(p.post_key) && !gaveUp(p));
  if (left.length) {
    // Every run makes a post's cards or counts a try against one, so the job always moves on.
    return { status: "queued", reason: `Made the cards of ${posts.filter((p) => started.has(p.post_key)).length} of ${posts.length} posts.`, available_at: later(now, NEXT_STARTS_MS), deferred: true, ...(payload ? { payload } : {}) };
  }
  const open = requests.filter((r) => r.status === OPEN_REQUEST).length;
  // A job whose queued time cannot be read stops waiting at once rather than waiting for ever.
  const waitedOut = !(now.getTime() - Date.parse(job.created_at) < WAIT_LIMIT_MS);
  if (open > 0 && !waitedOut) {
    return { status: "queued", reason: `Waiting for ${plural(open, "design")} to finish.`, available_at: later(now, CHECK_MS), deferred: true };
  }
  const reasons: string[] = [];
  const notStarted = posts.filter((p) => !started.has(p.post_key)).length;
  if (stop && notStarted) reasons.push(`${stop} ${plural(notStarted, "post")} ${notStarted === 1 ? "was" : "were"} not designed.`);
  if (open > 0) reasons.push("Stopped waiting after 3 hours.");
  const failed = posts.filter((p) => !started.has(p.post_key) && gaveUp(p));
  if (failed.length) reasons.push(`The cards of ${plural(failed.length, "post")} could not be made. ${failed.map((p) => `${p.post_key}: ${failures[p.post_key].error}`).join(" ")}`);
  return finish(db, week, deps, reasons, payload);
}

/** The week.ready callback, once, and the job's end. Each reason given is a sentence of the outcome's reason. */
async function finish(db: Db, week: Week, deps: PackDeps, reasons: string[], payload?: Record<string, unknown>): Promise<JobOutcome> {
  const { clientId, site, weekStart, posts } = week;
  // Each post's status as the API gives it (satellite/status.ts): its design in use, open request, review and result.
  const facts = await readPostFacts(db, posts.map((p) => ({ id: p.id, client_id: clientId, post_key: p.post_key })), "the week's");
  const statuses = await Promise.all(posts.map(async (p) => {
    const f = facts.get(p.id)!;
    return { id: p.id, status: satellitePostStatus({ copyHash: await copyHash(p), selected: f.selected, openRequest: f.openRequest, review: f.review, result: f.result, reviewRequired: site.review_required !== false }) };
  }));
  const withDesign = posts.filter((p) => facts.get(p.id)!.selected).length;
  const result: Record<string, unknown> = { posts: posts.length, with_design: withDesign, without_design: posts.length - withDesign, notified: false };
  if (site.callback_url) {
    const sent = await deps.deliverOnce(site.callback_url, { event: "week.ready", site_id: site.site_id, week_start: weekStart, posts: statuses }, site.callback_key_hash ?? null);
    result.notified = !sent.error;
    if (sent.error) result.callback_error = sent.error;
  }
  const outcome: JobOutcome = { status: "done", result };
  if (reasons.length) outcome.reason = reasons.join(" ");
  if (payload) outcome.payload = payload;
  return outcome;
}
