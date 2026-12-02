// supabase/functions/_shared/competitive/detectHandles.ts
//
// Social profiles for competitors, from their own websites. Moved out of the
// detect-competitor-handles function on 19 Oct 2026 so the client
// lifecycle's competitors step looks up the profiles of the three it picks
// with the same rules.
//
// Nearly every brand site links its own profiles in the header or footer, so
// the homepage comes first (free). A page that answers without any links
// falls through to a rendered read (Firecrawl) and the contact and about
// pages, then to a profile search (Firecrawl) when the site links nothing.
// Handles land in competitor_handles, one row per competitor and platform.
// A handle a person typed is never overwritten, and one a person removed
// (source 'rejected') never comes back. Nor is one the web search found in
// place of a wrong automatic handle (source 'search',
// social-read/competitorSearch.ts): a refresh would bring the wrong one back.

import { classifyUrl, extractIndexedProfiles, extractSocialHandles, mergeHandles, type DetectedHandle } from "./extractSocialHandles.ts";
import { fetchWithRateLimitRetry } from "./fetchWithRateLimitRetry.ts";
import type { Actor, CostContext } from "../cost/context.ts";
import { costCtx, hasKey, paid } from "../paid/index.ts";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

/** Firecrawl through the paying desk, with the rate-limit retry: `path` is under Firecrawl's API. */
const firecrawl = (cost: CostContext, path: string, init: RequestInit, timeoutMs: number) =>
  fetchWithRateLimitRetry(path, init, timeoutMs, { fetch: ((p: string, i?: RequestInit) => paid.fetch(cost, "firecrawl", p, i)) as typeof fetch, sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)) });

function normalizeUrl(websiteUrl: string): string {
  const url = websiteUrl.trim();
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

type SiteRead = { html: string; ok: boolean; warning?: string };

async function fetchDirect(url: string): Promise<SiteRead> {
  try {
    const resp = await fetch(url, { headers: { "User-Agent": BROWSER_UA, Accept: "text/html,*/*" }, redirect: "follow", signal: AbortSignal.timeout(8000) });
    if (!resp.ok) return { html: "", ok: false, warning: `Website returned HTTP ${resp.status}.` };
    return { html: await resp.text(), ok: true };
  } catch (e) {
    return { html: "", ok: false, warning: (e as Error)?.name === "TimeoutError" ? "Company website timed out." : "Company website address could not be reached." };
  }
}

/**
 * The rendered page plus the links Firecrawl found on it. Firecrawl's
 * onlyMainContent would drop the footer, where a brand puts its social links.
 */
async function fetchRendered(cost: CostContext, url: string): Promise<SiteRead> {
  if (!(await hasKey("firecrawl"))) return { html: "", ok: false, warning: "Rendered website lookup is not configured." };
  try {
    const fcResp = await firecrawl(cost, "/v1/scrape", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, formats: ["rawHtml", "links"], onlyMainContent: false, waitFor: 4000, timeout: 20000 }),
    }, 25000);
    if (!fcResp.ok) return { html: "", ok: false, warning: `Rendered website lookup returned HTTP ${fcResp.status}.` };
    const fcData = await fcResp.json();
    const siteStatus = Number(fcData.data?.metadata?.statusCode || 200);
    if (siteStatus >= 400) return { html: "", ok: false, warning: `Company website returned HTTP ${siteStatus}.` };
    const html = fcData.data?.rawHtml || fcData.data?.html || fcData.rawHtml || fcData.html || "";
    const links: string[] = fcData.data?.links || fcData.links || [];
    return { html: `${html}\n${links.join("\n")}`, ok: fcData.success !== false, ...(fcData.success === false ? { warning: "Rendered website lookup did not complete." } : {}) };
  } catch {
    return { html: "", ok: false, warning: "Rendered website lookup timed out or could not complete." };
  }
}

/** Pages that carry the social links when the homepage does not. */
const FALLBACK_PATHS = ["/contact", "/about", "/about-us", "/company"];
const ALL_PLATFORMS = ["instagram", "facebook", "tiktok", "linkedin", "youtube", "x"];

/** The site's domain as a search result would show it: "epicstudios.ai" for https://www.epicstudios.ai/. */
export function siteDomain(websiteUrl: string): string | null {
  try {
    return new URL(normalizeUrl(websiteUrl)).hostname.toLowerCase().replace(/^www\./, "") || null;
  } catch {
    return null;
  }
}

/** Results naming the brand's own site (EPIC Studios, 29 Nov 2026: a Norwich venue's page matched by name alone). */
export function resultsLinkingSite<T extends { title?: string; description?: string }>(results: T[], domain: string): T[] {
  const d = domain.toLowerCase();
  return results.filter((r) => `${r.title ?? ""} ${r.description ?? ""}`.toLowerCase().includes(d));
}

/** A handle as it is compared across platforms: lowercased, letters and digits only (social-read/confirm.ts handleStem). */
const handleStem = (h: unknown) => String(h ?? "").trim().replace(/^@/, "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * The profiles a search for the brand gave that belong to its site. A result
 * whose title or description names the site (resultsLinkingSite) is one; so is
 * a result whose handle is the handle of one of those, of one of the client's
 * own profiles already confirmed (`own`), or the site's address itself
 * ("epicstudiosai"). EPIC Studios, 2 Dec 2026: an Instagram result shows the
 * profile's name and counts, never its link, so its own Instagram, under the
 * same handle as its TikTok whose bio names epicstudios.ai, was always
 * dropped. The read confirms each the same way before its posts are read
 * (social-read/confirm.ts same_handle_as_own, handle_names_site).
 */
export function siteProfileResults<T extends { url?: string; title?: string; description?: string }>(results: T[], name: string, domain: string, own: string[] = []): DetectedHandle[] {
  const named = extractIndexedProfiles(resultsLinkingSite(results, domain), name);
  const anchors = new Set([...named.map((h) => h.handle), ...own, domain].map(handleStem).filter((s) => s.length >= 4));
  const sameHandle = extractIndexedProfiles(results.filter((r) => { const hit = classifyUrl(r.url || ""); return !!hit && anchors.has(handleStem(hit.handle)); }), name);
  return mergeHandles(named, sameHandle);
}

/** "platform:handle", lowercased: how a handle known to be wrong is named to the lookup. */
const handleKey = (h: Pick<DetectedHandle, "platform" | "handle">) => `${h.platform}:${String(h.handle ?? "").replace(/^@/, "").toLowerCase()}`;

/** `skip`: results that are a handle known to be wrong are dropped first, so they do not hide the one right profile on their platform. */
async function searchProfiles(cost: CostContext, name: string, opts: { siteDomain?: string | null; skip?: Set<string>; own?: string[] } = {}): Promise<{ handles: DetectedHandle[]; ok: boolean }> {
  if (!(await hasKey("firecrawl"))) return { handles: [], ok: false };
  try {
    const response = await firecrawl(cost, "/v1/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: `"${name.replace(/["\r\n]/g, " ")}" (site:instagram.com OR site:facebook.com OR site:linkedin.com OR site:youtube.com OR site:tiktok.com OR site:x.com)`, limit: 10 }),
    }, 20000);
    if (!response.ok) return { handles: [], ok: false };
    const data = await response.json();
    const all: Array<{ url?: string; title?: string; description?: string }> = Array.isArray(data.data) ? data.data : data.data?.web || [];
    const results = opts.skip?.size ? all.filter((r) => { const hit = classifyUrl(r.url || ""); return !hit || !opts.skip!.has(handleKey(hit)); }) : all;
    return { handles: opts.siteDomain ? siteProfileResults(results, name, opts.siteDomain, opts.own) : extractIndexedProfiles(results, name), ok: data.success !== false };
  } catch {
    return { handles: [], ok: false };
  }
}

/**
 * `skip`: handles already known to be wrong ("platform:handle", lowercased).
 * They are left out of what the site and the search give, and a platform
 * whose only link on the site is one of them is searched for on the web even
 * when the site links other profiles (JustAnswer, 1 Dec 2026: its homepage
 * links a Facebook page that does not exist).
 * `want`: platforms the caller needs a profile on; one the site does not link
 * is searched for on the web too.
 */
export async function detectForSite(cost: CostContext, websiteUrl: string, brandName?: string, opts: { searchNeedsSite?: boolean; skip?: string[]; want?: string[]; own?: string[] } = {}) {
  const skip = new Set((opts.skip ?? []).map((k) => k.toLowerCase()));
  const keep = (hs: DetectedHandle[]) => (skip.size ? hs.filter((h) => !skip.has(handleKey(h))) : hs);
  const base = normalizeUrl(websiteUrl);
  const direct = await fetchDirect(base);
  const groups = [keep(extractSocialHandles(direct.html, brandName))];
  const reads: SiteRead[] = [direct];
  if (ALL_PLATFORMS.some((p) => !groups[0].some((h) => h.platform === p))) {
    const more = await Promise.all([fetchRendered(cost, base), ...FALLBACK_PATHS.map((path) => fetchDirect(new URL(path, base).toString()))]);
    reads.push(...more);
    groups.push(...more.map((r) => keep(extractSocialHandles(r.html, brandName))));
  }
  const websiteHandles = mergeHandles(...groups);
  const neededPlatforms = [...[...skip].map((k) => k.split(":")[0]), ...(opts.want ?? []).map((p) => p.toLowerCase())];
  const searchWanted = !websiteHandles.length || neededPlatforms.some((p) => !websiteHandles.some((h) => h.platform === p));
  const searched = !searchWanted || !brandName ? { handles: [] as DetectedHandle[], ok: false } : await searchProfiles(cost, brandName, { siteDomain: opts.searchNeedsSite ? siteDomain(base) : null, skip, own: opts.own });
  const indexed = { ...searched, handles: keep(searched.handles) };
  return {
    handles: mergeHandles(websiteHandles, indexed.handles),
    searchedIndex: indexed.ok,
    /** The web search was not needed: the site itself linked a profile on every platform asked about. */
    siteAnswered: !searchWanted,
    readSucceeded: reads.some((r) => r.ok),
    // Missing optional contact or about pages do not make a homepage lookup a failure.
    warnings: [direct, reads[1]].filter((r): r is SiteRead => !!r && !r.ok).map((r) => r.warning!).filter(Boolean),
  };
}

/**
 * What a brand profile search gave. ok: the homepage loaded or the web search
 * answered. searched: the lookup reached an answer, because the web search
 * ran, or because the site itself linked a profile on every platform asked
 * about. A lookup that was not searched (Firecrawl down, refusing, timed out,
 * or no key) says nothing about the brand's profiles, so a caller that
 * records a search as done records it only when searched is true.
 */
export interface BrandProfiles { handles: DetectedHandle[]; ok: boolean; searched: boolean }

/**
 * A client's own profiles when its homepage and RivalIQ gave none (Lital, 26 Nov 2026): a competitor's reads, whose
 * search results must name the client's site, or carry the handle of a result that does or of `own` (the client's own
 * profiles already confirmed: siteProfileResults); with no website, the search by name alone (extractIndexedProfiles).
 */
export async function findBrandProfiles(cost: CostContext, brand: { name: string; website: string | null }, opts: { skip?: string[]; want?: string[]; own?: string[] } = {}): Promise<BrandProfiles> {
  if (brand.website && validWebsite(brand.website)) {
    // A searched profile must name the client's own site, or share a handle with one that does (siteProfileResults).
    const found = await detectForSite(cost, brand.website, brand.name, { searchNeedsSite: true, skip: opts.skip, want: opts.want, own: opts.own });
    return { handles: found.handles, ok: found.readSucceeded || found.searchedIndex, searched: found.searchedIndex || found.siteAnswered };
  }
  if (!brand.name.trim()) return { handles: [], ok: false, searched: false };
  const skip = new Set((opts.skip ?? []).map((k) => k.toLowerCase()));
  const found = await searchProfiles(cost, brand.name, { skip });
  return { ...found, handles: found.handles.filter((h) => !skip.has(handleKey(h))), searched: found.ok };
}

// deno-lint-ignore no-explicit-any
type Db = any;

export interface DetectTarget {
  id: string;
  client_id: string;
  name: string;
  website_url: string | null;
}

export interface DetectResult {
  competitor_id: string;
  detected: DetectedHandle[];
  status: string;
  warnings?: string[];
}

const NO_WEBSITE = "No company website is on file.";
const BAD_WEBSITE = "The website address on file is not a valid web address.";
const LOOKUP_FAILED = "The profile lookup could not finish; it runs again later.";

/** Whether a website address can be read at all ("acme .com" cannot). */
function validWebsite(websiteUrl: string): boolean {
  try {
    return new URL(normalizeUrl(websiteUrl)).hostname.includes(".");
  } catch {
    return false;
  }
}

/** Who asked for a lookup, for the cost of its Firecrawl reads (each competitor's client is the one charged). */
export interface LookupBy { actor: Actor; executionId?: string | null; userId?: string | null }

/**
 * Look up and save the profiles of these competitors, one after another
 * (target sites are third parties). `refresh` replaces earlier automatic
 * finds; without it only missing platforms are filled.
 */
export async function detectCompetitorHandles(db: Db, competitors: DetectTarget[], opts: { refresh?: boolean; by: LookupBy }): Promise<{ results: DetectResult[]; writeErrors: string[] }> {
  const manual = new Set<string>();
  const rejected = new Set<string>();
  const writeErrors: string[] = [];
  const ids = competitors.map((c) => c.id);
  if (ids.length > 0) {
    const { data: rows, error } = await db.from("competitor_handles").select("competitor_id, platform, source").in("competitor_id", ids).in("source", ["manual", "rivaliq", "rejected", "search"]);
    if (error) throw new Error("Could not verify existing handle decisions. No handles were changed.");
    for (const r of rows || []) {
      const k = `${r.competitor_id}:${r.platform}`;
      if (r.source === "rejected") rejected.add(k);
      else manual.add(k);
    }
  }
  const results: DetectResult[] = [];
  for (const comp of competitors) {
    const saveStatus = async (status: string, warnings: string[] = []) => {
      const { error } = await db.from("competitors").update({
        profile_detection: { status, discovery_version: 2, detail: warnings.join(" "), checked_at: new Date().toISOString() },
      }).eq("id", comp.id);
      if (error) throw new Error("Could not save profile lookup progress.");
    };
    if (!comp.website_url) {
      await saveStatus("missing_website", [NO_WEBSITE]);
      results.push({ competitor_id: comp.id, detected: [], status: "missing_website", warnings: [NO_WEBSITE] });
      continue;
    }
    // QA 22 Nov 2026 (P30-02): an address that does not parse made the
    // lookup throw after "running" was saved, so the row read "running" for
    // good and the competitors after it were never looked up. It ends as
    // failed with the reason, and any other throw ends this competitor alone.
    if (!validWebsite(comp.website_url)) {
      await saveStatus("failed", [BAD_WEBSITE]);
      results.push({ competitor_id: comp.id, detected: [], status: "failed", warnings: [BAD_WEBSITE] });
      continue;
    }
    await saveStatus("running");
    const previousWriteErrors = writeErrors.length;
    let discovery: Awaited<ReturnType<typeof detectForSite>>;
    try {
      const cost = costCtx({ clientId: comp.client_id, feature: "competitors.detect_handles", actor: opts.by.actor, executionId: opts.by.executionId ?? null, userId: opts.by.userId ?? null });
      discovery = await detectForSite(cost, comp.website_url, comp.name);
    } catch {
      await saveStatus("failed", [LOOKUP_FAILED]);
      results.push({ competitor_id: comp.id, detected: [], status: "failed", warnings: [LOOKUP_FAILED] });
      continue;
    }
    const saved: string[] = [];
    for (const h of discovery.handles) {
      const k = `${comp.id}:${h.platform}`;
      // A handle a person deleted stays deleted; one a person typed (or RivalIQ tracks, or the search found in place of a wrong one) is kept.
      if (rejected.has(k)) continue;
      if (opts.refresh && manual.has(k)) { saved.push(h.platform); continue; }
      const row = {
        competitor_id: comp.id, client_id: comp.client_id, platform: h.platform, handle: h.handle, profile_url: h.profile_url,
        is_active: true, detection_confidence: h.confidence, source: "auto",
        ...(opts.refresh ? { detected_at: new Date().toISOString() } : {}),
      };
      const { error: upErr } = await db.from("competitor_handles").upsert(row, { onConflict: "competitor_id,platform", ...(opts.refresh ? {} : { ignoreDuplicates: true }) });
      if (upErr) { writeErrors.push(`${comp.name} ${h.platform}: ${upErr.message}`); continue; }
      saved.push(h.platform);
    }
    const retained = discovery.handles.filter((h) => saved.includes(h.platform));
    const failedWrite = writeErrors.length > previousWriteErrors;
    const status = failedWrite ? "failed" : retained.length ? "found" : !discovery.readSucceeded ? (discovery.searchedIndex ? "unverified" : "failed") : discovery.warnings.length ? "partial" : "not_found";
    const warnings = failedWrite ? ["Profiles could not be saved; the lookup runs again later."]
      : retained.length ? []
      : status === "unverified" ? ["The company website is unavailable and no official social profile was verified."]
      : discovery.warnings;
    await saveStatus(status, warnings);
    results.push({ competitor_id: comp.id, detected: retained, status, warnings });
  }
  return { results, writeErrors };
}
