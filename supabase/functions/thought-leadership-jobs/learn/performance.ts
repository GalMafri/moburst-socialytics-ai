// What performs in a person's posts, by engagement against nearby posts.

import type { PersonPost } from "../reader.ts";

export const MIN_AGE_DAYS = 7;
export const NEIGHBOURS = 10;
export const MIN_POSTS = 15;
export const MIN_BAND = 5;
export const STATE_AT = 1.3;
const MAX_STATEMENTS = 6;
const DAY = 86_400_000;

export type PerformancePost = PersonPost & { topic?: string | null };

export interface Performance {
  statements: Array<{ text: string; posts: number }>;
  /**
   * The format or length that does best of the person's own, when it clearly leads and no statement says so. What they
   * post most is their usual, so it never does better than usual (Lital, 23 Dec 2026: image posts, 89 of 103,
   * did best and only "Articles do worst" was said).
   */
  best?: Array<{ label: string; posts: number }>;
  enough: boolean;
}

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

const WORDS_FORMATS: ReadonlySet<string> = new Set(["text", "image", "carousel"]);

export type LengthBand = "short" | "medium" | "long";

export const LENGTH_LABEL: Record<LengthBand, string> = {
  short: "Short posts (under 300 characters)", medium: "Medium-length posts (300 to 1,200 characters)", long: "Long posts (over 1,200 characters)",
};

/** The length band a post's words fall in, as performanceOf states it. */
export function lengthBandOf(text: string): LengthBand {
  const n = text.trim().length;
  return n < 300 ? "short" : n <= 1200 ? "medium" : "long";
}

const lengthBand = (text: string): string => LENGTH_LABEL[lengthBandOf(text)];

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

  const scored = usable.map((x, i) => {
    const others = usable.filter((_, j) => j !== i).sort((a, b) => Math.abs(a.t - x.t) - Math.abs(b.t - x.t)).slice(0, NEIGHBOURS);
    const usual = median(others.map((o) => o.e));
    return { ...x, ratio: Math.log((x.e + 1) / (usual + 1)) };
  });

  const bands = new Map<string, number[]>();
  const kinds: Record<"format" | "length", Set<string>> = { format: new Set(), length: new Set() };
  const add = (label: string, r: number, kind?: "format" | "length") => {
    (bands.get(label) ?? bands.set(label, []).get(label)!).push(r);
    if (kind) kinds[kind].add(label);
  };
  for (const s of scored) {
    add(FORMAT_LABEL[s.p.format] ?? `${s.p.format} posts`, s.ratio, "format");
    // Only posts whose words are the post have a length. QA 2 Dec 2026, T2-02: article and video shares with no
    // words of their own were stated again as "Short posts".
    if (WORDS_FORMATS.has(s.p.format) && (s.p.text ?? "").trim()) add(lengthBand(s.p.text ?? ""), s.ratio, "length");
    const topic = typeof s.p.topic === "string" ? s.p.topic.trim() : "";
    if (topic) add(`Posts about ${topic}`, s.ratio);
  }

  const judged = [...bands.entries()].filter(([, rs]) => rs.length >= MIN_BAND).map(([label, rs]) => ({ label, posts: rs.length, m: median(rs) }));
  const statements = judged
    .filter((b) => Math.abs(b.m) >= Math.log(STATE_AT))
    .sort((a, b) => Math.abs(b.m) - Math.abs(a.m))
    .slice(0, MAX_STATEMENTS)
    .map((b) => ({ text: `${b.label} get ${howMuch(Math.exp(b.m))}.`, posts: b.posts }));
  const best = (["format", "length"] as const).flatMap((kind) => {
    const [first, second] = judged.filter((b) => kinds[kind].has(b.label)).sort((a, b) => b.m - a.m);
    // One alone has nothing to lead; one that beats the usual, or falls under it, is a statement above.
    if (!second || first.m - second.m < Math.log(STATE_AT) || Math.abs(first.m) >= Math.log(STATE_AT)) return [];
    return [{ label: first.label, posts: first.posts }];
  });
  return { statements, ...(best.length ? { best } : {}), enough: true };
}

/**
 * The statements of a stored performance (tl_people.performance) the plan and the draft may use: none unless it was
 * enough to tell, so a person with too few posts is told nothing about what performs.
 */
export function performanceStatements(p: unknown): Array<{ text: string; posts?: number }> {
  const v = (p && typeof p === "object" ? p : {}) as { enough?: unknown; statements?: unknown };
  if (v.enough !== true || !Array.isArray(v.statements)) return [];
  return (v.statements as Array<{ text?: unknown; posts?: unknown }>).flatMap((s) =>
    typeof s?.text === "string" && s.text.trim() ? [{ text: s.text.trim(), ...(typeof s.posts === "number" ? { posts: s.posts } : {}) }] : []
  );
}

/** What does best of the person's own formats or lengths, from a stored performance: in words, and read. */
export function performanceBest(p: unknown): Array<{ text: string; posts?: number; read: StatementRead }> {
  const v = (p && typeof p === "object" ? p : {}) as { enough?: unknown; best?: unknown };
  if (v.enough !== true || !Array.isArray(v.best)) return [];
  return (v.best as Array<{ label?: unknown; posts?: unknown }>).flatMap((b) => {
    const label = typeof b?.label === "string" ? b.label.trim() : "";
    const about = label ? readLabel(label) : null;
    if (!about) return [];
    return [{ text: `${label} do best of all their ${about.dimension === "length" ? "lengths" : "formats"}.`, ...(typeof b.posts === "number" ? { posts: b.posts } : {}), read: { ...about, better: true } }];
  });
}

/** What the last change in the statements was: kept on the stored performance until the next one. */
export interface PerformanceChange { at: string; added: string[]; dropped: string[] }

const senseOf = (text: string): string => {
  const r = readStatement(text);
  return r ? `${r.dimension}:${r.subject.toLowerCase()}:${r.better}` : text.trim().toLowerCase();
};

/**
 * What a new performance says that the stored one did not, and what it no longer says. A finding whose size alone moved
 * is the same finding. With nothing new, the change already on the stored one stays; null with nothing stored before.
 */
export function changeSince(before: unknown, after: Performance, at: string): PerformanceChange | null {
  if (!before || typeof before !== "object") return null;
  const was = performanceStatements(before).map((s) => s.text), is = performanceStatements(after).map((s) => s.text);
  const had = new Set(was.map(senseOf)), has = new Set(is.map(senseOf));
  const added = is.filter((t) => !had.has(senseOf(t))), dropped = was.filter((t) => !has.has(senseOf(t)));
  if (added.length || dropped.length) return { at, added, dropped };
  return (before as { changed?: PerformanceChange }).changed ?? null;
}

export interface StatementRead { dimension: "format" | "length" | "topic"; subject: string; better: boolean }

const FORMAT_OF = new Map(Object.entries(FORMAT_LABEL).map(([k, v]) => [v.toLowerCase(), k]));
const LENGTH_OF = new Map((Object.entries(LENGTH_LABEL) as Array<[LengthBand, string]>).map(([k, v]) => [v.toLowerCase(), k]));

/** What a band's name speaks of: a format key, a length band or a topic. Null for a name it cannot read. */
function readLabel(label: string): Omit<StatementRead, "better"> | null {
  const topic = /^Posts about (.+)$/.exec(label);
  if (topic) return { dimension: "topic", subject: topic[1].trim() };
  const length = LENGTH_OF.get(label.toLowerCase());
  if (length) return { dimension: "length", subject: length };
  const format = FORMAT_OF.get(label.toLowerCase()) ?? (/^(\S+) posts$/i.exec(label)?.[1].toLowerCase() ?? null);
  return format ? { dimension: "format", subject: format } : null;
}

/**
 * What one statement says, read from its words (stored rows hold only the words): its dimension, its subject (a
 * format key, a length band or a topic) and whether it does better than usual. Null for words it cannot read.
 * A trailing "(N posts)" is allowed.
 */
export function readStatement(text: string): StatementRead | null {
  const m = /^(.+?) get (about .+?)\.?(?:\s*\(\d+ posts?\))?$/.exec(text.trim());
  if (!m) return null;
  const how = m[2];
  const better = /more engagement|times the usual|twice the usual/.test(how);
  if (!better && !/less engagement|half the usual/.test(how)) return null;
  const about = readLabel(m[1].trim());
  return about ? { ...about, better } : null;
}
