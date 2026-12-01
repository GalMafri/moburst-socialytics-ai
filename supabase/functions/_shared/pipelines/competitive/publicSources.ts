// The competitive report's inputs from Socialytics' own public profile reads
// (plan of 25 Nov 2026, step 4; design 2026-11-29-own-competitive-step4-
// design.md). For a confirmed set with no RivalIQ landscape, the pipeline's
// public_sources step builds here, in the shapes the RivalIQ steps put, every
// input `aggregate` reads; aggregate onward runs unchanged.
//
//   * Every company, the client included, is measured from its public reads
//     (Lital, 29 Nov 2026). A network counts for a period only when the
//     profile's done reads cover it (readCover): otherwise it is not
//     compared, never 0.
//   * Per network: posts, engagements (likes, comments, shares) of the posts
//     that show their likes, the count of those posts, TikTok views.
//     Cross-network posts and engagements leave LinkedIn out: LinkedIn is
//     added from additional_metrics, in the LinkedIn source's own shape.
//   * Followers go only in the audience rows, dated by the reading used (the
//     newest on or before the period's end, else the oldest after it), so the
//     report says "as of".
//   * No paid call is made.

import { clientCompanyKey, feedPostOf, type FeedProfile, type PostCounts, type StoredPost } from "../../competitive/publicFeed.ts";
import { previousPeriodOf, type RunConfig } from "./nodes.ts";

// deno-lint-ignore no-explicit-any
type Any = any;
// deno-lint-ignore no-explicit-any
type Db = any;

const DAY = 86_400_000;
const CHUNK = 200;
/** The most posts one read asks for (social-read/readJob.ts): a read that brought back this many covers only back to its oldest post. */
export const READ_CAPS = [150, 60];
/** RivalIQ's per-network keys (aggregate.ts NETS), for the networks the reads cover. */
const KEYS: Record<string, { followers: string; posts: string; engagement: string; rated: string; views?: string }> = {
  instagram: { followers: "instagramFollowedBy", posts: "instagramPosts", engagement: "instagramPostsEngagementTotal", rated: "instagramRatedPosts" },
  facebook: { followers: "facebookPageLikes", posts: "facebookPosts", engagement: "facebookPostEngagementTotal", rated: "facebookRatedPosts" },
  tiktok: { followers: "tikTokFollowers", posts: "tikTokPosts", engagement: "tikTokPostsEngagementTotal", rated: "tikTokRatedPosts", views: "tikTokViews" },
};

export interface Period { start: string; end: string }
export interface ReadWindow { profile_id: string; start: string; end: string }
export interface SourceProfile extends FeedProfile { url: string }
export interface Snapshot { profile_id: string; day: string; followers: number }
export interface Company { id: string; name: string; url: string | null; profiles: SourceProfile[] }

export interface SourcesInput {
  cfg: RunConfig;
  client: { id: string; name: string; website_url: string | null };
  companies: Company[];
  /** The days each profile's done reads cover (readCover). */
  cover: ReadWindow[];
  posts: StoredPost[];
  counts: Map<string, PostCounts>;
  snapshots: Snapshot[];
  /** The set's active profiles that are not read (not confirmed, with the check's reason): named in the report as not compared. */
  unconfirmed?: Array<{ company: string; platform: string; reason: string | null }>;
}

/** A company's profile the report does not compare, and why: the check's reason, or reads_incomplete when its reads do not cover the period. */
export interface NotCompared { company: string; platform: string; reason: string }

/** Whether the windows cover every day of the period. */
export function covers(windows: Array<{ start: string; end: string }>, p: Period): boolean {
  let reach = p.start;
  for (const w of [...windows].sort((a, b) => a.start.localeCompare(b.start))) {
    if (w.start > reach) break;
    if (w.end >= reach) reach = new Date(Date.parse(`${w.end}T00:00:00Z`) + DAY).toISOString().slice(0, 10);
    if (reach > p.end) return true;
  }
  return reach > p.end;
}

/** The newest reading on or before the day, else the oldest after it. */
export function followersNear(snaps: Snapshot[], day: string): Snapshot | null {
  const before = snaps.filter((s) => s.day <= day).sort((a, b) => b.day.localeCompare(a.day))[0];
  return before ?? snaps.filter((s) => s.day > day).sort((a, b) => a.day.localeCompare(b.day))[0] ?? null;
}

type Tally = { posts: number; rated: number; engagement: number; views: number; viewsSeen: boolean };
const tally = (): Tally => ({ posts: 0, rated: 0, engagement: 0, views: 0, viewsSeen: false });
const inPeriod = (iso: string, p: Period) => iso.slice(0, 10) >= p.start && iso.slice(0, 10) <= p.end;

/** Every input aggregate reads, built from the reads. Throws when the client has no profile read for the period. */
export function buildPublicSources(i: SourcesInput) {
  const period: Period = { start: i.cfg.range_start, end: i.cfg.range_end };
  const previous = previousPeriodOf(i.cfg);
  const coverOf = (profileId: string) => i.cover.filter((w) => w.profile_id === profileId);
  const postsOf = (profileId: string) => i.posts.filter((p) => p.profile_id === profileId);
  const clientKey = clientCompanyKey(i.client.id);

  const summary: Any[] = [], prev: Any[] = [], series: Any[] = [], audience: Any[] = [], posts: Any[] = [];
  const additional: Record<string, Any> = {};
  const kept: Company[] = [];
  let profilesRead = 0;
  // Every profile left out is named, never dropped in silence (1 Dec 2026: European Wax Center's Facebook).
  const notCompared: NotCompared[] = (i.unconfirmed ?? []).map((u) => ({ company: u.company, platform: u.platform, reason: u.reason || "not_confirmed" }));

  for (const c of i.companies) {
    const compared = c.profiles.filter((p) => covers(coverOf(p.id), period));
    for (const p of c.profiles) if (!compared.includes(p)) notCompared.push({ company: c.name, platform: p.platform, reason: "reads_incomplete" });
    if (!compared.length) continue;
    kept.push(c);
    profilesRead += compared.length;
    const row: Any = { companyId: c.id, mainPeriodStart: period.start, mainPeriodEnd: period.end, crossChannelSocialAudience: null, crossChannelEstimatedImpressions: null, facebookLikelyBoostedPosts: null };
    const previousNetworks = compared.filter((p) => covers(coverOf(p.id), previous));
    const prevRow: Any | null = previousNetworks.length === compared.length ? { companyId: c.id, mainPeriodStart: previous.start, mainPeriodEnd: previous.end, crossChannelSocialAudience: null, crossChannelEstimatedImpressions: null, facebookLikelyBoostedPosts: null } : null;
    const aud: Any = { companyId: c.id, mainPeriodStart: null, mainPeriodEnd: null, crossChannelSocialAudience: null };
    const daily = new Map<string, { posts: number; engagement: number }>();
    let crossPosts = 0, crossEngagement = 0, prevPosts = 0, prevEngagement = 0, audienceSum: number | null = null;
    const audienceDays: string[] = [];

    for (const p of compared) {
      const cur = tally(), old = tally();
      for (const post of postsOf(p.id)) {
        const n = i.counts.get(post.id);
        const which = inPeriod(post.published_at, period) ? cur : inPeriod(post.published_at, previous) ? old : null;
        if (!which) continue;
        which.posts++;
        if (n?.engagement != null) { which.rated++; which.engagement += n.engagement; }
        if (n?.views != null) { which.views += n.views; which.viewsSeen = true; }
        if (which === cur) {
          posts.push(feedPostOf(post, p, { id: c.id, name: c.name }, n ?? null));
          if (p.platform !== "linkedin") {
            const d = post.published_at.slice(0, 10);
            const e = daily.get(d) ?? { posts: 0, engagement: 0 };
            daily.set(d, { posts: e.posts + 1, engagement: e.engagement + (n?.engagement ?? 0) });
          }
        }
      }
      const snap = followersNear(i.snapshots.filter((s) => s.profile_id === p.id), period.end);
      const hasPrev = previousNetworks.includes(p);
      if (p.platform === "linkedin") {
        additional[c.id] = {
          provider: "public", profile_url: p.url, period, posts: cur.posts, engagement: cur.engagement, rated_posts: cur.rated, coverage: "complete", reposts_included: false,
          ...(hasPrev ? { previous: { period: previous, posts: old.posts, engagement: old.engagement, coverage: "complete" } } : {}),
          ...(snap ? { audience_snapshot: { followers: snap.followers, as_of: snap.day, source: "public" } } : {}),
        };
        continue;
      }
      const k = KEYS[p.platform];
      if (!k) continue;
      row[k.posts] = cur.posts;
      row[k.engagement] = cur.engagement;
      row[k.rated] = cur.rated;
      if (k.views && cur.viewsSeen) row[k.views] = cur.views;
      crossPosts += cur.posts;
      crossEngagement += cur.engagement;
      if (prevRow && hasPrev) {
        prevRow[k.posts] = old.posts;
        prevRow[k.engagement] = old.engagement;
        prevRow[k.rated] = old.rated;
        if (k.views && old.viewsSeen) prevRow[k.views] = old.views;
        prevPosts += old.posts;
        prevEngagement += old.engagement;
      }
      if (snap) {
        aud[k.followers] = snap.followers;
        audienceSum = (audienceSum ?? 0) + snap.followers;
        audienceDays.push(snap.day);
      }
    }
    // LinkedIn is added on top of the cross-network totals (reportMetrics.ts), so they leave it out; a company read
    // on LinkedIn only has 0 posts elsewhere, never an unknown total.
    row.crossChannelSocialActivity = crossPosts;
    row.crossChannelSocialEngagement = crossEngagement;
    summary.push(row);
    if (prevRow) {
      prevRow.crossChannelSocialActivity = prevPosts;
      prevRow.crossChannelSocialEngagement = prevEngagement;
      prev.push(prevRow);
    }
    if (audienceSum !== null) {
      const day = audienceDays.sort().pop()!;
      Object.assign(aud, { mainPeriodStart: day, mainPeriodEnd: day, crossChannelSocialAudience: audienceSum });
      audience.push(aud);
    }
    for (const [date, d] of daily) series.push({ companyId: c.id, date, crossChannelSocialActivity: d.posts, crossChannelSocialEngagement: d.engagement, crossChannelSocialAudience: null });
  }

  if (!kept.some((c) => c.id === clientKey)) throw new Error(`No public profile of ${i.client.name} was read for ${period.start} to ${period.end}, so the report cannot compare it.`);
  const companies = kept.map((c) => ({ id: c.id, name: c.name, url: c.url, is_focus: false, handles: c.profiles.map((p) => ({ platform: p.platform, handle: p.handle })) }));
  const landscape = {
    landscape_id: "public", landscape_name: "Public profiles", matched_by: "public_profiles", source: "public", focus_company_id: null,
    client_company_id: clientKey, selected_company_ids: kept.filter((c) => c.id !== clientKey).map((c) => c.id), companies, profiles_read: profilesRead,
    not_compared: notCompared,
  };
  const rival = { socialPosts: posts, pages: 0, expected_windows: 1, failed_windows: 0, truncated_pages: 0, page_limit: null, source: "public" };
  const linkedinPosts = posts.filter((p) => p.channel === "linkedin").length;
  return {
    landscape,
    companies: { companies },
    metrics: { summary: { metrics: summary }, previous: { metrics: prev }, timeseries: { metrics: series }, audience: { metrics: audience } },
    rival,
    linkedin: { ...rival, additional_metrics: additional, linkedin_sources: [], linkedin_posts: linkedinPosts },
    // The client is measured from its public reads too (Lital, 29 Nov 2026): Sprout's figures stay in the monthly social report.
    collected: { client_id: i.cfg.client_id, provider: "public", coverage: "not_connected", profiles: [], posts: [], metrics: null, period },
  };
}

/** The days a profile's done reads cover: each read's window, or from its oldest post when it reached its post cap (reason post_cap; before 1 Dec 2026, a count equal to a cap). */
export function readCover(reads: Array<{ id: string; profile_id: string; window_start: string | null; window_end: string | null; posts: number | null; reason?: string | null }>, oldestOfRead: Map<string, string>): ReadWindow[] {
  return reads.flatMap((r) => {
    if (!r.window_start || !r.window_end) return [];
    const capped = r.reason === "post_cap" || (r.posts != null && READ_CAPS.includes(r.posts));
    const start = capped ? (oldestOfRead.get(r.id) ?? r.window_end) : r.window_start;
    return [{ profile_id: r.profile_id, start: start > r.window_start ? start : r.window_start, end: r.window_end }];
  });
}

/** What buildPublicSources needs, read from the database for the run's client and confirmed set. */
export async function loadPublicSources(db: Db, cfg: RunConfig): Promise<SourcesInput> {
  const must = <T>(r: { data: T; error: { message: string } | null }, what: string): T => {
    if (r.error) throw new Error(`Could not read ${what}: ${r.error.message}`);
    return r.data;
  };
  const client = must(await db.from("clients").select("id, name, website_url").eq("id", cfg.client_id).maybeSingle(), "the client") as Any;
  if (!client) throw new Error("Client not found");
  const competitors = (must(await db.from("competitors").select("id, name, website_url, selected_rank").eq("set_id", cfg.set_id).eq("is_selected", true), "the confirmed competitors") ?? []) as Any[];
  const active = (must(await db.from("social_profiles").select("id, competitor_id, platform, handle, url, followers, confirmed, confirmed_reason").eq("client_id", cfg.client_id).eq("active", true), "the read profiles") ?? []) as Array<SourceProfile & { confirmed: boolean | null; confirmed_reason: string | null }>;
  const inSet = new Set([null, ...competitors.map((c) => c.id)]);
  const profiles = active.filter((p) => p.confirmed === true);
  const nameOf = (competitorId: string | null) => (competitorId ? String(competitors.find((c) => c.id === competitorId)?.name ?? "") : String(client.name ?? ""));
  // Not confirmed yet (null) is a profile still waiting for its first check: not named. Confirmed false is named with its reason.
  const unconfirmed = active.filter((p) => p.confirmed === false && inSet.has(p.competitor_id ?? null)).map((p) => ({ company: nameOf(p.competitor_id ?? null), platform: p.platform, reason: p.confirmed_reason }));
  const ids = profiles.map((p) => p.id);
  const companies: Company[] = [
    { id: clientCompanyKey(client.id), name: String(client.name ?? ""), url: client.website_url ?? null, profiles: profiles.filter((p) => !p.competitor_id) },
    ...competitors.sort((a, b) => (a.selected_rank ?? 9) - (b.selected_rank ?? 9)).map((c) => ({ id: String(c.id), name: String(c.name ?? ""), url: c.website_url ?? null, profiles: profiles.filter((p) => p.competitor_id === c.id) })),
  ];
  if (!ids.length) return { cfg, client, companies, cover: [], posts: [], counts: new Map(), snapshots: [], unconfirmed };
  const previous = previousPeriodOf(cfg);
  const until = new Date(Date.parse(`${cfg.range_end}T00:00:00Z`) + DAY).toISOString();
  const reads = (must(await db.from("social_reads").select("id, profile_id, window_start, window_end, posts, reason").in("profile_id", ids).eq("status", "done"), "the profile reads") ?? []) as Any[];
  const posts = (must(await db.from("social_posts").select("id, profile_id, platform, post_key, published_at, url, text, format, paid, media_url")
    .in("profile_id", ids).gte("published_at", `${previous.start}T00:00:00Z`).lt("published_at", until), "the read posts") ?? []) as StoredPost[];
  const counts = new Map<string, PostCounts & { read_at: string }>();
  const oldestOfRead = new Map<string, string>();
  const allPostsDate = new Map((posts).map((p) => [p.id, p.published_at.slice(0, 10)]));
  for (let k = 0; k < posts.length; k += CHUNK) {
    const rows = (must(await db.from("social_post_metrics").select("post_id, read_id, read_at, likes, comments, shares, views, engagement").in("post_id", posts.slice(k, k + CHUNK).map((p) => p.id)), "the posts' counts") ?? []) as Array<PostCounts & { post_id: string; read_id: string; read_at: string }>;
    for (const r of rows) {
      const had = counts.get(r.post_id);
      if (!had || r.read_at > had.read_at) counts.set(r.post_id, r);
      const d = allPostsDate.get(r.post_id);
      if (d && (!oldestOfRead.has(r.read_id) || d < oldestOfRead.get(r.read_id)!)) oldestOfRead.set(r.read_id, d);
    }
  }
  const snapshots = (must(await db.from("social_profile_snapshots").select("profile_id, day, followers").in("profile_id", ids), "the follower readings") ?? []) as Snapshot[];
  return { cfg, client, companies, cover: readCover(reads, oldestOfRead), posts, counts, snapshots, unconfirmed };
}
