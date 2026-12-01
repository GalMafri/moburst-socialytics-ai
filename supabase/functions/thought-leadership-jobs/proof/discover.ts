// A site's proof pages from Firecrawl's map.

import type { CostContext } from "../../_shared/cost/context.ts";
import { paid } from "../../_shared/paid/index.ts";
import { httpUrl, ownDomain, pageKey } from "./normalise.ts";

export const MAX_SITE_PAGES = 25;
// Whole words in the path; a lower rank is read first (case studies before press before blog posts).
const PROOF_WORDS: Record<string, number> = { case: 0, customer: 0, customers: 0, result: 0, results: 0, success: 0, story: 1, stories: 1, press: 1, news: 1, newsroom: 1, blog: 2 };
const SKIP_SEGMENT = new Set(["wp-json", "wp-content", "wp-admin", "feed", "rss", "category", "categories", "tag", "tags", "author", "page", "search", "amp"]);
const SECTION_INDEX = /^(blog|news|newsroom|press|customers|stories|results|case[-_]?stud(y|ies)|success[-_]stories)$/;
const MAP_LIMIT = 500;
const ASSET = /\.(png|jpe?g|gif|svg|webp|ico|css|js|json|xml|zip|mp4|mp3|woff2?)$/i;

export class MapFailed extends Error {}

export function proofRank(path: string): number | null {
  const segments = path.toLowerCase().split("/").filter(Boolean);
  if (!segments.length || segments.some((s) => SKIP_SEGMENT.has(s))) return null;
  if (segments.length === 1 && SECTION_INDEX.test(segments[0])) return null;
  for (const segment of segments) {
    const ranks = segment.split(/[^a-z0-9]+/).map((w) => PROOF_WORDS[w]).filter((r): r is number => r !== undefined);
    if (ranks.length) return Math.min(...ranks);
  }
  return null;
}

function linkUrl(l: unknown): string | null {
  if (typeof l === "string") return l;
  if (l && typeof l === "object" && typeof (l as { url?: unknown }).url === "string") return (l as { url: string }).url;
  return null;
}

export async function discoverPages(site: string, cost: CostContext): Promise<string[]> {
  const url = httpUrl(site);
  if (!url) return [];
  let data: { success?: boolean; links?: unknown } | null;
  try {
    const response = await paid.fetch(cost, "firecrawl", "/v1/map", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, includeSubdomains: true, limit: MAP_LIMIT }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw new MapFailed(`Firecrawl's map answered ${response.status}`);
    data = await response.json();
  } catch (e) {
    if (e instanceof MapFailed) throw e;
    throw new MapFailed(`Firecrawl's map failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!data || data.success === false || !Array.isArray(data.links)) throw new MapFailed("Firecrawl's map gave no links");

  const found: Array<{ page: string; rank: number }> = [];
  const seen = new Set<string>();
  for (const l of data.links) {
    const page = httpUrl(linkUrl(l));
    if (!page || !ownDomain(page, url)) continue;
    const path = new URL(page).pathname;
    const rank = ASSET.test(path) ? null : proofRank(path);
    if (rank === null) continue;
    const key = pageKey(page);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    found.push({ page, rank });
  }
  return found.sort((a, b) => a.rank - b.rank).slice(0, MAX_SITE_PAGES).map((f) => f.page);
}
