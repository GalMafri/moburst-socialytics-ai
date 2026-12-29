// The content calendar's posts (table calendar_posts) and how the week board
// shows them. The calendar is its own tab; each week is planned once
// (calendar_plans), every Monday for the following week or when someone
// presses "Plan next week" (weekly calendar, Lital 19 Oct 2026).

import type { CalendarPost } from "@/lib/calendarRevision";
import { evidenceSentence, wordReason } from "../../supabase/functions/_shared/calendar/reasonText";
import { planInFlight, plannable } from "../../supabase/functions/_shared/calendar/planState";
import { isStoryPost } from "../../supabase/functions/_shared/design/story";
import { pagesOf } from "../../supabase/functions/_shared/calendar/bothPages";
import { platformKey, platformName } from "./display";

export { evidenceSentence };

/** The evidence a planned post acts on, with its real numbers (supabase/functions/_shared/calendar/reasonText.ts). */
export interface PostEvidence {
  id: string;
  /** article: one of a Satellite site's own articles, kept by its title in text and its address in link. */
  kind: "own" | "competitor" | "topic" | "trend" | "report" | "moment" | "article";
  text: string;
  platform?: string;
  company?: string;
  format?: string;
  date?: string;
  link?: string | null;
  metric?: string;
  value?: number;
  median?: number;
  multiple?: number;
  sample?: number;
  thin?: boolean;
  companies?: number;
  /** A trend's weekly theme; the post that shows it is in text, its author in company. */
  theme?: string;
  /** A dated moment's key and category, and why it fits; its name is in text, its date this year's, its link the page that gives the date. */
  key?: string;
  category?: string;
  fit?: string;
}

export interface PostReason {
  type: string;
  /** The words saved with the reason; shown only when the reason doesn't carry its parts. */
  label: string;
  fit?: string;
  evidence?: PostEvidence[];
  thin?: boolean;
  /** A seasonal post's moment and its date. */
  moment?: string;
  /** The week's one test (stored on every week-plan post since 19 Oct 2026). */
  test?: boolean;
  report_id?: string;
}

/** A reason in the words it shows now: worded from its parts when it has them, else its saved label. */
export function reasonWords(r: PostReason | null | undefined): string {
  return wordReason(r) || r?.label || "";
}

export interface CalendarPostRow {
  id: string;
  client_id: string;
  report_id: string | null;
  post_date: string;
  posting_time: string | null;
  platform: string;
  format: string | null;
  pillar: string | null;
  copy: string;
  hashtags: string[] | null;
  cta: string | null;
  visual_direction: string | null;
  rationale: string | null;
  language: string | null;
  reasons: PostReason[] | null;
  source: "plan" | "ad_hoc" | "insight";
  plan_id: string | null;
  post_key: string;
  /** A Story made from a feed post: that post's key (supabase/functions/_shared/design/story.ts). */
  story_of?: string | null;
  /** The other platform of a post that goes out on both Facebook and Instagram (_shared/calendar/bothPages.ts). */
  also_on?: string | null;
  raw: Record<string, unknown> | null;
  created_at: string;
}

export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

function utc(isoDate: string): Date {
  return new Date(`${isoDate}T00:00:00Z`);
}

export function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(isoDay: string, days: number): string {
  return isoDate(new Date(utc(isoDay).getTime() + days * 86400000));
}

/** The Monday of the week a date falls in. */
export function mondayOf(isoDay: string): string {
  const d = utc(isoDay);
  const back = (d.getUTCDay() + 6) % 7;
  return addDays(isoDay, -back);
}

/** Today in a time zone, as YYYY-MM-DD. */
export function todayIn(timeZone: string, now = new Date()): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return isoDate(now);
  }
}

/** "Oct 12" */
export function shortDate(isoDay: string): string {
  return utc(isoDay).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/** "Oct 12 to 18, 2026" or "Sep 28 to Oct 4, 2026" */
export function weekLabel(monday: string): string {
  const sunday = addDays(monday, 6);
  const a = utc(monday);
  const b = utc(sunday);
  const sameMonth = a.getUTCMonth() === b.getUTCMonth();
  const end = sameMonth ? String(b.getUTCDate()) : shortDate(sunday);
  return `${shortDate(monday)} to ${end}, ${b.getUTCFullYear()}`;
}

/** One week's plan (calendar_plans). */
export interface CalendarPlanRow {
  id: string;
  client_id: string;
  week_start: string;
  /**
   * expired: the week ended before it was planned; failed: only on plans from
   * before 20 Oct 2026; canceled: a person stopped it or removed it, so the
   * week has no plan (supabase/functions/_shared/calendar/planState.ts).
   */
  status: "queued" | "planning" | "ready" | "failed" | "expired" | "canceled";
  trigger: "monday" | "button" | "cutover" | "lifecycle";
  error: string | null;
  pending_revision: { note: string; at: string; scope?: string } | null;
  revisions: Array<{
    note: string; at: string; scope?: string; done_at?: string; rewritten?: number; kept?: string[]; failed?: boolean; expired?: boolean;
    /** Posts whose new copy was not saved, each with what was wrong with it; they keep the copy they had (server: _shared/calendar/copyChecks.ts). */
    refused?: Array<{ id?: string; kind?: string }>;
  }> | null;
  ready_at: string | null;
  created_at: string;
  /** Set while a run is writing the plan or its revision. */
  claimed_at?: string | null;
  canceled_at?: string | null;
}

/** How far ahead "Plan next week" goes: a month (the same limit calendar-posts applies). */
export const WEEKS_AHEAD = 4;

/**
 * The week "Plan next week" would plan: the earliest week from this week up
 * to four weeks ahead that still has days to come and no plan, a plan that
 * failed (the daily run also asks for those again), or a plan a person
 * stopped or removed. Null when the month ahead is planned.
 */
export function nextPlannableWeek(plans: Array<Pick<CalendarPlanRow, "week_start" | "status">>, today: string): string | null {
  const tomorrow = addDays(today, 1);
  const held = new Map(plans.map((p) => [p.week_start, p.status]));
  for (let i = 0; i <= WEEKS_AHEAD; i++) {
    const week = addDays(mondayOf(today), i * 7);
    if (addDays(week, 6) < tomorrow) continue;
    if (plannable(held.get(week))) return week;
  }
  return null;
}

/** A week someone can still revise: planned, and with days to come. */
export function canRevise(plan: Pick<CalendarPlanRow, "status" | "week_start" | "pending_revision"> | null | undefined, today: string): boolean {
  return !!plan && plan.status === "ready" && !plan.pending_revision && addDays(plan.week_start, 6) >= today;
}

/** A plan whose planning can be stopped: queued or being written (Lital, 3 Nov 2026). */
export function canStop(plan: Pick<CalendarPlanRow, "status"> | null | undefined): boolean {
  return !!plan && planInFlight(plan.status);
}

/**
 * A finished plan someone can remove: its week has days to come and no
 * revision is running. The server decides again (calendar_stop_plan).
 */
export function canRemove(plan: Pick<CalendarPlanRow, "status" | "week_start" | "pending_revision"> | null | undefined, today: string): boolean {
  return !!plan && plan.status === "ready" && !plan.pending_revision && addDays(plan.week_start, 6) >= today;
}

/** The client's plans with the one the server just answered with in its place, in week order. */
export function mergePlan(plans: CalendarPlanRow[] | undefined, plan: CalendarPlanRow | null | undefined): CalendarPlanRow[] {
  if (!plan) return plans ?? [];
  return [...(plans ?? []).filter((p) => p.id !== plan.id && p.week_start !== plan.week_start), plan].sort((a, b) => a.week_start.localeCompare(b.week_start));
}

/** A calendar row as the board's post: the same shape a report's post has, plus its key, date and reasons. */
export function boardPost(row: CalendarPostRow): CalendarPost {
  return {
    ...(row.raw || {}),
    platform: row.platform,
    format: row.format ?? undefined,
    pillar: row.pillar ?? undefined,
    posting_time: row.posting_time ?? undefined,
    copy: row.copy,
    hashtags: row.hashtags ?? [],
    CTA: row.cta ?? undefined,
    visual_direction: row.visual_direction ?? undefined,
    rationale: row.rationale ?? undefined,
    language: row.language ?? undefined,
    // Scheduling reads the date from here.
    date_label: row.post_date,
    _calendarPostKey: row.post_key,
    _calendarPostId: row.id,
    _reportId: row.report_id ?? undefined,
    // Worded now, so every card reads the current wording.
    _reasons: (row.reasons ?? []).map((r) => ({ ...r, label: reasonWords(r) })),
    _source: row.source,
    // A Story links back to the post it was made from.
    _storyOf: row.story_of ?? undefined,
    // The other platform of a shared post.
    _alsoOn: row.also_on ?? undefined,
  };
}

/** A day's posts with each Story moved right after the post it was made from, when that post is on the same day. */
export function storiesAfterTheirPosts<T extends Pick<CalendarPostRow, "post_key" | "story_of">>(rows: T[]): T[] {
  const keys = new Set(rows.map((r) => r.post_key));
  const follows = (r: T) => !!r.story_of && r.story_of !== r.post_key && keys.has(r.story_of);
  const out: T[] = [];
  const place = (r: T, seen: Set<string>) => {
    if (seen.has(r.post_key)) return;
    seen.add(r.post_key);
    out.push(r);
    for (const s of rows) if (s.story_of === r.post_key && follows(s)) place(s, seen);
  };
  const seen = new Set<string>();
  for (const r of rows) if (!follows(r)) place(r, seen);
  return out;
}

/**
 * One week of the calendar in the board's shape: Monday to Sunday, each day
 * with its posts. A post with a Story carries the Story's key (its card shows
 * a "Story" chip); a Story placed right after its post says so (its card
 * shows a rail to the post).
 */
export function weekBoard(rows: CalendarPostRow[], monday: string): Array<{ day: string; date_label: string; posts: CalendarPost[] }> {
  const storyOf = new Map(rows.filter((r) => r.story_of).map((r) => [r.story_of as string, r.post_key]));
  return DAYS.map((day, i) => {
    const date = addDays(monday, i);
    const posts = rows
      .filter((r) => r.post_date === date)
      .sort((a, b) => (a.posting_time || "").localeCompare(b.posting_time || "") || a.created_at.localeCompare(b.created_at));
    const ordered = storiesAfterTheirPosts(posts);
    return {
      day, date_label: shortDate(date),
      posts: ordered.map((r, j) => ({
        ...boardPost(r),
        ...(storyOf.has(r.post_key) ? { _storyKey: storyOf.get(r.post_key) } : {}),
        ...(r.story_of && ordered[j - 1]?.post_key === r.story_of ? { _storyFollows: true } : {}),
      })),
    };
  });
}

/** A day's count, with its Stories apart: "3 posts and 1 Story", "2 posts", "1 Story", "No posts". */
export function dayCountLabel(posts: Array<{ format?: string | null; platform?: string | null }>): string {
  const stories = posts.filter((p) => isStoryPost(p)).length;
  const feed = posts.length - stories;
  if (!posts.length) return "No posts";
  const words = [
    feed ? `${feed} post${feed === 1 ? "" : "s"}` : "",
    stories ? `${stories} ${stories === 1 ? "Story" : "Stories"}` : "",
  ].filter(Boolean);
  return words.join(" and ");
}


/** A week's count in the day headers' words, for the week band: "13 posts and 7 Stories this week", "2 posts", "No posts this week". */
export function weekCountLabel(posts: Array<{ format?: string | null; platform?: string | null }>, isThisWeek: boolean): string {
  return `${dayCountLabel(posts)}${isThisWeek ? " this week" : ""}`;
}

/**
 * The networks a client's calendar offers, from its own data: the networks it
 * is set up for, its connected Sprout profiles and the networks already on its
 * calendar, one entry per network in its usual name. The five common networks
 * stand in only for a client with none of these.
 */
export function calendarPlatforms(own: { primary?: string[] | null; profiles?: string[] | null; posted?: string[] | null }): string[] {
  const seen = new Map<string, string>();
  for (const raw of [...(own.primary ?? []), ...(own.profiles ?? []), ...(own.posted ?? [])]) {
    const key = platformKey(raw);
    if (key && !seen.has(key)) seen.set(key, platformName(raw));
  }
  return seen.size ? [...seen.values()] : ["Instagram", "LinkedIn", "TikTok", "Facebook", "X"];
}

/** The networks that have posts among these, in the order they first appear; a shared post is on both of its. */
export function postedPlatforms(posts: Array<{ platform?: string | null; also_on?: string | null; format?: string | null }>): string[] {
  const seen = new Map<string, string>();
  for (const page of posts.flatMap((p) => pagesOf(p))) {
    const key = platformKey(page);
    if (key && !seen.has(key)) seen.set(key, platformName(page));
  }
  return [...seen.values()];
}
