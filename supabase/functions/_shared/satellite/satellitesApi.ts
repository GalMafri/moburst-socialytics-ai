// supabase/functions/_shared/satellite/satellitesApi.ts
//
// Reads from Moburst's own Satellites API: a site's record, its recent articles and its traffic per page.
// SATELLITES_API_URL is the API root up to and including /api/public/v1; SATELLITES_API_TOKEN is the bearer.

type Fetch = typeof fetch;

export interface SatelliteSite { site_id: number; domain: string; site_name: string; niche: string | null; language: string | null; status: string }
export interface SatelliteArticle {
  article_id: number; title: string; slug: string; canonical_url: string; category: string | null;
  created_at: string; published_at: string | null; wp_post_id: number | null;
}

export const SATELLITES_AUTH = (token: string) => ({ Authorization: `Bearer ${token}` });

/** status: the HTTP status the API answered with, for a refused request. */
export class SatellitesError extends Error {
  constructor(public code: "not_configured" | "unreachable" | "refused", message: string, public status?: number) {
    super(message);
    this.name = "SatellitesError";
  }
}

/** Most pages one read follows, so a bad answer can never loop. */
const MAX_PAGES = 20;
/** How long one request may take, answer read included, before it is given up as unreachable. */
const TIMEOUT_MS = 20_000;
const TOO_SLOW = `The Satellites API did not answer within ${TIMEOUT_MS / 1000} seconds.`;

/** A request the time limit stopped (TimeoutError), or one stopped another way (AbortError). */
const stopped = (e: unknown) => {
  const name = (e as { name?: unknown } | null)?.name;
  return name === "TimeoutError" || name === "AbortError";
};

interface Envelope { data?: unknown[]; meta?: { has_more?: boolean; next_offset?: number | null } }

async function getPage(path: string, params: Record<string, string | number>, f: Fetch): Promise<Envelope> {
  const base = (Deno.env.get("SATELLITES_API_URL") ?? "").trim().replace(/\/+$/, "");
  const token = (Deno.env.get("SATELLITES_API_TOKEN") ?? "").trim();
  if (!base || !token) throw new SatellitesError("not_configured", "The Satellites API address or token is not set.");
  const url = `${base}${path}?${new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))}`;
  let res: Response;
  try {
    res = await f(url, { headers: { ...SATELLITES_AUTH(token), Accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    if (stopped(e)) throw new SatellitesError("unreachable", TOO_SLOW);
    throw new SatellitesError("unreachable", `The Satellites API could not be reached: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw new SatellitesError("refused", `The Satellites API refused the request (status ${res.status}).`, res.status);
  }
  try {
    return (await res.json()) as Envelope;
  } catch (e) {
    if (stopped(e)) throw new SatellitesError("unreachable", TOO_SLOW);
    throw new SatellitesError("refused", `The Satellites API answered with something unreadable (status ${res.status}).`, res.status);
  }
}

/** Every row of a list endpoint, following meta.has_more and meta.next_offset. */
async function getAll(path: string, params: Record<string, string | number>, f: Fetch): Promise<Array<Record<string, unknown>>> {
  const rows: Array<Record<string, unknown>> = [];
  let offset = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const body = await getPage(path, { ...params, offset }, f);
    rows.push(...((body.data ?? []) as Array<Record<string, unknown>>));
    const next = body.meta?.next_offset;
    if (!body.meta?.has_more || typeof next !== "number") break;
    offset = next;
  }
  return rows;
}

export async function getSite(siteId: number, f: Fetch = fetch): Promise<SatelliteSite | null> {
  const body = await getPage("/sites", { site_id: siteId, limit: 1 }, f);
  const row = (body.data ?? [])[0] as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    site_id: row.site_id as number,
    domain: row.domain as string,
    site_name: row.site_name as string,
    niche: (row.niche as string | null | undefined) ?? null,
    language: (row.language as string | null | undefined) ?? null,
    status: row.status as string,
  };
}

export async function recentArticles(domain: string, sinceDay: string, f: Fetch = fetch): Promise<SatelliteArticle[]> {
  const rows = await getAll("/articles", { domain, date_field: "created_at", date_from: sinceDay, status: "published", limit: 500 }, f);
  return rows.map((r) => ({
    article_id: r.article_id as number,
    title: r.title as string,
    slug: r.slug as string,
    canonical_url: r.canonical_url as string,
    category: (r.category as string | null | undefined) ?? null,
    created_at: r.created_at as string,
    published_at: (r.published_at as string | null | undefined) ?? null,
    wp_post_id: (r.wp_post_id as number | null | undefined) ?? null,
  }));
}

/** Sessions per page path over the days given, summed across days. The home page is left out. */
export async function sessionsByPath(domain: string, fromDay: string, toDay: string, f: Fetch = fetch): Promise<Map<string, number>> {
  const rows = await getAll("/pages/daily", { domain, date_from: fromDay, date_to: toDay, limit: 5000 }, f);
  const sessions = new Map<string, number>();
  for (const r of rows) {
    const path = r.path as string | undefined;
    if (!path || path === "/") continue;
    const n = ((r.traffic as { total?: { sessions?: number } } | undefined)?.total?.sessions) ?? 0;
    sessions.set(path, (sessions.get(path) ?? 0) + (Number.isFinite(n) ? n : 0));
  }
  return sessions;
}
