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
 */
export function pickArticles(articles: SatelliteArticle[], sessions: Map<string, number>, usedIds: Set<number>, n: number, today: string): PickedArticle[] {
  return articles
    .filter((a) => !usedIds.has(a.article_id) && ageDays(a.created_at, today) <= MAX_AGE_DAYS)
    .map((a) => {
      const s = sessions.get(`/${a.slug}/`) ?? 0;
      return { ...a, sessions: s, score: s + Math.max(0, FRESH_BONUS_DAYS - ageDays(a.created_at, today)) };
    })
    .sort((a, b) => b.score - a.score || Date.parse(b.created_at) - Date.parse(a.created_at) || b.article_id - a.article_id)
    .slice(0, Math.max(0, n));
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
