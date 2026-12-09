// supabase/functions/satellite/pack.ts
//
// The designs for a Satellite week, one satellite_pack job per ready week (spec:
// docs/superpowers/specs/2026-12-09-satellite-publisher-design.md, section 4). The week planner queues it
// (_shared/calendar/runWeek.ts queueSatellitePack) with the week's plan_id. Each run:
//   1. ends skipped while Satellite spending is off (the switch is read first) or the site is paused;
//   2. starts a design for up to 6 of the week's posts that have no design request yet, through design-request's
//      create, the Create design path, acting as the person who linked the site; with more left it comes back in
//      a minute;
//   3. once every post has a request, comes back every 10 minutes while one is still preparing, for up to 3 hours
//      after the job was queued;
//   4. then calls the site's callback_url once with week.ready and ends done.
// A waiting run is deferred, so the worker does not count it as an attempt. design-request makes the designs under
// its own cost context, for the client id in the body. A callback that is not delivered is reported in the result
// and never tried again here.

import type { JobOutcome, ScheduledJob } from "../_shared/scheduled-jobs/types.ts";
import { callEnvFromDeno, type CallResult } from "../_shared/invoke.ts";
import { makeActionDeps } from "../_shared/socialytics-api/action-deps.ts";
import { deliverOnce } from "../_shared/api/callback.ts";
import { SPEND_OFF, spendOn } from "./spend.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export const PAUSED = "The site is paused in Satellites.";
export const NOT_SET_UP = "The site's designs are not set up yet.";
const NOT_SATELLITE = "This client is not a linked Satellite site.";
const ARCHIVED = "The client is archived.";
const NO_PLAN = "The job names no week.";
const NO_WEEK = "The week is gone or was canceled.";

/** The most designs started in one run. */
export const STARTS_PER_RUN = 6;
/** When a run that left posts to start comes back. */
const NEXT_STARTS_MS = 60_000;
/** How often the open requests are checked. */
const CHECK_MS = 10 * 60_000;
/** How long after the job was queued the open requests are waited for. */
const WAIT_LIMIT_MS = 3 * 3_600_000;

/** The design request state of a request still being worked on; every other state is closed. */
const OPEN = "preparing";

export type PackPostStatus = "ready" | "needs_review" | "no_design";

/** A post's status in the week.ready callback, from whether it has a design and whether the site reviews posts. */
export function packPostStatus(hasDesign: boolean, reviewRequired: boolean): PackPostStatus {
  if (!hasDesign) return "no_design";
  return reviewRequired ? "needs_review" : "ready";
}

/** Everything the pack calls outside the database, so the tests can stand in for it. */
export interface PackDeps {
  now(): Date;
  /** An internal function, called as the project acting for the person. */
  call(name: string, body: unknown, actAs: string): Promise<CallResult>;
  deliverOnce(url: string, payload: unknown, keyHash: string | null): Promise<{ status: number | null; error: string | null }>;
}

export function livePackDeps(db: Db): PackDeps {
  const actions = makeActionDeps(db, callEnvFromDeno());
  return { now: () => new Date(), call: actions.call, deliverOnce: (url, payload, keyHash) => deliverOnce(url, payload, keyHash) };
}

interface SiteRow {
  site_id: number; paused: boolean; review_required: boolean; callback_url: string | null; callback_key_hash: string | null; linked_by: string;
  clients: { archived_at: string | null } | null;
}
interface PostRow { id: string; post_key: string; platform: string; format: string | null; copy: string | null }

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const later = (now: Date, ms: number) => new Date(now.getTime() + ms).toISOString();

export async function runSatellitePack(db: Db, job: ScheduledJob, deps: PackDeps = livePackDeps(db)): Promise<JobOutcome> {
  // The switch first: while it is off nothing is read and nothing is spent.
  if (!(await spendOn(db))) return { status: "skipped", reason: SPEND_OFF };
  const clientId = job.client_id;
  const { data: site, error: siteErr } = await db.from("satellite_sites")
    .select("site_id, paused, review_required, callback_url, callback_key_hash, linked_by, clients(archived_at)").eq("client_id", clientId).maybeSingle();
  if (siteErr) throw new Error(`Could not read the Satellite site: ${siteErr.message}`);
  if (!site) return { status: "skipped", reason: NOT_SATELLITE };
  const s = site as SiteRow;
  if (s.clients?.archived_at) return { status: "skipped", reason: ARCHIVED };
  if (s.paused) return { status: "skipped", reason: PAUSED };

  const planId = job.payload?.plan_id;
  if (typeof planId !== "string" || !planId) return { status: "failed", reason: NO_PLAN };
  const { data: plan, error: planErr } = await db.from("calendar_plans").select("id, week_start, canceled_at").eq("id", planId).eq("client_id", clientId).maybeSingle();
  if (planErr) throw new Error(`Could not read the week: ${planErr.message}`);
  if (!plan || plan.canceled_at) return { status: "skipped", reason: NO_WEEK };

  const { data: postRows, error: postErr } = await db.from("calendar_posts").select("id, post_key, platform, format, copy")
    .eq("client_id", clientId).eq("plan_id", planId).order("post_date", { ascending: true }).order("post_key", { ascending: true });
  if (postErr) throw new Error(`Could not read the week's posts: ${postErr.message}`);
  const posts = (postRows ?? []) as PostRow[];
  const keys = posts.map((p) => p.post_key);

  // A post counts as started once it has any design request, open or closed.
  let requests: Array<{ calendar_post_key: string; status: string }> = [];
  if (keys.length) {
    const { data, error } = await db.from("design_requests").select("calendar_post_key, status").eq("client_id", clientId).in("calendar_post_key", keys);
    if (error) throw new Error(`Could not read the week's design requests: ${error.message}`);
    requests = data ?? [];
  }
  const started = new Set(requests.map((r) => r.calendar_post_key));
  // A post with no copy has nothing to design from, and is reported with no design.
  const toStart = posts.filter((p) => !started.has(p.post_key) && p.copy?.trim());

  const batch = toStart.slice(0, STARTS_PER_RUN);
  for (const p of batch) {
    const r = await deps.call("design-request", { action: "create", client_id: clientId, calendar_post_key: p.post_key, platform: p.platform, format: p.format, post_copy: p.copy }, s.linked_by);
    // A refusal is thrown, so the worker tries the job again; the posts started so far are not started twice.
    if (!r.ok) throw new Error(`A design could not be started (${r.status}): ${(r.data as { error?: string } | null)?.error ?? r.text.slice(0, 200)}`);
    if ((r.data as { code?: string } | null)?.code === "not_set_up") return { status: "failed", reason: NOT_SET_UP };
  }

  const now = deps.now();
  if (toStart.length > batch.length) {
    return { status: "queued", reason: `Started ${started.size + batch.length} of ${posts.length} designs.`, available_at: later(now, NEXT_STARTS_MS), deferred: true };
  }
  const open = batch.length + requests.filter((r) => r.status === OPEN).length;
  // A job whose queued time cannot be read stops waiting at once rather than waiting for ever.
  const waitedOut = !(now.getTime() - Date.parse(job.created_at) < WAIT_LIMIT_MS);
  if (open > 0 && !waitedOut) {
    return { status: "queued", reason: `Waiting for ${plural(open, "design")} to finish.`, available_at: later(now, CHECK_MS), deferred: true };
  }
  return finish(db, s, clientId, String(plan.week_start), posts, deps, open > 0);
}

/** The week.ready callback, once, and the job's end. */
async function finish(db: Db, site: SiteRow, clientId: string, weekStart: string, posts: PostRow[], deps: PackDeps, waitedOut: boolean): Promise<JobOutcome> {
  const designed = new Set<string>();
  if (posts.length) {
    // The design in use: the post's selected iteration that is not archived, with media.
    const { data, error } = await db.from("post_iterations").select("calendar_post_key, media_urls")
      .eq("client_id", clientId).in("calendar_post_key", posts.map((p) => p.post_key)).eq("is_selected", true).is("archived_at", null);
    if (error) throw new Error(`Could not read the week's designs: ${error.message}`);
    for (const i of (data ?? []) as Array<{ calendar_post_key: string; media_urls: string[] | null }>) {
      if (Array.isArray(i.media_urls) && i.media_urls.length) designed.add(i.calendar_post_key);
    }
  }
  const statuses = posts.map((p) => ({ id: p.id, status: packPostStatus(designed.has(p.post_key), site.review_required !== false) }));
  const withDesign = posts.filter((p) => designed.has(p.post_key)).length;
  const result: Record<string, unknown> = { posts: posts.length, with_design: withDesign, without_design: posts.length - withDesign, notified: false };
  if (site.callback_url) {
    const sent = await deps.deliverOnce(site.callback_url, { event: "week.ready", site_id: site.site_id, week_start: weekStart, posts: statuses }, site.callback_key_hash ?? null);
    result.notified = !sent.error;
    if (sent.error) result.callback_error = sent.error;
  }
  const outcome: JobOutcome = { status: "done", result };
  if (waitedOut) outcome.reason = `Stopped waiting after 3 hours: ${plural(posts.length - withDesign, "post")} ${posts.length - withDesign === 1 ? "has" : "have"} no design.`;
  return outcome;
}
