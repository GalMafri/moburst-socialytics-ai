// The window's organic figures, counted as the monthly report counts them (pipelines/social/nodes.ts, QA 10 Dec
// 2026, BetterBee): every post published in the window, at its lifetime figures, impressions at Sprout's organic
// share where Sprout gives one. Sprout's page totals (the profiles endpoint) carry ad activity, so they are not the
// organic figures: November's Facebook page had 195,094 impressions where its posts had 306.

import { publishedPosts } from "../../_shared/sprout/postTypes.ts";

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Sprout answers untyped JSON.
type Any = any;

export const ORGANIC_METRICS = ["impressions", "reactions", "post_link_clicks", "video_views", "comments", "shares"] as const;
export type OrganicTotals = Record<(typeof ORGANIC_METRICS)[number], number>;
export type SproutPostCall = (path: string, body: unknown) => Promise<Any>;

const PAGE_SIZE = 100;
const MAX_PAGES = 100;
const zero = (): OrganicTotals => ({ impressions: 0, reactions: 0, post_link_clicks: 0, video_views: 0, comments: 0, shares: 0 });
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : 0);

/** One page of the posts published in the window, with the figures the organic totals add up. */
export function windowPostsRequest(profileIds: Array<number | string>, start: string, end: string, page: number) {
  return {
    timezone: "UTC",
    filters: [`customer_profile_id.eq(${profileIds.join(", ")})`, `created_time.in(${start}T00:00:00...${end}T23:59:59)`],
    metrics: ["lifetime.impressions", "lifetime.impressions_organic", "lifetime.reactions", "lifetime.comments_count", "lifetime.shares_count", "lifetime.post_link_clicks", "lifetime.video_views"],
    fields: ["created_time", "perma_link", "customer_profile_id", "post_type"],
    page,
    limit: PAGE_SIZE,
  };
}

/** A post's organic figures: impressions at the organic share when Sprout gives one, the rest as Sprout counts them. */
export function postOrganicFigures(row: Any): OrganicTotals {
  const m = row?.metrics || {};
  const organic = m["lifetime.impressions_organic"];
  return {
    impressions: Math.max(0, num(organic === undefined || organic === null ? m["lifetime.impressions"] : organic)),
    reactions: Math.max(0, num(m["lifetime.reactions"])),
    post_link_clicks: Math.max(0, num(m["lifetime.post_link_clicks"])),
    video_views: Math.max(0, num(m["lifetime.video_views"])),
    comments: Math.max(0, num(m["lifetime.comments_count"])),
    shares: Math.max(0, num(m["lifetime.shares_count"])),
  };
}

/** Every post published in the window (each page until Sprout says it was the last), added up. */
export async function organicWindow(call: SproutPostCall, profileIds: Array<number | string>, start: string, end: string) {
  const rows: Any[] = [];
  for (let page = 1; ; page++) {
    const resp = await call("analytics/posts", windowPostsRequest(profileIds, start, end, page));
    if (!Array.isArray(resp?.data)) throw new Error("Sprout returned no valid post data.");
    rows.push(...resp.data);
    const totalPages = Number(resp.paging?.total_pages || 1);
    if (page >= totalPages || resp.data.length === 0) break;
    if (page >= MAX_PAGES) throw new Error("Sprout post data is incomplete; pagination limit reached.");
  }
  const totals = zero();
  const daily = new Map<string, OrganicTotals>();
  const byProfile = new Map<string, OrganicTotals>();
  const seen = new Set<string>();
  for (const row of publishedPosts(rows)) {
    const key = String(row.perma_link || row.guid || "");
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    const date = String(row.created_time || "").slice(0, 10);
    const profile = String(row.customer_profile_id ?? row.dimensions?.customer_profile_id ?? "");
    const f = postOrganicFigures(row);
    const d = daily.get(date) || zero();
    const p = byProfile.get(profile) || zero();
    for (const k of ORGANIC_METRICS) { totals[k] += f[k]; d[k] += f[k]; p[k] += f[k]; }
    if (date) daily.set(date, d);
    if (profile) byProfile.set(profile, p);
  }
  return {
    totals,
    daily: [...daily.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, m]) => ({ date, ...m })),
    byProfile,
  };
}
