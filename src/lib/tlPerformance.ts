/**
 * Thought leadership performance (23 Dec 2026): the sums behind the page. A person's typical post is the middle one
 * (median) of the period, so one post that took off does not speak for the rest. A post counts a week after it was
 * published, the same rule the plan and the drafts learn by (thought-leadership-jobs/learn/performance.ts).
 */

import { lengthBandOf, MIN_AGE_DAYS, performanceBest, performanceStatements, readStatement, type StatementRead } from "../../supabase/functions/thought-leadership-jobs/learn/performance.ts";
import { personStatusLabel, type TlPersonPost, type TlPiece } from "@/lib/thoughtLeadership";

const DAY = 86_400_000;

export type ResultsRange = "90d" | "180d" | "365d" | "all";
export const RESULTS_RANGES: Array<[ResultsRange, string]> = [["90d", "90 days"], ["180d", "6 months"], ["365d", "Year"], ["all", "All"]];
const RANGE_DAYS: Record<ResultsRange, number | null> = { "90d": 90, "180d": 180, "365d": 365, all: null };
export const isResultsRange = (v: string | null): v is ResultsRange => !!v && v in RANGE_DAYS;

/** The first day needed for a period and the one before it; null for all of it. */
export function sinceFor(range: ResultsRange, now = new Date()): string | null {
  const days = RANGE_DAYS[range];
  return days === null ? null : new Date(now.getTime() - 2 * days * DAY).toISOString();
}

export type Counts = Pick<TlPersonPost, "published_at" | "reactions" | "comments" | "reposts">;
export type CountKey = "reactions" | "comments" | "reposts";
export const COUNT_LABEL: Record<CountKey, string> = { reactions: "Reactions", comments: "Comments", reposts: "Reposts" };

/** Fewer posts than this have no typical one. */
export const MIN_TYPICAL = 3;

/** The posts of the period and of the same length of time before it (none for "all"). */
export function inPeriod<T extends { published_at: string | null }>(posts: T[], range: ResultsRange, now = new Date()): { now: T[]; before: T[] } {
  const days = RANGE_DAYS[range];
  const dated = posts.filter((p) => p.published_at && Date.parse(p.published_at) <= now.getTime());
  if (days === null) return { now: dated, before: [] };
  const from = now.getTime() - days * DAY, earlier = from - days * DAY;
  const at = (p: T) => Date.parse(p.published_at!);
  return { now: dated.filter((p) => at(p) > from), before: dated.filter((p) => at(p) > earlier && at(p) <= from) };
}

/** Whether a post has had its week to collect reactions. */
export const hasSettled = (p: { published_at: string | null }, now = new Date()): boolean => !!p.published_at && now.getTime() - Date.parse(p.published_at) >= MIN_AGE_DAYS * DAY;

/** The middle count of the settled posts; null under MIN_TYPICAL of them. */
export function typical(posts: Counts[], key: CountKey, now = new Date()): number | null {
  const xs = posts.filter((p) => hasSettled(p, now)).map((p) => p[key]).filter((n): n is number => typeof n === "number").sort((a, b) => a - b);
  if (xs.length < MIN_TYPICAL) return null;
  const mid = Math.floor(xs.length / 2);
  return Math.round(xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2);
}

export interface Finding { text: string; posts?: number; read: StatementRead | null; isNew: boolean }
interface Stored { enough?: unknown; built_at?: unknown; changed?: { at?: unknown; added?: unknown; dropped?: unknown } }
const stored = (performance: unknown): Stored => (performance && typeof performance === "object" ? performance : {}) as Stored;
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((t): t is string => typeof t === "string" && !!t.trim()) : []);

/** What performs for the person, as the plan and the drafts are told it; new ones since the read before are marked. */
export function findingsOf(performance: unknown): Finding[] {
  const added = new Set(texts(stored(performance).changed?.added));
  return performanceStatements(performance).map((s) => ({ ...s, read: readStatement(s.text), isNew: added.has(s.text) }));
}
/** What does best of their own formats and lengths, when no finding says it already. */
export const bestOf = (performance: unknown): Finding[] => performanceBest(performance).map((b) => ({ ...b, isNew: false }));
/** What the read before said and this one no longer does. */
export const droppedOf = (performance: unknown): string[] => (stored(performance).enough === true ? texts(stored(performance).changed?.dropped) : []);
export const builtAt = (performance: unknown): string | null => { const at = stored(performance).built_at; return typeof at === "string" && at ? at : null; };

/** "Short posts" from "Short posts (under 300 characters) get about ..." or "... do best of ...". */
const subjectOf = (text: string) => text.split(/ get about | do best of /)[0].replace(/\s*\([^)]*\)\s*$/, "").trim();

/** What works best for a person, in a few words. What does badly is never the answer; it is on their own page. */
export function worksBest(performance: unknown): string {
  const best = [...findingsOf(performance), ...bestOf(performance)].find((f) => f.read?.better);
  if (best) return subjectOf(best.text);
  return stored(performance).enough === true ? "No clear pattern yet" : "Too few posts yet";
}

/** The same for a person whatever their state: one still being read, or not read yet, has no results to sum up. */
export const resultLine = (p: { status: string; performance: unknown }): string => (p.status === "ready" ? worksBest(p.performance) : personStatusLabel(p.status));

const same = (a: string | null | undefined, b: string) => (a ?? "").trim().toLowerCase() === b.trim().toLowerCase();
const WORDS_FORMATS = new Set(["text", "image", "carousel"]);

/** The person's posts a finding speaks of, newest first: the same rules the finding was made by. */
export function postsBehind<T extends Pick<TlPersonPost, "format" | "topic" | "text" | "published_at">>(read: StatementRead, posts: T[], now = new Date()): T[] {
  const fits = (p: T) =>
    read.dimension === "topic" ? same(p.topic, read.subject)
    : read.dimension === "format" ? (p.format ?? "text") === read.subject
    : WORDS_FORMATS.has(p.format ?? "text") && !!p.text?.trim() && lengthBandOf(p.text) === read.subject;
  return posts.filter((p) => hasSettled(p, now) && fits(p)).sort((a, b) => String(b.published_at).localeCompare(String(a.published_at)));
}

type NextPiece = Pick<TlPiece, "kind" | "status" | "topic" | "hook" | "body" | "image_path" | "planned_for" | "date_passed">;
const AHEAD = new Set(["idea", "drafting", "draft", "waiting_approval", "approved"]);
/** The pieces still to come. */
export const nextPieces = <T extends NextPiece>(pieces: T[], today: string): T[] => pieces.filter((p) => AHEAD.has(p.status) && !p.date_passed && !!p.planned_for && p.planned_for.slice(0, 10) >= today);

/**
 * How many of the next pieces do what a finding says does better, or avoid what it says does worse. Length and format
 * are known once a piece is written, so only written ones count there. Null when none can tell, or for a format that
 * is never written here (video, carousel).
 */
export function followed(read: StatementRead, pieces: NextPiece[]): { n: number; of: number } | null {
  let judged: NextPiece[];
  let does: (p: NextPiece) => boolean;
  if (read.dimension === "topic") {
    judged = pieces;
    does = (p) => same(p.topic, read.subject);
  } else if (read.dimension === "length") {
    judged = pieces.filter((p) => p.kind === "post" && !!p.body?.trim());
    does = (p) => lengthBandOf([p.hook, p.body].filter((x) => x?.trim()).join("\n\n")) === read.subject;
  } else if (read.subject === "article") {
    judged = pieces;
    does = (p) => p.kind === "article";
  } else if (read.subject === "image" || read.subject === "text") {
    judged = pieces.filter((p) => p.kind === "post" && !!p.body?.trim());
    does = (p) => (p.image_path ? "image" : "text") === read.subject;
  } else return null;
  if (!judged.length) return null;
  return { n: judged.filter((p) => does(p) === read.better).length, of: judged.length };
}
