// supabase/functions/_shared/design/requestRules.ts
//
// When a post's design request is made again, closed or planned again, free
// of Deno and network imports so the rules can be tested. Used by
// design-request (the week's design button, filming requests) and
// design-worker (requests whose planning stopped).
//
// The rules (19 Oct): a request never sits waiting for a person and never
// shows anyone that it did not finish. A request with no design at the end
// is closed, and the post is counted again the next time someone designs its
// week (2 Nov: designs are made on request only, never automatically); a
// filmed post with no footage a day before its time is designed from the
// client's posts instead; a post whose time has passed is left alone.

/** A request still planning after this long with nothing written has stopped and is planned again. */
export const NO_PROGRESS_MINUTES = 30;
/**
 * A request whose plan reported its failure (planStopped writes `error`) is
 * planned again after this long. A plan still running, or one whose host
 * died, writes nothing and keeps the longer NO_PROGRESS_MINUTES, so a slow
 * plan is not planned and paid for twice (16 Dec 2026).
 */
export const FAILED_PLAN_MINUTES = 10;
/** Planning tries for one request before it is closed and made again later. */
export const MAX_PLAN_ATTEMPTS = 3;
/** A filmed post with no footage this close to its time gets a design instead. */
export const FILMING_CLOSE_HOURS = 24;
/**
 * A request still being prepared this long after its preparation began ends,
 * whatever stage it is in. The slowest request that made a design since 15 Oct
 * took 23 minutes (a video), a single design 5; three options of three designs
 * each, every one redone, fit well inside this. Without it a request whose
 * worker kept dying stayed "preparing" for almost six days (10 Nov 2026).
 */
export const REQUEST_MAX_MINUTES = 90;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Why a request was closed (design_requests.end_reason). */
export type EndReason =
  /** Every option was tried and none finished: counted again by the week's design button. */
  | "no_design"
  /** Planning stopped MAX_PLAN_ATTEMPTS times, or the request was still being prepared after REQUEST_MAX_MINUTES: counted again by the week's design button. */
  | "no_progress"
  /** A filmed post with no footage a day before its time: a design is made from the same idea. */
  | "no_footage"
  /** Footage arrived: its video was started from it. */
  | "filmed"
  /** The post's time passed first. */
  | "post_passed"
  /** The post is no longer in the calendar. */
  | "post_removed";

/** The UTC offset of a time zone at an instant, in milliseconds (UTC when the zone is unknown). */
function zoneOffset(at: number, timeZone: string): number {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    }).formatToParts(new Date(at));
    const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
    return Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second")) - Math.floor(at / 1000) * 1000;
  } catch {
    return 0;
  }
}

/**
 * When a calendar post goes out: its date at its posting time ("6:00 PM",
 * "18:00") in the client's time zone. A post with no readable time counts
 * from the start of its day, so the rules act early rather than late.
 */
export function postInstant(postDate: string | null | undefined, postingTime: string | null | undefined, timeZone: string | null | undefined): Date | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(postDate ?? ""));
  if (!d) return null;
  let hour = 0, minute = 0;
  const t = /(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\b/i.exec(String(postingTime ?? "")) ?? /\b(\d{1,2}):(\d{2})\b/.exec(String(postingTime ?? ""));
  if (t) {
    hour = Number(t[1]) % 24;
    minute = Number(t[2] ?? 0) % 60;
    const half = t[3]?.toLowerCase();
    if (half === "p" && hour < 12) hour += 12;
    if (half === "a" && hour === 12) hour = 0;
  }
  const wall = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), hour, minute);
  const zone = timeZone || "UTC";
  // The offset at the guess, then again at the result, so a change of clocks that day is respected.
  const first = wall - zoneOffset(wall, zone);
  return new Date(wall - zoneOffset(first, zone));
}

/** What becomes of a request waiting for footage, from its post's time and whether footage arrived. */
export function filmingOutcome(postAt: Date | null, now: Date, footageArrived: boolean): "keep" | Extract<EndReason, "no_footage" | "filmed" | "post_passed" | "post_removed"> {
  if (footageArrived) return "filmed";
  if (!postAt) return "post_removed";
  if (postAt.getTime() <= now.getTime()) return "post_passed";
  if (postAt.getTime() - now.getTime() < FILMING_CLOSE_HOURS * HOUR) return "no_footage";
  return "keep";
}

/** Whether a video may wait for footage: only while the post is more than FILMING_CLOSE_HOURS away. A post whose time is unknown is not held to a date. A person's request for a post past that point is made from the client's posts instead, never parked (12 Nov 2026). */
export function canFilm(postAt: Date | null, now: Date): boolean {
  return postAt === null ? true : filmingOutcome(postAt, now, false) === "keep";
}

/** Whether a request still planning has stopped moving: its plan failed FAILED_PLAN_MINUTES ago, or nothing was written for NO_PROGRESS_MINUTES. */
export function planningStalled(r: { status: string; stage: string; updated_at: string; error?: string | null }, now: Date): boolean {
  if (r.status !== "preparing" || r.stage !== "planning") return false;
  const idle = now.getTime() - Date.parse(r.updated_at);
  return idle >= (r.error ? FAILED_PLAN_MINUTES : NO_PROGRESS_MINUTES) * MINUTE;
}

/**
 * Whether a request has been prepared for longer than REQUEST_MAX_MINUTES,
 * counted from when its current preparation began (started_at: a request can
 * prepare again). Only a request being prepared can be overdue: one that made
 * a design, waits for footage or already closed is left as it is.
 */
export function requestOverdue(r: { status: string; stage?: string; started_at?: string | null; created_at: string }, now: Date): boolean {
  if (r.status !== "preparing") return false;
  const began = Date.parse(r.started_at ?? r.created_at);
  return Number.isFinite(began) && now.getTime() - began >= REQUEST_MAX_MINUTES * MINUTE;
}

export interface PostRequest {
  status: string;
  end_reason?: string | null;
  ended_at?: string | null;
  created_at: string;
  video_route?: string | null;
}

/** Why the week's design button leaves a post alone, from its requests. */
export type WeekHold = "preparing" | "filming" | "ready" | "ended";

/**
 * Whether the week's design button starts a request for a post, from the
 * post's earlier requests (the rules the automatic designs used until 2 Nov, with no
 * retry timer: a person asked). Never while one is being prepared or waits
 * for footage, nor once the newest one made a design; at once when the
 * newest ended without a design (a ready one whose designs are all gone
 * included) or was stopped by a person, made the way
 * that one was; from the client's posts (never filming) once a filmed post's
 * footage did not arrive. askFilming: whether a video post is first checked
 * for someone who must be filmed (only a post never designed before).
 */
export function weekDecision(requests: PostRequest[], hasDesign: boolean): { start: false; why: WeekHold } | { start: true; route: string | null; askFilming: boolean } {
  if (!requests.length) return { start: true, route: null, askFilming: true };
  if (requests.some((r) => r.status === "preparing")) return { start: false, why: "preparing" };
  if (requests.some((r) => r.status === "needs_filming")) return { start: false, why: "filming" };
  const latest = [...requests].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
  if (latest.status === "ready") {
    // A ready request counts only while the post still has the design it made. One whose designs were all deleted or turned down ended without a design.
    return hasDesign ? { start: false, why: "ready" } : { start: true, route: latest.video_route ?? null, askFilming: false };
  }
  if (latest.status === "canceled") return { start: true, route: latest.video_route ?? null, askFilming: false };
  if (latest.status === "closed" && latest.end_reason === "no_footage") return { start: true, route: "posts", askFilming: false };
  if (latest.status === "closed" && (latest.end_reason === "no_design" || latest.end_reason === "no_progress")) {
    return { start: true, route: latest.video_route ?? null, askFilming: false };
  }
  return { start: false, why: "ended" };
}
