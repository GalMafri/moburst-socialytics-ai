// The competitor feed from Socialytics' own public profile reads (plan of 25
// Nov 2026, step 3): for a competitor set no RivalIQ landscape is linked to,
// the week's posts come from social_posts (filled by the social-read
// function) instead of RivalIQ. They are written in the shape the RivalIQ
// feed has always had (rivaliq_snapshots, endpoint feed), so the feed page,
// the calendar and the design references read them unchanged.
//
//   * Only confirmed, active profiles are read; a post's counts are the
//     newest read of it.
//   * The client's own posts keep the RivalIQ feed's rule: on a platform its
//     Sprout profile covers, Sprout's posts replace the public ones
//     (ownedMerge.ts).
//   * A feed is built only once the client's reads of the week are done: a
//     read still queued or running answers readsPending, and the feed job
//     asks again later.

// deno-lint-ignore-file no-explicit-any
type Db = any;

/** The landscape id a feed built from the reads is stored with (the column is required). */
export const PUBLIC_LANDSCAPE = "public";
/** payload.source of a feed built from the reads. */
export const PUBLIC_FEED_SOURCE = "public";
/** The client's company id in a feed built from the reads. */
export const clientCompanyKey = (clientId: string) => `client:${clientId}`;

/** RivalIQ's channel names, which every feed reader knows. */
const CHANNEL: Record<string, string> = { instagram: "instagram", facebook: "facebook", tiktok: "tiktok", linkedin: "linkedin" };
/**
 * Posts whose counts one read asks for. Each post has a counts row per read, and
 * a read answers at most 1,000 rows: 50 posts keep a 90-day window of reads
 * (the client's own posts, ownStoredPosts) under it, newest reads first.
 */
const CHUNK = 50;

const must = <T>(r: { data: T; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`Could not read ${what}: ${r.error.message}`);
  return r.data;
};

/**
 * Whether the client's competitor set is read by Socialytics itself: every
 * set is, since 1 Dec 2026. Bader Law and Pay The Pyper, the two sets linked
 * to a RivalIQ landscape, moved to the public reads that day (Lital: "the goal
 * was to not need it in the tool at all"); a linked landscape no longer
 * decides anything.
 */
export const readsPublicly = (set: { rivaliq_landscape_id?: string | null; tracking_check?: unknown } | null | undefined) => !!set;

/**
 * Whether a report can be made from the client's public reads: at least one of
 * the client's own profiles has been read (the client is measured from its
 * reads, like its competitors), and every active profile has had its first
 * read, so no company is compared on fewer networks than it has only because a
 * read has not come yet. Until then the report waits.
 */
export async function publicReadsReady(db: Db, clientId: string): Promise<boolean> {
  const { data, error } = await db.from("social_profiles").select("competitor_id, confirmed, last_read_status").eq("client_id", clientId).eq("active", true);
  if (error) throw new Error(`Could not read the client's profiles: ${error.message}`);
  const rows = (data ?? []) as Array<{ competitor_id: string | null; confirmed: boolean | null; last_read_status: string | null }>;
  const ownRead = rows.some((r) => !r.competitor_id && r.confirmed === true && r.last_read_status === "done");
  return ownRead && rows.every((r) => r.last_read_status !== null);
}

/** Whether any of the client's profile reads is still queued or running. */
export async function readsPending(db: Db, clientId: string): Promise<boolean> {
  const { data, error } = await db.from("scheduled_jobs").select("id").eq("client_id", clientId).eq("kind", "social_read").in("status", ["queued", "running"]).limit(1);
  if (error) throw new Error(`Could not read the client's profile reads: ${error.message}`);
  return (data ?? []).length > 0;
}

export interface StoredPost {
  id: string;
  profile_id: string;
  platform: string;
  post_key: string;
  published_at: string;
  url: string | null;
  text: string;
  format: string;
  paid: boolean | null;
  media_url: string | null;
}
export interface PostCounts { likes: number | null; comments: number | null; shares: number | null; views: number | null; engagement: number | null }
export interface FeedProfile { id: string; competitor_id: string | null; platform: string; handle: string; followers: number | null }

/** One stored post as a RivalIQ feed post. */
export function feedPostOf(p: StoredPost, profile: FeedProfile, company: { id: string; name: string }, counts: PostCounts | null): Record<string, unknown> {
  const views = counts?.views ?? null;
  return {
    postId: `${p.platform}:${p.post_key}`, nativeId: p.post_key, companyId: company.id, companyName: company.name, channel: CHANNEL[p.platform] ?? p.platform,
    publishedAt: p.published_at, message: p.text, postLink: p.url, type: p.format,
    // Unknown (Instagram's hidden likes) stays unknown; readers treat a missing total as no figure.
    engagementTotal: counts?.engagement ?? null, likes: counts?.likes ?? null, comments: counts?.comments ?? null, shares: counts?.shares ?? null,
    ...(views !== null ? (p.platform === "tiktok" ? { tiktokViews: views } : { views }) : {}),
    presenceReach: profile.followers, image: p.media_url, imageLarge: p.media_url, paid: p.paid, profileHandle: profile.handle, source: PUBLIC_FEED_SOURCE,
  };
}

/** The week's posts of the client's confirmed profiles, as feed posts, with the profiles they came from. */
export async function publicFeedPosts(db: Db, client: { id: string; name: string }, window: { start: string; end: string }): Promise<{ posts: Record<string, unknown>[]; profiles: Array<{ company: string; platform: string; handle: string }> }> {
  const profiles = (must(await db.from("social_profiles").select("id, competitor_id, platform, handle, followers").eq("client_id", client.id).eq("active", true).eq("confirmed", true), "the read profiles") ?? []) as FeedProfile[];
  if (!profiles.length) return { posts: [], profiles: [] };
  const competitorIds = [...new Set(profiles.map((p) => p.competitor_id).filter((x): x is string => !!x))];
  const competitors = competitorIds.length ? (must(await db.from("competitors").select("id, name").in("id", competitorIds), "the competitors") ?? []) as Array<{ id: string; name: string }> : [];
  const companyOf = (p: FeedProfile) => p.competitor_id
    ? { id: p.competitor_id, name: competitors.find((c) => c.id === p.competitor_id)?.name ?? "" }
    : { id: clientCompanyKey(client.id), name: client.name };
  const byId = new Map(profiles.map((p) => [p.id, p]));
  const { stored, counts } = await storedPosts(db, [...byId.keys()], window);
  const posts = stored.flatMap((s) => {
    const profile = byId.get(s.profile_id);
    const company = profile ? companyOf(profile) : null;
    return profile && company?.name ? [feedPostOf(s, profile, company, counts.get(s.id) ?? null)] : [];
  });
  return { posts, profiles: profiles.map((p) => ({ company: companyOf(p).name, platform: p.platform, handle: p.handle })) };
}

/** The posts of these profiles published in the window's days (YYYY-MM-DD, both whole), each with its newest read's counts. */
export async function storedPosts(db: Db, profileIds: string[], window: { start: string; end: string }): Promise<{ stored: StoredPost[]; counts: Map<string, PostCounts & { read_at: string }> }> {
  const counts = new Map<string, PostCounts & { read_at: string }>();
  if (!profileIds.length) return { stored: [], counts };
  // The window's days in full: published from the first day's start to the last day's end.
  const until = new Date(Date.parse(`${window.end}T00:00:00Z`) + 86_400_000).toISOString();
  const stored = (must(await db.from("social_posts").select("id, profile_id, platform, post_key, published_at, url, text, format, paid, media_url")
    .in("profile_id", profileIds).gte("published_at", `${window.start}T00:00:00Z`).lt("published_at", until), "the read posts") ?? []) as StoredPost[];
  for (let i = 0; i < stored.length; i += CHUNK) {
    const rows = (must(await db.from("social_post_metrics").select("post_id, read_at, likes, comments, shares, views, engagement")
      .in("post_id", stored.slice(i, i + CHUNK).map((s) => s.id)).order("read_at", { ascending: false }), "the posts' counts") ?? []) as Array<PostCounts & { post_id: string; read_at: string }>;
    for (const r of rows) {
      const had = counts.get(r.post_id);
      if (!had || r.read_at > had.read_at) counts.set(r.post_id, r);
    }
  }
  return { stored, counts };
}

/**
 * The client's own posts from its public profile reads (plans follow every
 * client's real posting, Lital 1 Dec 2026): the posts of its confirmed, active
 * profiles (competitor_id null) published in the window, each as a feed post
 * with its newest read's counts, as publicFeedPosts writes them. The weekly
 * feed keeps only a week's sample of them; the calendar and the strategy read
 * the whole window here.
 */
export async function ownStoredPosts(db: Db, client: { id: string; name: string }, window: { start: string; end: string }): Promise<Record<string, unknown>[]> {
  const profiles = (must(await db.from("social_profiles").select("id, competitor_id, platform, handle, followers")
    .eq("client_id", client.id).is("competitor_id", null).eq("active", true).eq("confirmed", true), "the client's read profiles") ?? []) as FeedProfile[];
  const own = profiles.filter((p) => !p.competitor_id);
  if (!own.length) return [];
  const byId = new Map(own.map((p) => [p.id, p]));
  const { stored, counts } = await storedPosts(db, [...byId.keys()], window);
  const company = { id: clientCompanyKey(client.id), name: client.name };
  return stored.flatMap((s) => {
    const profile = byId.get(s.profile_id);
    return profile ? [feedPostOf(s, profile, company, counts.get(s.id) ?? null)] : [];
  });
}
