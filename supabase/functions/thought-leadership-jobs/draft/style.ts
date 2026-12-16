// How a person writes, measured from their own posts (no model call), and how far a draft strays from it.
//
// 2 Dec 2026, owner: drafts must be measured against the person's real voice. The model check only asked whether a
// draft "reads like a real person"; a Gilad Bechar draft passed with four hedges ("may", "might") where his own posts
// average 0.3, at 171 words where his run 126. These numbers come from the posts themselves, for every person.

import type { Draft } from "./prompt.ts";

/** A post shorter than this is a note (a podcast link, a thank you), not a sample of how they argue. */
const SAMPLE_MIN_CHARS = 250;
/** Fewer samples than this and the figures say nothing. */
export const STYLE_MIN_POSTS = 8;

const HEDGE = /\b(may|might|could|perhaps|possibly|maybe|probably)\b/gi;

// 16 Dec 2026: 21 of 37 upcoming drafts set up an "X, not Y" contrast, against 11 of the four people's 151 own posts.
// Two shapes: "..., not Y" and a short fragment sentence "Not the user." ("Whether or not", "is not" are not counted).
const COMMA_NOT = /,\s+not\s+\p{L}/giu;
const NOT_FRAGMENT = /(?<=^|[.!?]\s+|\n)Not(?:\s+[^\s.!?]+){2,5}[.!?]/gu;

/** How many "X, not Y" contrasts a text sets up. */
export function countContrasts(text: string): number {
  return (text.match(COMMA_NOT) ?? []).length + (text.match(NOT_FRAGMENT) ?? []).length;
}

export interface Style {
  posts: number;
  /** Words in a typical post: the middle half of their posts. */
  words: { low: number; median: number; high: number };
  /** Hedging words per 100 words. */
  hedgesPer100: number;
  /** Share of posts that end on a question, 0 to 1. */
  endsOnQuestion: number;
  /** Share of posts with at least one "X, not Y" contrast, 0 to 1. */
  contrastShare: number;
}

export interface StyleReading { words: number; hedges: number; ends_on_question: boolean; contrasts: number }

const wordCount = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
const withoutTags = (s: string) => s.replace(/(^|\s)#[\p{L}\p{N}_]+/gu, " ").trim();

export function readStyle(text: string): StyleReading {
  const t = withoutTags(text);
  return { words: wordCount(t), hedges: (t.match(HEDGE) ?? []).length, ends_on_question: /\?\s*$/.test(t), contrasts: countContrasts(t) };
}

function quantile(sorted: number[], q: number): number {
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return Math.round(sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo));
}

/** Their style from their own posts; null when too few real posts to tell. */
export function measureStyle(posts: string[]): Style | null {
  const kept = posts.map((p) => (p ?? "").trim()).filter((p) => p.length >= SAMPLE_MIN_CHARS).map(readStyle);
  if (kept.length < STYLE_MIN_POSTS) return null;
  const words = kept.map((r) => r.words).sort((a, b) => a - b);
  const total = words.reduce((a, b) => a + b, 0);
  const hedges = kept.reduce((a, r) => a + r.hedges, 0);
  return {
    posts: kept.length,
    words: { low: quantile(words, 0.25), median: quantile(words, 0.5), high: quantile(words, 0.75) },
    hedgesPer100: total ? Math.round((hedges / total) * 1000) / 10 : 0,
    endsOnQuestion: Math.round((kept.filter((r) => r.ends_on_question).length / kept.length) * 100) / 100,
    contrastShare: Math.round((kept.filter((r) => r.contrasts > 0).length / kept.length) * 100) / 100,
  };
}

/** How often, in plain words. */
function often(share: number): string {
  if (share >= 0.8) return "almost always";
  if (share >= 0.55) return "usually";
  if (share >= 0.3) return "in about a third of posts";
  if (share >= 0.1) return "now and then";
  return "rarely";
}

/** The measured habits, for the writer: what a typical post of theirs looks like. */
export function styleBlock(who: string, s: Style | null): string {
  if (!s) return "";
  const hedging = s.hedgesPer100 < 0.5
    ? `${who} states views plainly: words like "may", "might" or "could" are rare in their posts. Say it as they would, without hedging.`
    : `${who} hedges with words like "may" or "might" about ${s.hedgesPer100} times per 100 words; do not hedge more than that.`;
  return [
    `Measured from ${s.posts} of ${who}'s own posts:`,
    `- A typical post runs ${s.words.low} to ${s.words.high} words (middle ${s.words.median}). Write within that.`,
    `- ${hedging}`,
    `- They end on a question ${often(s.endsOnQuestion)}. End the way this piece needs, not with a question by habit.`,
    `- They use an "X, not Y" contrast ${often(s.contrastShare ?? 0)}. Do not reach for one more often than that: state the point directly.`,
  ].join("\n");
}

/** Where a post strays from how the person writes, as problems for the rules rewrite. None for an article. */
export function styleProblems(who: string, d: Draft, s: Style | null): string[] {
  if (!s || d.kind !== "post") return [];
  const r = readStyle([d.hook, d.body].filter(Boolean).join("\n\n"));
  const out: string[] = [];
  if (r.words > Math.round(s.words.high * 1.15)) {
    out.push(`At ${r.words} words this runs longer than ${who}'s posts, which usually run ${s.words.low} to ${s.words.high} words. Cut it to about ${s.words.median}, keeping the view and the voice.`);
  } else if (r.words < Math.round(s.words.low * 0.75)) {
    out.push(`At ${r.words} words this is shorter than ${who}'s posts, which usually run ${s.words.low} to ${s.words.high} words. Develop it to about ${s.words.median}, keeping the view and the voice.`);
  }
  const allowed = Math.max(1, Math.round((s.hedgesPer100 * r.words) / 100 * 2));
  if (r.hedges > allowed) {
    out.push(`It hedges ${r.hedges} times ("may", "might", "could"); ${who} states views plainly, about ${Math.max(0, Math.round((s.hedgesPer100 * r.words) / 100))} in a post this long. Say it plainly, as ${who} would.`);
  }
  const contrasts = allowedContrasts(s.contrastShare ?? 0);
  if (r.contrasts > contrasts) {
    out.push(`It sets up ${r.contrasts} "X, not Y" contrast${r.contrasts === 1 ? "" : "s"}; ${who} uses that turn ${often(s.contrastShare ?? 0)}. State the point directly, as ${who} would, and ${contrasts === 0 ? "use none" : `keep at most ${contrasts}`}.`);
  }
  return out;
}

/** The contrasts a post may keep: none for someone who rarely writes that way, one or two for someone who often does. */
function allowedContrasts(share: number): number {
  return share >= 0.5 ? 2 : share >= 0.25 ? 1 : 0;
}
