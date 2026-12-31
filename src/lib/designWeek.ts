// The week's design button (Lital, 2 Nov 2026: "one button to design a whole
// week's posts, on request only, never automatic"). Spec:
// docs/superpowers/specs/2026-11-02-design-week-button-design.md, section 5.
//
// Staff see what a press would design and roughly what it costs, and press
// it; the server (design-request week_*) decides which posts, and starts each
// through the same request a single post's "Create design" makes. Everyone
// sees the week's progress, read from design_week_runs and the requests that
// carry its id. Nothing here reports a failure: a press that did not get
// through is sent again quietly, and the band shows what the server has.

import { supabase } from "@/integrations/supabase/client";
import { readAll } from "@/lib/readAll";
import { designAsked } from "@/lib/designAsked";
import { invokeResendable, sendQuietly } from "@/lib/quietSend";
import { typicalMinutes, type DesignRequest } from "@/lib/designRequests";
import { designWaitingLine, type DesignWaitingFor } from "../../supabase/functions/_shared/design/setup.ts";

export type WeekKind = "single" | "carousel" | "video";

/** Why a post of the week is not designed by the button (design-request/design/weekRules.ts LeftOut). */
export type WeekLeftOut =
  | "designed" | "preparing" | "filming" | "media_in_use" | "text_only" | "not_made" | "passed" | "removed" | "ended" | "stopped" | "not_set_up"
  /** The video price could not be read at the press; the post is counted again at the next press. */
  | "no_price";

/** One post of a week run, as the server keeps it (design-request/design/weekRules.ts RunPost). */
export interface WeekRunPost {
  post_key: string;
  kind: WeekKind;
  post_at: string | null;
  state: "queued" | "started" | "filming" | "left_out";
  why?: WeekLeftOut | null;
  /** A queued post whose copy is not written yet, or a queued video held while the clip balance is too low. */
  waits_for?: "copy" | "credits" | null;
  added_by: string;
  added_at: string;
  request_id?: string | null;
  started_at?: string | null;
  /** A video's Higgsfield price for its one clip, read at the press that added it. */
  approved_credits?: number | null;
}

export interface WeekRun {
  id: string;
  client_id: string;
  week_start: string;
  status: "running" | "done" | "stopped";
  posts: WeekRunPost[];
  requested_by: string;
  stopped_by?: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
}

/**
 * Posts a press would design, by kind; Stories (designed as stills) on their
 * own, with the network they share when they share one; both absent from a
 * server from before Stories.
 */
export interface WeekCounts { single: number; story?: number; carousel: number; video: number; copy_waits: number; filming: number; story_platform?: string | null }

/** What the client's setup waits for before designs can start (one rule and sentence with the server and the API). */
export type WeekWaitingFor = DesignWaitingFor;
export { designWaitingLine as waitingLine };

export interface WeekPreview {
  code?: "not_set_up";
  waiting_for?: WeekWaitingFor;
  client_name: string | null;
  counts?: WeekCounts;
  /** Higgsfield credits the week's videos would take, at Higgsfield's live price for a clip; null when that price could not be read. */
  credits?: number | null;
  credits_per_clip?: number | null;
  /** The week has videos and their price could not be read: a press designs the other posts, and the videos wait for the next press. */
  price_unavailable?: boolean;
  /** The week's latest run, and the credits its clips used. */
  run_id?: string | null;
  credits_used?: number | null;
}

/** The columns a screen may read (the estimate stays with the server). */
export const WEEK_RUN_COLUMNS = "id, client_id, week_start, status, posts, requested_by, stopped_by, created_at, updated_at, finished_at";

export async function fetchWeekRuns(clientId: string): Promise<WeekRun[]> {
  const { data, error } = await supabase.from("design_week_runs")
    .select(WEEK_RUN_COLUMNS).eq("client_id", clientId).order("created_at", { ascending: false }).limit(20);
  if (error) throw error;
  return ((data || []) as unknown as WeekRun[]).map((r) => ({ ...r, posts: Array.isArray(r.posts) ? r.posts : [] }));
}

/** What a press would design this week. Spends nothing. Null when the answer did not come. */
export async function previewWeek(clientId: string, week: string): Promise<WeekPreview | null> {
  const { data, error } = await sendQuietly(() => supabase.functions.invoke("design-request", { body: { action: "week_preview", client_id: clientId, week_start: week } }), {
    again: (e) => invokeResendable(e, { idempotent: true }),
  });
  if (error || !data || data.error) return null;
  return data as WeekPreview;
}

/**
 * Design the week's posts. Sent again quietly when it did not get through: a
 * second press adds only what became eligible since, so asking twice is
 * safe. Null when it was not sent; the band then shows what the server has.
 */
export async function designWeek(args: { clientId: string; week: string; estimate: Record<string, number | null> }): Promise<{ run: WeekRun | null; added: string[]; left_out_no_price?: number } | null> {
  const { data, error } = await sendQuietly(() => supabase.functions.invoke("design-request", {
    body: { action: "week_start", client_id: args.clientId, week_start: args.week, estimate: args.estimate },
  }), { again: (e) => invokeResendable(e, { idempotent: true }) });
  if (error || !data || data.error || data.code) return null;
  designAsked();
  return {
    run: (data.run as WeekRun | null) ?? null,
    added: Array.isArray(data.added) ? data.added : [],
    // Videos this press left out because their price could not be read; absent from a server from before it.
    left_out_no_price: typeof data.left_out_no_price === "number" ? data.left_out_no_price : 0,
  };
}

/** Leave the week's posts that have not started out; the ones being designed finish. */
export async function stopWeek(runId: string): Promise<WeekRun | null> {
  const { data, error } = await sendQuietly(() => supabase.functions.invoke("design-request", { body: { action: "week_stop", run_id: runId } }), {
    again: (e) => invokeResendable(e, { idempotent: true }),
  });
  if (error || !data || data.error) return null;
  return (data.run as WeekRun | null) ?? null;
}

// ── Words ───────────────────────────────────────────────────────────────────

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Posts a press would design. */
export function postsToDesign(c: WeekCounts | undefined): number {
  return c ? c.single + (c.story ?? 0) + c.carousel + c.video : 0;
}

export function durationWords(minutes: number): string {
  if (minutes < 60) return plural(minutes, "minute", "minutes");
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return `${plural(h, "hour", "hours")}${m ? ` and ${plural(m, "minute", "minutes")}` : ""}`;
}

/** "9 posts this week have no design yet: 6 designs, 1 video and 2 Instagram Stories. About 100 video credits and 45 minutes." */
export function previewLine(c: WeekCounts, credits: number, minutes: number): string {
  const n = postsToDesign(c);
  const feed = [
    c.single ? plural(c.single, "design", "designs") : "",
    c.carousel ? plural(c.carousel, "carousel", "carousels") : "",
    c.video ? plural(c.video, "video", "videos") : "",
  ].filter(Boolean).join(", ");
  // Stories are named apart, last, with their network when they share one.
  const network = c.story_platform === "Instagram" || c.story_platform === "Facebook" ? `${c.story_platform} ` : "";
  const stories = c.story ? `${c.story} ${network}${c.story === 1 ? "Story" : "Stories"}` : "";
  const kinds = [feed, stories].filter(Boolean).join(" and ");
  const cost = c.video && credits > 0 ? `About ${Math.round(credits)} video credits and ${durationWords(minutes)}.` : `About ${durationWords(minutes)}.`;
  return `${plural(n, "post", "posts")} this week ${n === 1 ? "has" : "have"} no design yet: ${kinds}. ${cost}`;
}

export function filmingLine(n: number): string | null {
  if (!n) return null;
  return n === 1 ? "1 video is filmed, so it isn't included." : `${n} videos are filmed, so they aren't included.`;
}

export function buttonLabel(n: number): string {
  return `Design ${plural(n, "post", "posts")}`;
}

export function progressLine(p: { total: number; ready: number }): string {
  return `Designing this week's posts: ${p.ready} of ${p.total} ready.`;
}

/** "9 posts designed", a badge with no full stop. For staff, with the video credits the week's clips used. */
export function doneLine(ready: number, creditsUsed: number | null | undefined): string {
  const base = `${plural(ready, "post", "posts")} designed`;
  return creditsUsed && creditsUsed > 0 ? `${base}, ${Math.round(creditsUsed)} video credits used` : base;
}

/**
 * How long the week takes: each post's usual minutes (typicalMinutes, from
 * the client's own finished designs), two at a time, rounded up to five.
 */
export function weekMinutes(c: WeekCounts, history: DesignRequest[]): number {
  const each = [
    // A Story is a still: it takes what a design takes.
    ...Array(c.single + (c.story ?? 0)).fill(typicalMinutes({ kind: "single" }, history)),
    ...Array(c.carousel).fill(typicalMinutes({ kind: "carousel" }, history)),
    ...Array(c.video).fill(typicalMinutes({ kind: "video" }, history)),
  ] as number[];
  if (!each.length) return 0;
  const total = each.reduce((a, b) => a + b, 0);
  return Math.ceil(Math.max(Math.max(...each), total / 2) / 5) * 5;
}

// ── A run's progress ────────────────────────────────────────────────────────

/**
 * Where a week stands: the posts it is designing (queued or started), how
 * many are ready, and whether any is still to come. A post that ended
 * without a design counts as not ready; the button counts it again later.
 */
export function weekProgress(run: WeekRun, requests: Map<string, Pick<DesignRequest, "status">>): { total: number; ready: number; active: boolean } {
  const counted = run.posts.filter((p) => p.state === "queued" || p.state === "started");
  const status = (p: WeekRunPost) => (p.request_id ? requests.get(p.request_id)?.status : undefined);
  const ready = counted.filter((p) => p.state === "started" && status(p) === "ready").length;
  // A stopped week is still going while the posts it started are being designed.
  const active = run.status === "running" || counted.some((p) => p.state === "started" && status(p) === "preparing");
  return { total: counted.length, ready, active };
}

/**
 * How many of the week's posts are designed (QA 2 Dec 2026, C3-01): every post with a chosen design, however it was
 * made, and every post any of the week's runs designed. Counting only the newest run's ready posts said "1 post
 * designed" for a week pressed twice, and "4" for a week whose 7 posts all showed Designed. `postKeys` are the week's
 * posts as the calendar holds them now; a post a run designed that has since left the week is not counted.
 */
export function weekDesignedCount(
  runs: WeekRun[],
  week: string,
  requests: Map<string, Pick<DesignRequest, "status">>,
  chosen: Iterable<string>,
  postKeys?: string[],
): number {
  const designed = new Set(chosen);
  for (const run of runs) {
    if (run.week_start !== week) continue;
    for (const p of run.posts) {
      if (p.state === "started" && p.request_id && requests.get(p.request_id)?.status === "ready") designed.add(p.post_key);
    }
  }
  if (!postKeys) return designed.size;
  const inWeek = new Set(postKeys);
  return [...designed].filter((key) => inWeek.has(key)).length;
}

/** The week's posts that have a chosen design (a design with media, marked as the one in use). */
export async function fetchChosenDesigns(clientId: string, postKeys: string[]): Promise<string[]> {
  if (!postKeys.length) return [];
  // Matched by key in code: a legacy report post's key is JSON text, which an in() filter on the key does not survive.
  // Page by page: one request answers at most 1,000 rows.
  const data = await readAll<{ calendar_post_key: string | null; media_urls: string[] | null }>((from, to) => supabase.from("post_iterations")
    .select("calendar_post_key, media_urls")
    .eq("client_id", clientId)
    .eq("is_selected", true)
    .not("calendar_post_key", "is", null)
    .not("media_urls", "is", null)
    .is("rejected_at", null)
    .is("archived_at", null)
    .order("created_at", { ascending: false })
    .order("id")
    .range(from, to));
  const wanted = new Set(postKeys);
  // A row with an empty media list is a copy revision, not a design.
  const designs = data.filter((r) => (r.media_urls ?? []).length > 0 && !!r.calendar_post_key && wanted.has(r.calendar_post_key));
  return [...new Set(designs.map((r) => r.calendar_post_key).filter((k): k is string => !!k))];
}

/** Where a post waiting in a running week stands: queued for design, waiting for its copy, or a video waiting for video credits. */
export function weekStateOf(runs: WeekRun[], postKey: string | undefined): "queued" | "copy" | "credits" | null {
  if (!postKey) return null;
  for (const r of runs) {
    if (r.status !== "running") continue;
    const p = r.posts.find((x) => x.post_key === postKey && x.state === "queued");
    if (p) return p.waits_for === "copy" || p.waits_for === "credits" ? p.waits_for : "queued";
  }
  return null;
}
