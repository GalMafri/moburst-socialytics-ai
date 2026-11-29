// supabase/functions/_shared/brand-references/accounts.ts
//
// Whose posts a client's design references are read from. A client with
// Sprout accounts is read through Sprout, as before. A client without them is
// read from its own public profiles, the posts the social read scraped into
// social_posts (social-read/readJob.ts), so the weekly refresh works for every
// client (29 Nov 2026: EPIC Studios and Parure never had a library refresh).
// The public posts are given the shape of Sprout's analytics/posts rows, so
// the same candidate rules, reviews and library rules apply to both.

import { referenceFingerprint } from "./candidates.ts";
import { defaultSproutCustomerId } from "../sprout/customer.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export interface ReferenceAccounts {
  /** Where the posts come from. */
  kind: "sprout" | "public";
  /** Sprout profile ids, or the client's own social_profiles ids. */
  ids: string[];
  /** The Sprout customer; "public" for public profiles. */
  customer: string;
  /** Changes when the accounts change: part of the design_refs step's key. */
  fingerprint: string;
  /** Each account and its network, named as Sprout names networks. */
  profiles: Array<{ id: string; network: string }>;
}

/** The social read's platform names, as Sprout names the network (the names candidates and reviews read). */
export const PUBLIC_NETWORK: Record<string, string> = {
  instagram: "INSTAGRAM", facebook: "FACEBOOK", linkedin: "LINKEDIN_COMPANY", tiktok: "TIKTOK", x: "TWITTER", twitter: "TWITTER", youtube: "YOUTUBE",
};

/** The public fingerprint: never equal to a Sprout one. */
export function publicFingerprint(ids: string[]): string {
  return `public:${[...ids].sort().join(",")}`;
}

/** The accounts a client's references are read from, or null when it has none. Sprout comes first. */
export async function referenceAccounts(db: Db, clientId: string, sproutCustomerId?: unknown): Promise<ReferenceAccounts | null> {
  const { data: sprout, error } = await db.from("sprout_profiles").select("sprout_profile_id, network_type").eq("client_id", clientId).eq("is_active", true);
  if (error) throw new Error(`Could not read the client's social accounts: ${error.message}`);
  if ((sprout ?? []).length) {
    const ids = sprout.map((p: { sprout_profile_id: unknown }) => String(p.sprout_profile_id));
    const customer = String(sproutCustomerId || defaultSproutCustomerId());
    return {
      kind: "sprout", ids, customer, fingerprint: referenceFingerprint(ids, customer),
      profiles: sprout.map((p: { sprout_profile_id: unknown; network_type: unknown }) => ({ id: String(p.sprout_profile_id), network: String(p.network_type ?? "") })),
    };
  }
  const { data: own, error: ownErr } = await db.from("social_profiles").select("id, platform")
    .eq("client_id", clientId).is("competitor_id", null).eq("active", true).eq("confirmed", true);
  if (ownErr) throw new Error(`Could not read the client's public profiles: ${ownErr.message}`);
  const usable = (own ?? []).filter((p: { platform: unknown }) => PUBLIC_NETWORK[String(p.platform ?? "").toLowerCase()]);
  if (!usable.length) return null;
  const ids = usable.map((p: { id: unknown }) => String(p.id));
  return {
    kind: "public", ids, customer: "public", fingerprint: publicFingerprint(ids),
    profiles: usable.map((p: { id: unknown; platform: unknown }) => ({ id: String(p.id), network: PUBLIC_NETWORK[String(p.platform).toLowerCase()] })),
  };
}

// deno-lint-ignore no-explicit-any
type StoredPost = Record<string, any>;

/** One stored public post as a Sprout analytics/posts row: a still image or a carousel is a design candidate; a video, reel, link or text post is not. */
// deno-lint-ignore no-explicit-any
export function asSproutRow(p: StoredPost): Record<string, any> {
  const platform = String(p.platform ?? "").toLowerCase();
  const format = String(p.format ?? "").toLowerCase();
  const category = format === "image" ? "PHOTO" : format === "carousel" ? "ALBUM" : format.toUpperCase();
  return {
    guid: `${platform}:${p.post_key}`, customer_profile_id: String(p.profile_id), network: PUBLIC_NETWORK[platform] ?? platform.toUpperCase(),
    created_time: p.published_at, perma_link: p.url, content_category: category,
    visual_media: p.media_url ? [{ media_type: "PHOTO", media_url: p.media_url }] : [], is_boosted: p.paid === true, text: p.text ?? "",
  };
}

/** The public profiles' posts published from `since` to `until`, newest first, as Sprout rows. */
// deno-lint-ignore no-explicit-any
export async function readPublicPosts(db: Db, profileIds: string[], since: Date, until: Date): Promise<any[]> {
  if (!profileIds.length) return [];
  const end = new Date(Date.UTC(until.getUTCFullYear(), until.getUTCMonth(), until.getUTCDate(), 23, 59, 59));
  const start = new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth(), since.getUTCDate()));
  const { data, error } = await db.from("social_posts").select("profile_id, platform, post_key, published_at, url, text, format, paid, media_url")
    .in("profile_id", profileIds).gte("published_at", start.toISOString()).lte("published_at", end.toISOString())
    .order("published_at", { ascending: false }).limit(1000);
  if (error) throw new Error(`Could not read the client's public posts: ${error.message}`);
  return (data ?? []).filter((p: StoredPost) => p.post_key && p.url).map(asSproutRow);
}
