// supabase/functions/thought-leadership/learn/performance.ts
//
// What performs in a person's own posts (spec 8.3, step 3), with no model
// call. Engagement = reactions + 2 x comments + 3 x reposts. Posts under 7
// days old are left out (their counts are still growing). Each post is
// compared with the median of the 10 posts nearest to it in time, on a log
// scale, so follower growth and one viral post do not set the pattern.
// Nothing is stated under 15 posts; a band (format, length, topic) needs 5
// posts, and is stated when its median post does at least 30% better or
// worse than usual. Pure: no network, no database.

import type { PersonPost } from "../reader.ts";

export const MIN_AGE_DAYS = 7;
export const NEIGHBOURS = 10;
export const MIN_POSTS = 15;
export const MIN_BAND = 5;
/** A band is stated when its median post is at least this many times its usual, or this much below. */
export const STATE_AT = 1.3;
const MAX_STATEMENTS = 6;
const DAY = 86_400_000;

export type PerformancePost = PersonPost & { topic?: string | null };

export interface Performance {
  statements: Array<{ text: string; posts: number }>;
  enough: boolean;
}

/** reactions + 2 x comments + 3 x reposts; null when none of the three is known. */
export function engagement(p: Pick<PersonPost, "reactions" | "comments" | "reposts">): number | null {
  if (p.reactions == null && p.comments == null && p.reposts == null) return null;
  return (p.reactions ?? 0) + 2 * (p.comments ?? 0) + 3 * (p.reposts ?? 0);
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

const FORMAT_LABEL: Record<string, string> = {
  text: "Text-only posts", image: "Image posts", carousel: "Carousels", video: "Video posts", link: "Link posts", article: "Articles",
};

function lengthBand(text: string): string {
  const n = text.trim().length;
  if (n < 300) return "Short posts (under 300 characters)";
  if (n <= 1200) return "Medium-length posts (300 to 1,200 characters)";
  return "Long posts (over 1,200 characters)";
}

/** "about twice", "about 3 times", "about 40% more", "about half", "about 35% less". */
function howMuch(multiple: number): string {
  if (multiple >= 1.75) {
    const r = Math.round(multiple * 2) / 2;
    return r === 2 ? "about twice the usual engagement" : `about ${String(r).replace(/\.0$/, "")} times the usual engagement`;
  }
  if (multiple > 1) return `about ${Math.round((multiple - 1) * 100)}% more engagement than usual`;
  if (multiple <= 0.55 && multiple >= 0.45) return "about half the usual engagement";
  return `about ${Math.round((1 - multiple) * 100)}% less engagement than usual`;
}

export function performanceOf(posts: PerformancePost[], now: Date): Performance {
  const cut = now.getTime() - MIN_AGE_DAYS * DAY;
  const usable = posts
    .map((p) => ({ p, e: engagement(p), t: Date.parse(p.publishedAt) }))
    .filter((x): x is { p: PerformancePost; e: number; t: number } => x.e !== null && Number.isFinite(x.t) && x.t <= cut)
    .sort((a, b) => a.t - b.t);
  if (usable.length < MIN_POSTS) return { statements: [], enough: false };

  // Each post against the median of the 10 posts nearest to it in time (itself left out), on a log scale.
  const scored = usable.map((x, i) => {
    const others = usable.filter((_, j) => j !== i).sort((a, b) => Math.abs(a.t - x.t) - Math.abs(b.t - x.t)).slice(0, NEIGHBOURS);
    const usual = median(others.map((o) => o.e));
    return { ...x, ratio: Math.log((x.e + 1) / (usual + 1)) };
  });

  const bands = new Map<string, number[]>();
  const add = (label: string, r: number) => (bands.get(label) ?? bands.set(label, []).get(label)!).push(r);
  for (const s of scored) {
    add(FORMAT_LABEL[s.p.format] ?? `${s.p.format} posts`, s.ratio);
    add(lengthBand(s.p.text ?? ""), s.ratio);
    const topic = typeof s.p.topic === "string" ? s.p.topic.trim() : "";
    if (topic) add(`Posts about ${topic}`, s.ratio);
  }

  const statements = [...bands.entries()]
    .filter(([, rs]) => rs.length >= MIN_BAND)
    .map(([label, rs]) => ({ label, posts: rs.length, m: median(rs) }))
    .filter((b) => Math.abs(b.m) >= Math.log(STATE_AT))
    .sort((a, b) => Math.abs(b.m) - Math.abs(a.m))
    .slice(0, MAX_STATEMENTS)
    .map((b) => ({ text: `${b.label} get ${howMuch(Math.exp(b.m))}.`, posts: b.posts }));
  return { statements, enough: true };
}
