// supabase/functions/_shared/satellite/articles.ts
//
// Picks which of a Satellite site's own recent articles the week's posts are
// made from, and gathers their text. The pick is traffic plus freshness; the
// planner reads the result as evidence ("A1".."An").

import type { EvidenceItem } from "../calendar/evidence.ts";
import type { SatelliteArticle } from "./satellitesApi.ts";
import type { WpArticle } from "./wordpress.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

/** An article created more than this many days ago is left out. */
const MAX_AGE_DAYS = 30;
/** An article a post of the site used within this many days is left out. */
export const USED_WINDOW_DAYS = 60;
/** Freshness bonus: this many points for a new article, one less per day of age. */
const FRESH_BONUS_DAYS = 10;

export interface PickedArticle extends SatelliteArticle { sessions: number; score: number }
export interface ArticleMaterial { article: PickedArticle; excerpt: string; text: string; imageUrl: string | null }

const DAY_MS = 86_400_000;
const dayMs = (day: string) => Date.parse(`${day.slice(0, 10)}T00:00:00Z`);

/** Whole days from the article's UTC creation day to today (YYYY-MM-DD, UTC). */
function ageDays(createdAt: string, today: string): number {
  return Math.round((dayMs(today) - dayMs(new Date(createdAt).toISOString())) / DAY_MS);
}

/**
 * Score is sessions in the last 14 days plus max(0, 10 - age in days). Equal
 * scores go to the newer article, then to the higher id, so the order never
 * changes between runs.
 *
 * Then the week keeps to one article per subject: walking the ranked list, an
 * article on the same subject (sameSubject) as one already kept, or as a title
 * the site posted about recently, waits behind the others. The skipped ones
 * fill the week, in rank order, only when there are not n distinct subjects.
 */
export function pickArticles(articles: SatelliteArticle[], sessions: Map<string, number>, usedIds: Set<number>, n: number, today: string, recentTitles: string[] = []): PickedArticle[] {
  const ranked = articles
    .filter((a) => !usedIds.has(a.article_id) && ageDays(a.created_at, today) <= MAX_AGE_DAYS)
    .map((a) => {
      const s = sessions.get(`/${a.slug}/`) ?? 0;
      return { ...a, sessions: s, score: s + Math.max(0, FRESH_BONUS_DAYS - ageDays(a.created_at, today)) };
    })
    .sort((a, b) => b.score - a.score || Date.parse(b.created_at) - Date.parse(a.created_at) || b.article_id - a.article_id);
  const want = Math.max(0, n);
  const common = commonWords(ranked.map((a) => a.title));
  const taken = recentTitles.map((t) => subjectOf(t, common));
  const kept: PickedArticle[] = [];
  const waiting: PickedArticle[] = [];
  for (const a of ranked) {
    if (kept.length >= want) break;
    const subject = subjectOf(a.title, common);
    if (taken.some((t) => sameSubject(t, subject))) { waiting.push(a); continue; }
    kept.push(a);
    taken.push(subject);
  }
  return [...kept, ...waiting].slice(0, want);
}

/** An article title's subject: its lead phrase before a colon (if any) and its key words. */
export interface Subject { lead: string | null; words: Set<string> }

/** Words that say nothing about a subject. */
const FILLER = new Set([
  "the", "and", "for", "with", "from", "into", "your", "you", "our", "how", "why", "what", "when", "who", "that", "this", "these", "those",
  "are", "was", "were", "will", "can", "get", "its", "not", "but", "all", "any", "new", "more", "most", "than", "about", "out", "use", "using",
  "best", "top", "guide", "tips", "ways", "work", "works", "make", "made", "need", "know", "every", "here", "there",
]);
/** A word in at least this share of a site's candidate titles is the site's own vocabulary, not a subject. */
const COMMON_SHARE = 0.5;
/** The common-word rule needs at least this many candidates to tell a site's vocabulary apart. */
const COMMON_MIN_TITLES = 4;

const tokens = (text: string) => (text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !FILLER.has(w));

/** Key words used by half or more of the titles, when there are at least four titles. */
function commonWords(titles: string[]): Set<string> {
  if (titles.length < COMMON_MIN_TITLES) return new Set();
  const counts = new Map<string, number>();
  for (const t of titles) for (const w of new Set(tokens(t))) counts.set(w, (counts.get(w) ?? 0) + 1);
  return new Set([...counts].filter(([, c]) => c / titles.length >= COMMON_SHARE).map(([w]) => w));
}

/** The title's subject. `common` words (the site's own vocabulary) are left out of its key words. */
export function subjectOf(title: string, common: Set<string> = new Set()): Subject {
  const colon = title.indexOf(":");
  const lead = colon > 0 ? (title.slice(0, colon).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ") : "";
  return { lead: lead || null, words: new Set(tokens(title).filter((w) => !common.has(w))) };
}

/** The same subject: the same lead phrase before a colon, or two or more key words in common. */
export function sameSubject(a: Subject, b: Subject): boolean {
  if (a.lead && a.lead === b.lead) return true;
  let shared = 0;
  for (const w of a.words) if (b.words.has(w) && ++shared >= 2) return true;
  return false;
}

/**
 * Reads the picked articles in order and stops once `want` are read. An article
 * with no WordPress post, or whose post cannot be read, is skipped. The image
 * is looked up only for a kept article; a failed lookup leaves it without one.
 */
export async function articleMaterial(
  domain: string,
  picked: PickedArticle[],
  want: number,
  deps: {
    readWpPost: (domain: string, wpPostId: number) => Promise<WpArticle | null>;
    featuredImageUrl: (domain: string, mediaId: number) => Promise<string | null>;
  },
): Promise<ArticleMaterial[]> {
  const out: ArticleMaterial[] = [];
  for (const article of picked) {
    if (out.length >= want) break;
    if (article.wp_post_id === null) continue;
    const post = await deps.readWpPost(domain, article.wp_post_id);
    if (!post) continue;
    let imageUrl: string | null = null;
    if (post.featuredMediaId !== null) {
      try {
        imageUrl = await deps.featuredImageUrl(domain, post.featuredMediaId);
      } catch {
        imageUrl = null;
      }
    }
    out.push({ article, excerpt: post.excerpt, text: post.text, imageUrl });
  }
  return out;
}

/** The planner's evidence for the articles: A1..An, each linked to its canonical URL. */
export function articleEvidence(m: ArticleMaterial[]): EvidenceItem[] {
  return m.map(({ article, excerpt, text }, i) => ({
    id: `A${i + 1}`,
    kind: "article",
    text: [article.title, article.category, excerpt, text].filter((p) => p && p.trim()).join("\n"),
    link: article.canonical_url,
    date: new Date(article.created_at).toISOString().slice(0, 10),
    metric: "sessions_14d",
    value: article.sessions,
    articleId: article.article_id,
    title: article.title,
  }));
}

/**
 * The articles the site's posts used in the last 60 days, and those planned
 * for later dates (a post planned ahead still uses its article): their ids,
 * and their titles once each, for the planner to stay off their subjects.
 */
export async function usedArticles(db: Db, clientId: string, today: string): Promise<{ ids: Set<number>; titles: string[] }> {
  const since = new Date(dayMs(today) - USED_WINDOW_DAYS * DAY_MS).toISOString().slice(0, 10);
  const { data, error } = await db.from("calendar_posts").select("raw").eq("client_id", clientId).gte("post_date", since);
  if (error) throw new Error(`Could not read the articles already used: ${error.message}`);
  const ids = new Set<number>();
  const titles = new Set<string>();
  for (const row of (data ?? []) as Array<{ raw: { article?: { article_id?: unknown; title?: unknown } } | null }>) {
    const id = Number(row.raw?.article?.article_id);
    if (row.raw?.article?.article_id != null && Number.isFinite(id)) ids.add(id);
    const title = row.raw?.article?.title;
    if (typeof title === "string" && title.trim()) titles.add(title.trim());
  }
  return { ids, titles: [...titles] };
}

/** Ids of the articles the site's posts used (usedArticles). */
export async function usedArticleIds(db: Db, clientId: string, today: string): Promise<Set<number>> {
  return (await usedArticles(db, clientId, today)).ids;
}
