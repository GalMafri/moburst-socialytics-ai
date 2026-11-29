// A site's proof pages from Firecrawl's map.

import type { CostContext } from "../../_shared/cost/context.ts";
import { paid } from "../../_shared/paid/index.ts";
import { httpUrl, ownDomain, pageKey } from "./normalise.ts";

export const MAX_SITE_PAGES = 25;
export const PROOF_PATH = /case|customer|result|stor|press|news|blog/i;
const MAP_LIMIT = 500;
const ASSET = /\.(png|jpe?g|gif|svg|webp|ico|css|js|json|xml|zip|mp4|mp3|woff2?)$/i;

export class MapFailed extends Error {}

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

  const out: string[] = [];
  const seen = new Set<string>();
  for (const l of data.links) {
    const page = httpUrl(linkUrl(l));
    if (!page || !ownDomain(page, url)) continue;
    const path = new URL(page).pathname;
    if (!PROOF_PATH.test(path) || ASSET.test(path)) continue;
    const key = pageKey(page);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(page);
    if (out.length >= MAX_SITE_PAGES) break;
  }
  return out;
}
