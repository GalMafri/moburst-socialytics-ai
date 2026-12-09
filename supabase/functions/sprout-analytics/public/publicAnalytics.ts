// Analytics for a client that is not on Sprout (Lital, 9 Dec 2026: "socialytics should auto use sprout when it's
// connected to that client in the main dashboard, but if it's not, it should auto-scrape the linkedin"; Analytics only).
//
// The figures come from Socialytics' own reads of the client's public pages, which run for every client whether it is on
// Sprout or not (social-read): the client's own confirmed, active profiles (social_profiles with no competitor), the
// posts published in the window (social_posts) and each post's newest counts (social_post_metrics, storedPosts). The
// answer has the shape of Sprout's (sprout-analytics/index.ts), so the page, the API and the connector read it unchanged:
//   reactions    likes (LinkedIn's reaction total)
//   comments, shares (reposts)
//   video_views  views, where the network shows them (TikTok plays, Instagram and Facebook videos)
// A post's counts belong to the day it was published, as the newest read saw them. A public page shows no impressions
// and no link clicks: they are named in missing_measures (with video_views when no page is on a network that shows views)
// and are 0 in every total, so a screen says "No data" for them. Top posts are ranked by engagement (reactions,
// comments and shares). A client none of whose own pages has been read has no figures (null).

import { storedPosts } from "../../_shared/competitive/publicFeed.ts";

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the Supabase client, as the other functions take it.
type Db = any;

export const PUBLIC_METRICS = ["impressions", "reactions", "post_link_clicks", "video_views", "comments", "shares"] as const;
type Metric = (typeof PUBLIC_METRICS)[number];
export type Totals = Record<Metric, number>;
export interface Window { start: string; end: string }

/** The network names Sprout's answer uses, so badges and per-network rules read a public page the same way. */
const NETWORK: Record<string, string> = { linkedin: "linkedin_company", instagram: "instagram", facebook: "facebook", tiktok: "tiktok" };
/** The networks whose public pages show views. */
const SHOWS_VIEWS = new Set(["instagram", "facebook", "tiktok"]);
const TOP_POSTS = 10;

const empty = (): Totals => ({ impressions: 0, reactions: 0, post_link_clicks: 0, video_views: 0, comments: 0, shares: 0 });
const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : 0);

interface Profile { id: string; platform: string; handle: string; display_name: string | null }
interface Counts { likes?: unknown; comments?: unknown; shares?: unknown; views?: unknown }

function add(t: Totals, c: Counts | undefined) {
  t.reactions += n(c?.likes);
  t.comments += n(c?.comments);
  t.shares += n(c?.shares);
  t.video_views += n(c?.views);
}

async function windowFigures(db: Db, profiles: Profile[], w: Window) {
  const { stored, counts } = await storedPosts(db, profiles.map((p) => p.id), w);
  const totals = empty();
  const daily = new Map<string, Totals>();
  const byProfile = new Map<string, Totals>(profiles.map((p) => [p.id, empty()]));
  for (const s of stored) {
    const c = counts.get(s.id);
    const day = String(s.published_at).slice(0, 10);
    add(totals, c);
    const d = daily.get(day) ?? empty();
    add(d, c);
    daily.set(day, d);
    const p = byProfile.get(s.profile_id);
    if (p) add(p, c);
  }
  return { stored, counts, totals, byProfile, daily: [...daily.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, m]) => ({ date, ...m })) };
}

/** The window's figures from the client's own public reads, compared with `previous` when given; null when none of its own pages has been read. */
export async function publicAnalytics(db: Db, clientId: string, window: Window, previous: Window | null) {
  const { data, error } = await db.from("social_profiles").select("id, platform, handle, display_name")
    .eq("client_id", clientId).is("competitor_id", null).eq("active", true).eq("confirmed", true);
  if (error) throw new Error(`The client's read profiles could not be read: ${error.message}`);
  const profiles = ((data ?? []) as Profile[]).filter((p) => NETWORK[p.platform]);
  if (!profiles.length) return null;

  const current = await windowFigures(db, profiles, window);
  const before = previous ? await windowFigures(db, profiles, previous) : null;

  const changes: Record<string, { current: number; previous: number; absolute: number; percent: number | null }> = {};
  if (before) {
    for (const m of PUBLIC_METRICS) {
      const c = current.totals[m], p = before.totals[m];
      changes[m] = { current: c, previous: p, absolute: c - p, percent: p > 0 ? Math.round(((c - p) / p) * 1000) / 10 : null };
    }
  }
  const name = (p: Profile) => p.display_name || p.handle;
  const byId = new Map(profiles.map((p) => [p.id, p]));
  const engagement = (c: Counts | undefined) => n(c?.likes) + n(c?.comments) + n(c?.shares);
  const top = [...current.stored]
    .sort((a, b) => engagement(current.counts.get(b.id)) - engagement(current.counts.get(a.id)) || String(b.published_at).localeCompare(String(a.published_at)))
    .slice(0, TOP_POSTS)
    .map((s) => {
      const c = current.counts.get(s.id);
      const p = byId.get(s.profile_id)!;
      return {
        permalink: s.url ?? null, text: s.text ?? "", posted_at: s.published_at ?? null, post_type: s.format ?? null, profile_id: s.profile_id,
        impressions: 0, reactions: n(c?.likes), comments: n(c?.comments), shares: n(c?.shares), link_clicks: 0, video_views: n(c?.views),
        reach: n(c?.views), thumbnail_url: s.media_url ?? null, media_type: s.format ?? null,
        network_type: NETWORK[p.platform], profile_name: name(p),
      };
    });

  return {
    source: "public" as const,
    missing_measures: ["impressions", "post_link_clicks", ...(profiles.some((p) => SHOWS_VIEWS.has(p.platform)) ? [] : ["video_views"])],
    profiles: profiles.map((p) => ({ id: p.id, name: name(p), network: NETWORK[p.platform] })),
    totals: current.totals,
    previous_totals: before ? before.totals : null,
    changes,
    daily: current.daily,
    by_profile: profiles.map((p) => ({
      profile_id: p.id, name: name(p), network: NETWORK[p.platform], ...current.byProfile.get(p.id)!,
      previous: before ? before.byProfile.get(p.id) ?? empty() : null,
    })),
    top_posts: top,
    top_posts_failed_networks: [] as string[],
  };
}
