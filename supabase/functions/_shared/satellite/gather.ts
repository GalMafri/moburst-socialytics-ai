// supabase/functions/_shared/satellite/gather.ts
//
// What a Satellite site's week is planned from (Satellite publisher, spec
// section 3): the site's own recent articles in place of the social evidence
// gatherEvidence reads for every other client. Each of the site's platforms
// gets one post per article, and the week takes at most posts_per_week
// articles. Errors from the Satellites API (SatellitesError) are left to the
// planner, which closes the week with their message.

import type { Gathered } from "../calendar/runWeek.ts";
import type { EvidenceItem, RhythmLine } from "../calendar/evidence.ts";
import { articleEvidence, articleMaterial, pickArticles, usedArticles } from "./articles.ts";
import { recentArticles, sessionsByPath, type SatelliteArticle } from "./satellitesApi.ts";
import { featuredImageUrl, readWpPost, type WpArticle } from "./wordpress.ts";
import { capsOf } from "./spend.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

/** What the plan says when the site has no article to post about. */
export const NO_ARTICLES_REASON = "No new articles to post about this week.";

/** What the plan says when the site has no platform to post on. */
export const NO_PLATFORMS_REASON = "This site has no platforms to post on yet.";

/** Articles published in this many days can be posted about. */
const ARTICLE_DAYS = 30;
/** Traffic is read over this many days, up to yesterday. */
const SESSION_DAYS = 14;
/** Articles picked beyond the week's need, so one WordPress cannot read is replaced by the next. */
const SPARE_ARTICLES = 3;
/** posts_per_week when the site row has none (the column's default). */
const DEFAULT_POSTS_PER_WEEK = 3;

/** The readers the gather uses, replaced in tests. */
export interface GatherDeps {
  recentArticles: (domain: string, sinceDay: string) => Promise<SatelliteArticle[]>;
  sessionsByPath: (domain: string, fromDay: string, toDay: string) => Promise<Map<string, number>>;
  readWpPost: (domain: string, wpPostId: number) => Promise<WpArticle | null>;
  featuredImageUrl: (domain: string, mediaId: number) => Promise<string | null>;
}

const LIVE: GatherDeps = {
  recentArticles: (domain, sinceDay) => recentArticles(domain, sinceDay),
  sessionsByPath: (domain, fromDay, toDay) => sessionsByPath(domain, fromDay, toDay),
  readWpPost: (domain, wpPostId) => readWpPost(domain, wpPostId),
  featuredImageUrl: (domain, mediaId) => featuredImageUrl(domain, mediaId),
};

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * The week's articles as the planner's evidence (A1..An) and its rhythm: one
 * line per platform of the site, each with as many posts as articles were
 * read (at most posts_per_week), on no fixed days or time, so the posts are
 * spread the way the planner spreads any week (weekPlan.ts spreadDays).
 * `avoid` holds the titles of the articles posted about in the last 60 days.
 * Nothing social is read: every other part is empty. No article read leaves
 * the evidence empty and each platform at 0 posts; a site with no platform
 * reads no article and has no rhythm line. The caps as they are now
 * (spend.ts satellite_caps) bound a site linked before they were lowered:
 * at most caps.posts_per_week articles, on the first caps.platforms of its
 * platforms.
 */
export async function satelliteGather(admin: Db, client: Record<string, any>, now: Date, opts: { week: string }, deps: GatherDeps = LIVE): Promise<Gathered> {
  const { data: site, error } = await admin.from("satellite_sites").select("domain, platforms, posts_per_week").eq("client_id", client.id).maybeSingle();
  if (error) throw new Error(`Could not read the Satellite site: ${error.message}`);
  if (!site) throw new Error("The Satellite site's settings are missing.");
  const caps = await capsOf(admin);
  const domain = String(site.domain);
  const perWeek = Math.min(Number(site.posts_per_week ?? DEFAULT_POSTS_PER_WEEK), caps.posts_per_week);
  const platforms: string[] = (Array.isArray(site.platforms) ? site.platforms : []).map(String).filter(Boolean).slice(0, caps.platforms);
  if (!platforms.length) return gathered([], [], []);
  const today = now.toISOString().slice(0, 10);
  const [articles, sessions, used] = await Promise.all([
    deps.recentArticles(domain, addDays(today, -ARTICLE_DAYS)),
    deps.sessionsByPath(domain, addDays(today, -SESSION_DAYS), addDays(today, -1)),
    usedArticles(admin, client.id, today),
  ]);
  const picked = pickArticles(articles, sessions, used.ids, perWeek + SPARE_ARTICLES, today, used.titles);
  const material = await articleMaterial(domain, picked, perWeek, deps);
  const count = material.length;
  const rhythm: RhythmLine[] = platforms.map((platform) => ({ platform, perWeek: count, days: [], time: null, average: count, source: "setting" }));
  return gathered(rhythm, articleEvidence(material), used.titles);
}

/** A Satellite week's Gathered: its rhythm, its articles and the titles to stay off; nothing social. */
function gathered(rhythm: RhythmLine[], evidence: EvidenceItem[], avoid: string[]): Gathered {
  return {
    own: [],
    learnedRhythm: [],
    rhythm,
    rhythmSources: { platforms: "satellite", competitor_weeks: 0, competitor_companies: 0, unrated: [] },
    evidence,
    avoid,
    thin: [],
    examples: {},
    hashtags: { instagram: [], tiktok: [], linkedin: [] },
    fallbackRates: { competitors: {}, allTracked: null },
    sources: { sprout: "not_connected", feed_weeks: 0, report: null, topics: 0, trends: "none" },
    stories: { stories: 0, average: 0, perWeek: 0 },
    outside: [],
  };
}

/** The hosts the articles' own links are on, lowercase and without www: the site's own, for the copy checks' link rule. */
export function articleHosts(evidence: EvidenceItem[]): string[] {
  const hosts = new Set<string>();
  for (const e of evidence) {
    if (e.kind !== "article" || !e.link) continue;
    try {
      hosts.add(new URL(e.link).hostname.toLowerCase().replace(/^www\./, ""));
    } catch {
      // A link that is not a URL adds no host.
    }
  }
  return [...hosts];
}
