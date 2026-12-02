// supabase/functions/_shared/lifecycle/socialRead.ts
//
// The lifecycle's social_read step (spec: docs/superpowers/specs/2026-11-03-
// onboarding-complete-design.md): a client's Sprout profiles as a source the
// way its website is one, read every week.
//
// One Sprout read, no model call: 90 days of the client's posts with the
// owned source's fields and metrics and each post's profile picture (12
// months when 90 days hold fewer than 5 organic posts with text), the
// followers' countries and cities, and the addresses Sprout gives a local
// profile. Code scores the posts with the calendar's own score
// (calendar/evidence.ts scoreOwnPosts), picks the logo from the profile
// pictures (the largest by pixel width, read from the file header; on a tie
// the LinkedIn page, then Facebook, Instagram, YouTube, TikTok, X), counts
// each post's language, finds addresses in the posts and the bio (a ZIP or a
// street number required) and tallies the followers. The client's Instagram
// bio and bio links are read through Apify once per profile, and again only
// when the profile changed (its handle or its picture).
//
// The evidence keeps a version that moves only when the posts moved enough
// (versionMove): otherwise it is a quiet week, with no model call and no
// write to the client. A move writes, through lifecycle_write_client and
// never over a person's value: the logo (a person's, then the website's, then
// a profile picture: a picture replaces only an earlier picture), the brand
// identity and where the posts say the business is (one gpt-4.1 call, only
// when a field it fills is still the lifecycle's and no better source has
// it), the time zone (location.ts resolveSocialLocation and its ranks), the
// regions and the languages (posts outrank the site's language tag). The
// result keeps the posts the brief and pillars read, labeled with their
// multiple, and each post's multiple for the design references.
//
// Every look, a quiet week too and without moving the version, fills what is
// still missing (pageFill; spec: docs/superpowers/specs/2026-11-08-onboarding-
// profile-pages-and-no-n8n-design.md, sections D and E): the LinkedIn page's
// logo when the client has no logo at all; the page's headquarters as a
// profile address, only where no location is stored or the agency's is (a
// client whose time zone is filled sees no change: the anti-goal wins over
// section E's ranks); and, when no source places the client and its zone is
// UTC or empty with no source, the zone most of the agency's clients have
// from a real source (agencyZone.ts).

import { engagementsOf, isPublishedPost } from "../competitive/reportMetrics.ts";
import { ownedNetwork } from "../competitive/ownedMerge.ts";
import { median, OWN_DAYS, platformName, scoreOwnPosts, SETTLE_HOURS, type OwnPost } from "../calendar/evidence.ts";
import { followerLocations, profileAddress, type FollowerLocations } from "../sprout/audience.ts";
import type { CustomerProfile } from "../sprout/profiles.ts";
import { defaultSproutCustomerId } from "../sprout/customer.ts";
import type { BioRead, InstagramBio } from "../apify/instagramProfile.ts";
import { pageUrlOf, type LinkedInPage, type PageRead } from "../apify/linkedinPage.ts";
import type { SocialBrandInput, SocialBrandRead } from "../brand/research.ts";
import { brandPosts } from "../brand-references/posts.ts";
import { countryCode, followersZone, regionsFor, replacesLocation, resolveSocialLocation, SOURCE_RANK, zoneOf, type Address, type Headquarters, type LocationSource } from "./location.ts";
import { AGENCY_SOURCE, agencyZone, zoneFromAgency, zoneHasSource } from "./agencyZone.ts";
import { lifecycleMayWrite, setBy, sourceOf, writeClientFields } from "./fields.ts";
import { textHash } from "./names.ts";
import type { StepOutcome, StepRow } from "./policy.ts";
import { clipText } from "../text/clip.ts";
import { ownStoredPosts } from "../competitive/publicFeed.ts";
import type { Actor, CostContext } from "../cost/context.ts";
import { costCtx } from "../paid/index.ts";

// deno-lint-ignore no-explicit-any
type Db = any;
// deno-lint-ignore no-explicit-any
type Row = Record<string, any>;

const DAY = 86_400_000;
export const SOCIAL_DAYS = 90;
export const YEAR_DAYS = 365;
/** Organic posts with text the brief and pillars need (calendar/evidence.ts MIN_SAMPLE). */
export const MIN_TEXT_POSTS = 5;
export const TOP_POSTS = 12;
export const NEWEST_POSTS = 12;
/** A language counts once it is in this share of the posts with text. */
export const LANGUAGE_SHARE = 0.25;
/** The floor of the weekly refresh: this many days with MONTHLY_POSTS new posts moves the version. */
export const MONTHLY_DAYS = 28;
export const MONTHLY_POSTS = 5;
/** Top designed posts the brand read is shown, after the profile picture. */
export const DESIGNED_IMAGES = 6;
/** Top posts the brand read is given as text. */
export const MODEL_POSTS = 30;
/** Picture tie order: page logos are square and uncropped; Instagram and TikTok crop to a circle. */
export const NETWORK_ORDER = ["LinkedIn", "Facebook", "Instagram", "YouTube", "TikTok", "X"];

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

// ── Posts ──────────────────────────────────────────────────────────────────

/** A post as the step reads it: the calendar's own post, with its Sprout identity, its profile picture and its language. */
export interface SocialPost extends OwnPost {
  guid: string;
  profileId: string;
  picture: string | null;
  language: string | null;
  hasText: boolean;
}

export interface ProfileRef {
  id: string;
  network_type: string;
  native_name: string;
}

const number = (v: unknown): number | null => (v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null);
const metric = (row: Row, ...keys: string[]) => keys.map((k) => number(row.metrics?.[k])).find((n) => n !== null) ?? null;

/** Text as a post says it: links, @mentions and #hashtags left out. */
export function plainText(text: string | null | undefined): string {
  return String(text ?? "").replace(/https?:\/\/\S+|www\.\S+/gi, " ").replace(/[@#][\p{L}\p{N}_.]+/gu, " ").replace(/\s+/g, " ").trim();
}

/** The client's organic posts from Sprout's rows, counted the way the owned source counts them (competitive/ownedSource.ts). */
export function toSocialPosts(rows: Row[], profiles: ProfileRef[]): SocialPost[] {
  const byId = new Map(profiles.map((p) => [String(p.id), p]));
  const seen = new Set<string>();
  const out: SocialPost[] = [];
  for (const row of rows ?? []) {
    const id = String(row.customer_profile_id ?? row.dimensions?.customer_profile_id ?? "");
    const profile = byId.get(id);
    if (!profile || row.sent === false || !isPublishedPost(row)) continue;
    const key = String(row.guid || row.perma_link || "");
    if (!key || seen.has(key) || !Number.isFinite(Date.parse(row.created_time))) continue;
    seen.add(key);
    const network = ownedNetwork(profile.network_type);
    const applause = (network === "instagram" || network === "youtube" || network === "twitter" ? metric(row, "lifetime.likes", "lifetime.reactions") : metric(row, "lifetime.reactions", "lifetime.likes")) ?? 0;
    const conversation = metric(row, "lifetime.comments_count") ?? 0;
    const shares = metric(row, "lifetime.shares_count", "lifetime.post_shares_count") ?? 0;
    const category = String(row.content_category || "").toLowerCase();
    const picture = str(row.from?.profile_picture ?? row["from.profile_picture"]);
    const text = String(row.text || "");
    const words = plainText(text);
    out.push({
      id: `sprout:${key}`, guid: String(row.guid || key), profileId: id, platform: platformName(network),
      format: category === "album" || category === "document" ? "carousel" : category === "photo" ? "image" : category || "unknown",
      publishedAt: String(row.created_time), text, link: row.perma_link ?? null,
      impressions: metric(row, "lifetime.impressions") ?? (network === "youtube" ? metric(row, "lifetime.video_views") : null),
      engagement: engagementsOf(network, { applause, conversation, amplification: shares }) ?? 0,
      boosted: row.is_boosted === true,
      picture: /^https?:\/\//i.test(picture) ? picture : null,
      language: detectLanguage(words), hasText: /\p{L}{3}/u.test(words),
    });
  }
  return out.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
}

const organic = (posts: SocialPost[]) => posts.filter((p) => !p.boosted);
const within = (posts: SocialPost[], now: Date, days: number) => posts.filter((p) => Date.parse(p.publishedAt) >= now.getTime() - days * DAY);
export const textPosts = (posts: SocialPost[]) => organic(posts).filter((p) => p.hasText);

// ── Languages ──────────────────────────────────────────────────────────────

const SCRIPTS: Array<[RegExp, string]> = [
  [/[֐-׿]/g, "he"], [/[؀-ۿݐ-ݿ]/g, "ar"], [/[Ѐ-ӿ]/g, "ru"], [/[Ͱ-Ͽ]/g, "el"],
  [/[฀-๿]/g, "th"], [/[가-힯ᄀ-ᇿ]/g, "ko"], [/[぀-ヿ]/g, "ja"], [/[一-鿿]/g, "zh"], [/[ऀ-ॿ]/g, "hi"],
];
/** The most common short words of each language the Latin alphabet writes. */
const COMMON: Record<string, string[]> = {
  en: ["the", "and", "you", "for", "with", "this", "that", "our", "your", "are", "is", "to", "of", "on", "we", "it", "be", "at", "from", "will"],
  es: ["el", "los", "las", "que", "con", "para", "por", "una", "del", "es", "y", "nuestro", "tu", "más", "como", "pero", "este", "esta", "lo", "su"],
  fr: ["le", "les", "des", "est", "et", "pour", "avec", "une", "dans", "sur", "vous", "nous", "qui", "pas", "du", "au", "ce", "cette", "plus", "notre"],
  de: ["der", "die", "das", "und", "ist", "mit", "für", "ein", "eine", "nicht", "auf", "den", "dem", "zu", "wir", "sie", "ihr", "auch", "von", "bei"],
  pt: ["os", "as", "que", "com", "para", "uma", "não", "por", "mais", "do", "da", "dos", "das", "em", "é", "você", "nosso", "seu", "na", "no"],
  it: ["il", "gli", "che", "con", "per", "una", "non", "del", "della", "sono", "è", "di", "un", "ci", "anche", "più", "questo", "nostro", "alla", "nel"],
  nl: ["het", "een", "en", "van", "is", "met", "voor", "niet", "op", "zijn", "wij", "je", "ook", "aan", "dat", "bij", "naar", "om", "onze", "wordt"],
};

/** A post's language, from its script, or for the Latin alphabet its most common short words. Null when the text does not say clearly. */
export function detectLanguage(text: string): string | null {
  const letters = (text.match(/\p{L}/gu) ?? []).length;
  if (letters < 3) return null;
  const counts = SCRIPTS.map(([re, lang]) => [lang, (text.match(re) ?? []).length] as const);
  const kana = counts.find(([l]) => l === "ja")![1];
  const best = counts.filter(([l]) => l !== "ja" || kana).sort((a, b) => b[1] - a[1])[0];
  if (best && best[1] * 2 >= letters) return best[0] === "zh" && kana ? "ja" : best[0];
  const words = text.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean);
  const scores = Object.entries(COMMON).map(([lang, list]) => [lang, words.filter((w) => list.includes(w)).length] as const).sort((a, b) => b[1] - a[1]);
  return scores[0][1] >= 2 && scores[0][1] > scores[1][1] ? scores[0][0] : null;
}

/** Each language's count among the posts with text, most used first. */
export function languageCounts(posts: SocialPost[]): { total: number; languages: Array<{ language: string; posts: number }> } {
  const withText = textPosts(posts);
  const counts = new Map<string, number>();
  for (const p of withText) if (p.language) counts.set(p.language, (counts.get(p.language) ?? 0) + 1);
  return { total: withText.length, languages: [...counts].map(([language, n]) => ({ language, posts: n })).sort((a, b) => b.posts - a.posts) };
}

/** The languages in a quarter or more of the posts with text, most used first. */
export function postLanguages(c: { total: number; languages: Array<{ language: string; posts: number }> }): string[] {
  return c.total ? c.languages.filter((l) => l.posts / c.total >= LANGUAGE_SHARE).map((l) => l.language) : [];
}

// ── Profile pictures ───────────────────────────────────────────────────────

export interface ImageSize {
  width: number;
  height: number;
  ext: "png" | "jpg" | "gif" | "webp";
  mime: string;
}

/** An image's pixel size, read from its file header (PNG, JPEG, GIF, WebP), or null. */
export function imageSize(b: Uint8Array): ImageSize | null {
  const at = (i: number) => b[i] ?? 0;
  const be16 = (i: number) => (at(i) << 8) | at(i + 1);
  if (b.length >= 24 && at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) {
    return { width: ((at(16) << 24) >>> 0) + (at(17) << 16) + (at(18) << 8) + at(19), height: ((at(20) << 24) >>> 0) + (at(21) << 16) + (at(22) << 8) + at(23), ext: "png", mime: "image/png" };
  }
  if (b.length >= 10 && at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46) return { width: at(6) | (at(7) << 8), height: at(8) | (at(9) << 8), ext: "gif", mime: "image/gif" };
  if (b.length >= 30 && at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46 && at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) {
    const chunk = String.fromCharCode(at(12), at(13), at(14), at(15));
    if (chunk === "VP8 ") return { width: (at(26) | (at(27) << 8)) & 0x3fff, height: (at(28) | (at(29) << 8)) & 0x3fff, ext: "webp", mime: "image/webp" };
    if (chunk === "VP8L") return { width: 1 + (((at(22) & 0x3f) << 8) | at(21)), height: 1 + (((at(24) & 0xf) << 10) | (at(23) << 2) | ((at(22) & 0xc0) >> 6)), ext: "webp", mime: "image/webp" };
    if (chunk === "VP8X") return { width: 1 + (at(24) | (at(25) << 8) | (at(26) << 16)), height: 1 + (at(27) | (at(28) << 8) | (at(29) << 16)), ext: "webp", mime: "image/webp" };
    return null;
  }
  if (at(0) === 0xff && at(1) === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (at(i) !== 0xff) { i++; continue; }
      const marker = at(i + 1);
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0xff) { i += marker === 0xff ? 1 : 2; continue; }
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { width: be16(i + 7), height: be16(i + 5), ext: "jpg", mime: "image/jpeg" };
      }
      i += 2 + be16(i + 2);
    }
  }
  return null;
}

export interface Picture {
  platform: string;
  profileId: string;
  url: string;
  width: number;
  height: number;
  ext: ImageSize["ext"];
  mime: string;
  hash: string;
  bytes: Uint8Array;
}

/** Each profile's picture, from its newest post that carries one. */
export function pictureUrls(posts: SocialPost[]): Array<{ platform: string; profileId: string; url: string }> {
  const out = new Map<string, { platform: string; profileId: string; url: string }>();
  for (const p of posts) if (p.picture && !out.has(p.profileId)) out.set(p.profileId, { platform: p.platform, profileId: p.profileId, url: p.picture });
  return [...out.values()];
}

const orderOf = (platform: string) => {
  const i = NETWORK_ORDER.indexOf(platform);
  return i < 0 ? NETWORK_ORDER.length : i;
};

/** The logo among the profile pictures: the largest by pixel width; on a tie, by NETWORK_ORDER. */
export function pickLogo<T extends { platform: string; width: number; profileId: string }>(pictures: T[]): T | null {
  return [...pictures].sort((a, b) => b.width - a.width || orderOf(a.platform) - orderOf(b.platform) || a.profileId.localeCompare(b.profileId))[0] ?? null;
}

/** True when a profile picture may become the client's logo: there is none, or the one on file is an earlier picture the lifecycle took. Never a person's, never the website's. */
export function pictureMayReplaceLogo(client: Row): boolean {
  if (!str(client.logo_url)) return lifecycleMayWrite(client.field_sources, "logo_url");
  return setBy(client.field_sources, "logo_url") === "lifecycle" && (sourceOf(client.field_sources, "logo_url") ?? "").startsWith("profile_picture");
}

async function sha16(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", bytes as unknown as ArrayBuffer);
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, "0")).join("").slice(0, 16);
}

// ── The evidence and its version ───────────────────────────────────────────

export interface Snapshot {
  /** When this version was set. */
  at: string;
  /** The top posts by multiple. */
  top: string[];
  /** Each platform's organic posts in 90 days and their median engagement. */
  platforms: Record<string, { posts: number; median: number | null }>;
  /** The languages in a quarter or more of the posts with text. */
  languages: string[];
  top_country: string | null;
  /** Every profile picture's bytes, hashed together: a new picture on any profile is a change. */
  picture: string | null;
  /** The day a new look began in the client's posts (design_refs). */
  look: string | null;
}

export function snapshotOf(posts: SocialPost[], now: Date, extra: { top: string[]; languages: string[]; topCountry: string | null; picture: string | null; look: string | null }): Snapshot {
  const recent = organic(within(posts, now, SOCIAL_DAYS));
  const platforms: Snapshot["platforms"] = {};
  for (const name of [...new Set(recent.map((p) => p.platform))].sort()) {
    const mine = recent.filter((p) => p.platform === name);
    platforms[name] = { posts: mine.length, median: median(mine.map((p) => p.engagement)) };
  }
  return { at: now.toISOString(), top: extra.top, platforms, languages: extra.languages, top_country: extra.topCountry, picture: extra.picture, look: extra.look };
}

/**
 * Why the evidence moved since its version was set, or null for a quiet
 * week: 4 or more of the top 12 posts new to it; a platform reaching or
 * dropping below 5 organic posts, or posting starting or stopping on one;
 * a platform's median engagement per post moving by half or more with 5 or
 * more posts on both sides; a language crossing 25% or the top follower
 * country changing; the profile picture or the look changing; 28 days with
 * 5 or more new posts. And first of all "profiles": one of the client's own
 * accounts was parked (the accounts step's own_dropped_at) since the version
 * was set, so what the evidence is read from changed.
 */
export function versionMove(prev: Snapshot | null | undefined, cur: Snapshot, posts: SocialPost[], now: Date, ownDroppedAt: string | null = null): string | null {
  if (!prev || !prev.at) return "first";
  if (ownDroppedAt && Date.parse(ownDroppedAt) > Date.parse(prev.at)) return "profiles";
  if (cur.top.filter((id) => !(prev.top ?? []).includes(id)).length >= 4) return "top_posts";
  const names = new Set([...Object.keys(prev.platforms ?? {}), ...Object.keys(cur.platforms)]);
  for (const name of names) {
    const was = prev.platforms?.[name] ?? { posts: 0, median: null };
    const is = cur.platforms[name] ?? { posts: 0, median: null };
    if ((was.posts > 0) !== (is.posts > 0)) return "posting";
    if ((was.posts >= MIN_TEXT_POSTS) !== (is.posts >= MIN_TEXT_POSTS)) return "platform_minimum";
    if (was.posts >= MIN_TEXT_POSTS && is.posts >= MIN_TEXT_POSTS && was.median !== null && is.median !== null && Math.abs(is.median - was.median) >= 0.5 * Math.max(was.median, 1)) return "engagement";
  }
  if ([...prev.languages ?? []].sort().join(",") !== [...cur.languages].sort().join(",")) return "language";
  if (cur.top_country && prev.top_country !== cur.top_country) return "followers";
  if (cur.picture && prev.picture && cur.picture !== prev.picture) return "picture";
  if ((prev.look ?? null) !== (cur.look ?? null)) return "look";
  const since = Date.parse(prev.at);
  if (now.getTime() - since >= MONTHLY_DAYS * DAY && organic(posts).filter((p) => Date.parse(p.publishedAt) > since).length >= MONTHLY_POSTS) return "monthly";
  return null;
}

// ── What the brief and pillars read ────────────────────────────────────────

/** A post as the brief and pillars read it: P1, P2, ... */
export interface EvidencePost {
  id: string;
  platform: string;
  format: string;
  date: string;
  text: string;
  /** "2.4x its platform's median for carousels", for a top post. */
  label: string | null;
  top: boolean;
}

const FORMAT_WORDS: Record<string, string> = { carousel: "carousels", image: "images", video: "videos", text: "text posts", link: "link posts", reel: "reels" };

/** A top post's label: its multiple of its platform's median for its format. */
export function multipleLabel(multiple: number, format: string): string {
  return `${multiple}x its platform's median for ${FORMAT_WORDS[format] ?? "posts"}`;
}

/** The top 12 posts by multiple, labeled, then the 12 newest not already listed: the posts with text only. */
export function evidencePosts(top: Array<{ post: SocialPost; multiple: number }>, posts: SocialPost[]): EvidencePost[] {
  const out: EvidencePost[] = [];
  const taken = new Set<string>();
  const add = (p: SocialPost, label: string | null) => {
    taken.add(p.id);
    out.push({ id: `P${out.length + 1}`, platform: p.platform, format: p.format, date: p.publishedAt.slice(0, 10), text: clipText(plainTextKeepLinks(p.text), 500), label, top: label !== null });
  };
  for (const t of top.filter((t) => t.post.hasText).slice(0, TOP_POSTS)) add(t.post, multipleLabel(t.multiple, t.post.format));
  for (const p of textPosts(posts).filter((p) => !taken.has(p.id)).slice(0, NEWEST_POSTS)) add(p, null);
  return out;
}

const plainTextKeepLinks = (t: string) => String(t ?? "").replace(/\s+/g, " ").trim();

// ── Where the posts say the business is ────────────────────────────────────

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const named = (blob: string, word: string | null | undefined) => {
  const w = str(word).toLowerCase();
  return w.length >= 2 && new RegExp(`(^|[^\\p{L}])${escapeRe(w)}([^\\p{L}]|$)`, "u").test(blob);
};

/** The place the model read, kept only when a post (or the bio) names its city or its country. */
export function statedInPosts(stated: Headquarters | null | undefined, texts: string[]): Headquarters | null {
  if (!stated) return null;
  const blob = texts.join("\n").toLowerCase();
  const code = countryCode(stated.country);
  return named(blob, stated.city) || named(blob, stated.country) || (code === "US" && /\b(usa|u\.s\.a?\.?)\b/i.test(blob)) ? stated : null;
}

// ── What the LinkedIn page and the agency fill when it is missing ──────────

/** The source a value from the client's LinkedIn page records: field_sources.logo_url.from, and location.via for its headquarters. */
export const PAGE_SOURCE = "linkedin_page";

/** The client's stored location, when it has one. */
const storedLocation = (client: Row): Row | null => (client.location && typeof client.location === "object" ? client.location as Row : null);
const rankOf = (source: unknown): number => (typeof source === "string" ? SOURCE_RANK[source as LocationSource] ?? 99 : 99);

/** The fields a location is compared on: the read's time and its vote counts are left out. */
const LOCATION_KEYS = ["source", "timezone", "country", "region", "locality", "via", "website"];
const sameLocation = (a: Row | null, b: Row) => !!a && LOCATION_KEYS.every((k) => (a[k] ?? null) === (b[k] ?? null));

/** The page's headquarters as an address, when it names a region or a country. */
function headquartersAddress(page: LinkedInPage | null): Address | null {
  const hq = page?.headquarters;
  return hq && (hq.region || hq.country) ? { locality: hq.city, region: hq.region, country: hq.country } : null;
}

/**
 * True when the page's headquarters may stand as the client's location: the
 * page's own earlier read, or no location stored or the agency's, with a time
 * zone nothing else filled (UTC or empty with no source, the agency's, or a
 * person's, which the write keeps). Any other stored source is kept, however
 * low it ranks: a client whose time zone is filled sees no change (final
 * review ruling, 8 Nov: the plan's "fills only missing fields").
 */
export function pageMayPlace(client: Row): boolean {
  const stored = storedLocation(client);
  if (stored?.via === PAGE_SOURCE) return true;
  if (stored?.source && stored.source !== AGENCY_SOURCE) return false;
  const fs = client.field_sources;
  if (!lifecycleMayWrite(fs, "timezone") || zoneFromAgency(fs)) return true;
  const zone = str(client.timezone);
  return (!zone || zone.toUpperCase() === "UTC") && !zoneHasSource(fs);
}

/**
 * True when the client's zone is open to the agency's: the lifecycle may
 * write it, no stored location came from a real source, and the zone is UTC
 * or empty with no source, or an earlier agency zone.
 */
export function agencyMayFill(client: Row): boolean {
  const fs = client.field_sources;
  if (!lifecycleMayWrite(fs, "timezone")) return false;
  const stored = storedLocation(client);
  if (stored?.source && stored.source !== AGENCY_SOURCE) return false;
  const zone = str(client.timezone);
  return zoneFromAgency(fs) || ((!zone || zone.toUpperCase() === "UTC") && !zoneHasSource(fs));
}

export interface PageFill {
  /** The location and time zone to write. The logo is set by the step once the file is stored. */
  fields: Record<string, unknown>;
  from: Record<string, string>;
  /** The page logo's address, to store as the client's logo; null when the client has a logo or the lifecycle may not write one. */
  logoUrl: string | null;
}

/**
 * What the LinkedIn page and the agency fill when it is missing. Pure: the
 * step stores the logo file. Nothing is offered when nothing would change.
 *  - The page logo, only when the client has no logo at all and the
 *    lifecycle may write one: never over a person's, the website's or a
 *    profile picture.
 *  - The headquarters, as a profile address, only where pageMayPlace holds
 *    (no location stored, the agency's, or the page's own earlier read, which
 *    it replaces as replacesLocation allows). Every other stored location is
 *    kept, a weaker one too.
 *  - The agency's zone, only when the page places the client nowhere and
 *    agencyMayFill holds. It records no country: it says nothing about where
 *    the business is.
 * The time zone follows the location given, never over a person's.
 */
export function pageFill(client: Row, page: LinkedInPage | null, agency: string | null): PageFill {
  const fs = client.field_sources;
  const fields: Record<string, unknown> = {};
  const from: Record<string, string> = {};
  const logoUrl = !str(client.logo_url) && lifecycleMayWrite(fs, "logo_url") && page?.logo?.url ? page.logo.url : null;
  if (logoUrl) from.logo_url = PAGE_SOURCE;

  const stored = storedLocation(client);
  const address = headquartersAddress(page);
  const hq = address ? resolveSocialLocation({ profileAddresses: [address], postTexts: [] }) : null;
  let location: Row | null = null;
  if (hq?.source) {
    if (pageMayPlace(client) && replacesLocation(stored, { source: hq.source, website: null })) {
      location = { ...hq, website: null, via: PAGE_SOURCE };
    }
  } else if (agency && agencyMayFill(client)) {
    location = { timezone: agency, source: AGENCY_SOURCE, country: null, region: null, locality: null, agreeing: 0, found: 0, website: null };
  }
  if (location && !sameLocation(stored, location)) fields.location = location;
  if (location?.timezone && lifecycleMayWrite(fs, "timezone") && (location.timezone !== str(client.timezone) || sourceOf(fs, "timezone") !== location.source)) {
    fields.timezone = location.timezone;
    from.timezone = String(location.source);
  }
  return { fields, from, logoUrl };
}

// ── The step ───────────────────────────────────────────────────────────────

export interface SocialIO {
  now(): Date;
  /** The profiles' posts with the owned source's fields and metrics and the profile picture (sprout/posts.ts listOwnedPostRows). */
  posts(profileIds: string[], since: Date, until: Date, customer: string): Promise<Row[]>;
  /** The profiles' follower-location readings (sprout/audience.ts listFollowerLocations). */
  followers(profileIds: string[], since: Date, until: Date, customer: string): Promise<Row[]>;
  /** The Sprout account's profiles, for their network metadata. */
  customerProfiles(customer: string): Promise<CustomerProfile[]>;
  /** A picture's bytes, or null. */
  image(url: string): Promise<Uint8Array | null>;
  /** The Instagram profile's bio through Apify, or the answer of a run started earlier. Throws when no run can be made. */
  instagram(cost: CostContext, handle: string, runId: string | null): Promise<BioRead>;
  /** The client's LinkedIn company page through Apify, or the answer of a run started earlier. Throws when no run can be made. */
  linkedinPage(cost: CostContext, url: string, runId: string | null): Promise<PageRead>;
  /** Whether the AI connection for the brand read is set. */
  openaiReady(): Promise<boolean>;
  brandRead(input: SocialBrandInput): Promise<SocialBrandRead>;
}

export interface InstagramState {
  profile_id: string;
  handle: string;
  /** The profile as it was read: its id, handle and picture. A change reads the bio again. */
  key: string;
  read_at: string | null;
  bio: InstagramBio | null;
  /** A run still going, read on the next look. */
  run_id?: string | null;
  status?: string;
}

export interface LinkedInPageState {
  profile_id: string;
  url: string;
  /** The profile as it was read: its id and page name. A change reads the page again. */
  key: string;
  read_at: string | null;
  page: LinkedInPage | null;
  /** A run still going, read on the next look. */
  run_id?: string | null;
  status?: string;
}

/** The LinkedIn page the last social_read kept, for the steps after it. */
export function pageOf(result: Row | null): LinkedInPage | null {
  const state = result?.linkedin_page as LinkedInPageState | null | undefined;
  return state?.page ?? null;
}

const PAGE_REREAD_DAYS = 30;

/** The client's active Sprout profiles with what the read needs. */
async function profilesOf(db: Db, clientId: string): Promise<ProfileRef[]> {
  const { data, error } = await db.from("sprout_profiles").select("sprout_profile_id, network_type, native_name").eq("client_id", clientId).eq("is_active", true);
  if (error) throw new Error(`Could not read the client's social accounts: ${error.message}`);
  return (data ?? []).map((r: Row) => ({ id: String(r.sprout_profile_id), network_type: str(r.network_type), native_name: str(r.native_name) }))
    .sort((a: ProfileRef, b: ProfileRef) => a.id.length - b.id.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

async function readPictures(posts: SocialPost[], io: SocialIO): Promise<Picture[]> {
  const out: Picture[] = [];
  for (const p of pictureUrls(posts)) {
    const bytes = await io.image(p.url).catch(() => null);
    const size = bytes ? imageSize(bytes) : null;
    if (!bytes || !size) continue;
    out.push({ ...p, ...size, bytes, hash: await sha16(bytes) });
  }
  return out;
}

/** The page logo, kept in the project's storage (a network's file address can expire); its public address, or null when it cannot be read. */
async function storePageLogo(db: Db, client: Row, url: string, io: SocialIO): Promise<string | null> {
  const bytes = await io.image(url).catch(() => null);
  const size = bytes ? imageSize(bytes) : null;
  if (!bytes || !size) return null;
  const path = `${client.id}/brand/logo-linkedin-${await sha16(bytes)}.${size.ext}`;
  const { error } = await db.storage.from("generated-media").upload(path, bytes, { contentType: size.mime, upsert: true });
  return error ? null : db.storage.from("generated-media").getPublicUrl(path).data.publicUrl;
}

/**
 * The Instagram bio: the one read before while the profile is the same, else
 * a new read (a run under way is collected first). Quiet: a read that cannot
 * be made keeps the last one. A run that can no longer be collected (gone past
 * Apify's keep time) is dropped with the read time, so the next look starts a
 * new read; the older bio is kept meanwhile.
 */
async function readBio(profiles: ProfileRef[], pictures: Picture[], prev: InstagramState | null, io: SocialIO, now: Date, cost: CostContext): Promise<InstagramState | null> {
  const ig = profiles.find((p) => platformName(ownedNetwork(p.network_type)) === "Instagram" && p.native_name);
  if (!ig) return null;
  const key = `${ig.id}:${ig.native_name.toLowerCase()}:${pictures.find((p) => p.profileId === ig.id)?.hash ?? ""}`;
  if (prev?.key === key && !prev.run_id && prev.read_at) return prev;
  const same = prev?.key === key;
  const pending = same ? prev.run_id ?? null : null;
  // The bio is kept by account: the same Sprout profile under a new handle or picture is the same account, and its
  // older bio stays while its new read runs; another profile's bio never does (P39-03).
  const sameAccount = !!prev && String(prev.profile_id) === String(ig.id);
  const base = { profile_id: ig.id, handle: ig.native_name, key };
  try {
    const got = await io.instagram(cost, ig.native_name, pending);
    if (got.state === "pending") return { ...base, read_at: same ? prev.read_at ?? null : null, bio: sameAccount ? prev.bio ?? null : null, run_id: got.run_id };
    // A failed run is read again on the next look, as the LinkedIn page is (QA 22 Nov 2026, P39-02: its read
    // time made it a finished read, never asked again while the account stayed the same).
    if (got.state === "failed") return { ...base, read_at: null, bio: sameAccount ? prev.bio ?? null : null, status: got.status };
    return { ...base, read_at: now.toISOString(), bio: got.bio };
  } catch (e) {
    console.warn("[social_read] Instagram bio not read:", e instanceof Error ? e.message : String(e));
    if (!prev) return null;
    // Another account's bio is never this one's: a changed account has none until it is read
    // (QA 22 Nov 2026, P39-03: the old account's bio and links stayed while reads failed).
    if (!sameAccount) return { ...base, read_at: null, bio: null };
    if (!pending) return { ...prev };
    const { run_id: _lost, ...rest } = prev;
    return { ...rest, read_at: null };
  }
}

/**
 * The LinkedIn company page: the one read before while the profile is the
 * same and under 30 days old, else a new read (a run under way is collected
 * first). Quiet: a read that cannot be made keeps the last one. A run that can
 * no longer be collected (gone past Apify's keep time) is dropped with the
 * read time, so the next look starts a new read. Not part of the evidence
 * version.
 */
async function readPage(profiles: ProfileRef[], prev: LinkedInPageState | null, io: SocialIO, now: Date, cost: CostContext): Promise<LinkedInPageState | null> {
  const li = profiles.find((p) => p.network_type === "linkedin_company" && p.native_name);
  if (!li) return null;
  const key = `${li.id}:${li.native_name.toLowerCase()}`;
  const same = prev?.key === key;
  const age = prev?.read_at ? now.getTime() - new Date(prev.read_at).getTime() : Infinity;
  if (same && !prev.run_id && age < PAGE_REREAD_DAYS * DAY) return prev;
  const url = pageUrlOf(li.native_name);
  const base = { profile_id: li.id, url, key };
  const last = same ? prev : null;
  try {
    const got = await io.linkedinPage(cost, url, same ? prev.run_id ?? null : null);
    if (got.state === "pending") return { ...base, read_at: last?.read_at ?? null, page: last?.page ?? null, run_id: got.run_id };
    // A failed read, or one that found no page, is read again on the next look; the 30 days are for a page that was read.
    if (got.state === "failed") return { ...base, read_at: null, page: last?.page ?? null, status: got.status };
    if (!got.page) return { ...base, read_at: null, page: last?.page ?? null };
    return { ...base, read_at: now.toISOString(), page: got.page };
  } catch (e) {
    console.warn("[social_read] LinkedIn page not read:", e instanceof Error ? e.message : String(e));
    // The last page is kept only for the same profile; a changed profile has no page until it is read.
    if (!prev) return null;
    if (!same) return { ...base, read_at: null, page: null };
    if (!prev.run_id) return { ...prev };
    const { run_id: _lost, ...rest } = prev;
    return { ...rest, read_at: null };
  }
}

/** The images the brand read is shown: the chosen profile picture, then the top designed posts in the client's library. */
async function readImages(db: Db, client: Row, logo: Picture | null, multiples: Record<string, number>): Promise<SocialBrandInput["images"]> {
  const images: SocialBrandInput["images"] = logo ? [{ bytes: logo.bytes, label: `${logo.platform} profile picture` }] : [];
  const library: Row[] = await brandPosts(db, { id: String(client.id), harvested_design_references: client.harvested_design_references }, 16, { everydayFirst: true });
  const ranked = [...library].sort((a: Row, b: Row) => (multiples[String(b.source_post_id)] ?? 0) - (multiples[String(a.source_post_id)] ?? 0) || String(b.posted_at ?? "").localeCompare(String(a.posted_at ?? "")));
  for (const r of ranked.slice(0, DESIGNED_IMAGES)) {
    try {
      const { data } = await db.storage.from("design-references").download(String(r.path));
      if (!data) continue;
      const bytes = new Uint8Array(await data.arrayBuffer());
      if (bytes.byteLength <= 4 * 1024 * 1024) images.push({ bytes, label: `${r.platform ?? "Post"} designed post${r.posted_at ? `, ${String(r.posted_at).slice(0, 10)}` : ""}` });
    } catch {
      // a post that cannot be read is left out of the read
    }
  }
  return images;
}

const slugOf = (platform: string) => platform.toLowerCase().replace(/[^a-z]/g, "") || "profile";

/** The country the profiles and posts give for the business, or the website's when it was read from one. */
function businessCountryOf(stored: Row | null, profileAddresses: Address[], postTexts: string[], stated: Headquarters | null): string | null {
  if (stored?.website && stored.country) return String(stored.country);
  const loc = resolveSocialLocation({ profileAddresses, postTexts, stated });
  return loc.source ? loc.country : null;
}

/** Each post's multiple of its platform-and-format median (1 for a settled post at its median), by Sprout guid. */
function multiplesOf(posts: SocialPost[], scored: ReturnType<typeof scoreOwnPosts>, now: Date): Record<string, number> {
  const t = now.getTime();
  const out: Record<string, number> = {};
  for (const p of organic(posts)) {
    const at = Date.parse(p.publishedAt);
    if (at <= t - SETTLE_HOURS * 3600_000 && at >= t - OWN_DAYS * DAY) out[p.guid] = 1;
  }
  for (const s of [...scored.top, ...scored.low]) out[(s.post as SocialPost).guid] = s.multiple;
  return out;
}

// ── A client with no Sprout account: its own public profiles' reads ────────

/**
 * The client's own public profiles (social_profiles, competitor_id null)
 * that are active, confirmed and read at least once by the social-read
 * function, which stores their posts in social_posts.
 */
export async function publicReadsOf(db: Db, clientId: string): Promise<Array<{ id: string; platform: string; last_read_at: string }>> {
  const { data, error } = await db.from("social_profiles").select("id, platform, last_read_at, last_read_status")
    .eq("client_id", clientId).is("competitor_id", null).eq("active", true).eq("confirmed", true);
  if (error) throw new Error(`Could not read the client's public profiles: ${error.message}`);
  return ((data ?? []) as Row[]).filter((r) => r.last_read_status === "done" && str(r.last_read_at))
    .map((r) => ({ id: String(r.id), platform: str(r.platform), last_read_at: str(r.last_read_at) }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** A post the public reads stored (competitive/publicFeed.ts ownStoredPosts, a feed post) as the step reads it. */
export function publicSocialPost(p: Row): SocialPost | null {
  const id = str(p.postId);
  if (!id || !Number.isFinite(Date.parse(String(p.publishedAt)))) return null;
  const text = String(p.message ?? "");
  const words = plainText(text);
  const known = p.engagementTotal !== null && p.engagementTotal !== undefined && Number.isFinite(Number(p.engagementTotal));
  return {
    id: `public:${id}`, guid: id, profileId: "public", platform: platformName(p.channel), format: str(p.type) || "unknown",
    publishedAt: String(p.publishedAt), text, link: (p.postLink as string | null) ?? null, impressions: null,
    // A count the platform hides (Instagram's hidden likes) is unknown: the post counts, never in a median or a score.
    engagement: known ? Number(p.engagementTotal) : 0, ...(known ? {} : { engagementKnown: false }),
    boosted: p.paid === true, picture: null, language: detectLanguage(words), hasText: /\p{L}{3}/u.test(words),
  };
}

/**
 * The step for a client with no Sprout account and no website (Parure La
 * Plee, 2 Dec 2026: its Instagram was found by the web search and nothing
 * read its posts, so its brief, pillars and competitors never came). Its
 * evidence is the posts its own public profiles' reads stored: 90 days, or
 * 12 months when 90 days hold fewer than 5 organic posts with text, scored
 * and versioned as Sprout's are. No paid call, and nothing is written to the
 * client here: the brief and pillars step writes what it derives from them.
 */
async function runPublicSocialRead(db: Db, client: Row, ctx: { rows: Map<string, StepRow> }, io: Pick<SocialIO, "now">): Promise<StepOutcome> {
  const reads = await publicReadsOf(db, String(client.id));
  if (!reads.length) return { status: "waiting", reason: "social_accounts" };
  const now = io.now();
  const prev = (ctx.rows.get("social_read")?.result ?? null) as Row | null;
  const read = async (days: number) => {
    const window = { start: new Date(now.getTime() - days * DAY).toISOString().slice(0, 10), end: now.toISOString().slice(0, 10) };
    const stored = await ownStoredPosts(db, { id: String(client.id), name: String(client.name ?? "") }, window);
    const seen = new Set<string>();
    return stored.map(publicSocialPost).filter((p): p is SocialPost => !!p && !seen.has(p.id) && !!seen.add(p.id))
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  };
  let windowDays = SOCIAL_DAYS;
  let posts = await read(SOCIAL_DAYS);
  if (textPosts(posts).length < MIN_TEXT_POSTS) {
    windowDays = YEAR_DAYS;
    posts = await read(YEAR_DAYS);
  }
  const scored = scoreOwnPosts(within(posts, now, SOCIAL_DAYS), now, { top: 1000, low: 1000 });
  const top = scored.top.map((s) => ({ post: s.post as SocialPost, multiple: s.multiple }));
  const langs = languageCounts(posts);
  const snapshot = snapshotOf(posts, now, { top: top.slice(0, TOP_POSTS).map((t) => t.post.id), languages: postLanguages(langs), topCountry: null, picture: null, look: str(client.look_since) || null });
  const text = textPosts(posts).length;
  const base = {
    checked_at: now.toISOString(), source: "public", window_days: windowDays, posts_read: posts.length, organic_posts: organic(posts).length, text_posts: text,
    enough: text >= MIN_TEXT_POSTS, multiples: multiplesOf(posts, scored, now), instagram: null, linkedin_page: null,
  };
  const moved = versionMove(prev?.snapshot as Snapshot | undefined, snapshot, posts, now);
  if (!moved) return { status: "done", result: { ...(prev ?? {}), ...base, moved: null, filled: [] } };
  return {
    status: "done",
    result: {
      ...base, moved, version: (Number(prev?.version) || 0) + 1, version_at: now.toISOString(), snapshot, filled: [],
      posts: evidencePosts(top, posts), logo: null, location: null, follower_countries: [], follower_city: null,
      languages: langs.languages.slice(0, 5), language_posts: langs.total, model_read: false, written: [], kept: [],
    },
  };
}

/** The social_read step's run. `prev` is the step's last result, whatever its inputs were: the version lives across them. */
export async function runSocialRead(db: Db, client: Row, ctx: { rows: Map<string, StepRow>; by?: { actor: Actor; executionId?: string | null } }, io: SocialIO, o: { publicPosts?: boolean } = {}): Promise<StepOutcome> {
  // The step's paid reads (Apify for the bio and the page, OpenAI for the brand read) are the client's, under the job that ran the step.
  const cost = costCtx({ clientId: String(client.id), feature: "lifecycle.social_read", actor: ctx.by?.actor ?? "schedule", executionId: ctx.by?.executionId ?? null });
  const profiles = await profilesOf(db, client.id);
  // No Sprout account: a client with no website reads the posts of its own public profiles instead (runPublicSocialRead).
  if (!profiles.length) return o.publicPosts ? runPublicSocialRead(db, client, ctx, io) : { status: "waiting", reason: "social_accounts" };
  const now = io.now();
  const customer = String(client.sprout_customer_id || defaultSproutCustomerId());
  const ids = profiles.map((p) => p.id);
  const prev = (ctx.rows.get("social_read")?.result ?? null) as Row | null;

  // 90 days, or 12 months when 90 days hold fewer than 5 organic posts with text.
  let windowDays = SOCIAL_DAYS;
  let rows = await io.posts(ids, new Date(now.getTime() - SOCIAL_DAYS * DAY), now, customer);
  let posts = toSocialPosts(rows, profiles);
  if (textPosts(posts).length < MIN_TEXT_POSTS) {
    windowDays = YEAR_DAYS;
    rows = await io.posts(ids, new Date(now.getTime() - YEAR_DAYS * DAY), now, customer);
    posts = toSocialPosts(rows, profiles);
  }
  const scored = scoreOwnPosts(within(posts, now, SOCIAL_DAYS), now, { top: 1000, low: 1000 });
  const top = scored.top.map((s) => ({ post: s.post as SocialPost, multiple: s.multiple }));
  const multiples = multiplesOf(posts, scored, now);
  const pictures = await readPictures(posts, io);
  const logo = pickLogo(pictures);
  const audience: FollowerLocations = await io.followers(ids, new Date(now.getTime() - 3 * DAY), now, customer).then(followerLocations)
    .catch((e) => { console.warn("[social_read] follower locations not read:", e instanceof Error ? e.message : String(e)); return { countries: [], cities: [] }; });
  const meta = await io.customerProfiles(customer).catch(() => [] as CustomerProfile[]);
  const local = meta.filter((p) => ids.includes(String(p.id))).map((p) => ({ address: profileAddress(p.network_metadata), network: p.network_type }))
    .filter((x): x is { address: Address; network: string } => !!x.address);
  const profileAddresses = local.map((x) => x.address);
  // The bio and the page are read together: each may wait up to a minute for its run, and each keeps its own failure.
  const [instagram, linkedin_page] = await Promise.all([
    readBio(profiles, pictures, (prev?.instagram ?? null) as InstagramState | null, io, now, cost),
    readPage(profiles, (prev?.linkedin_page ?? null) as LinkedInPageState | null, io, now, cost),
  ]);
  const langs = languageCounts(posts);
  const snapshot = snapshotOf(posts, now, {
    top: top.slice(0, TOP_POSTS).map((t) => t.post.id), languages: postLanguages(langs), topCountry: audience.countries[0]?.country ?? null,
    picture: pictures.length ? textHash(pictures.map((p) => `${p.profileId}:${p.hash}`).sort().join(",")) : null, look: str(client.look_since) || null,
  });
  const text = textPosts(posts).length;
  const base = {
    checked_at: now.toISOString(), window_days: windowDays, posts_read: rows.length, organic_posts: organic(posts).length, text_posts: text,
    enough: text >= MIN_TEXT_POSTS, multiples, instagram, linkedin_page,
  };
  const ownDroppedAt = ctx.rows.get("accounts")?.result?.own_dropped_at;
  const moved = versionMove(prev?.snapshot as Snapshot | undefined, snapshot, posts, now, typeof ownDroppedAt === "string" && ownDroppedAt ? ownDroppedAt : null);
  const bio = instagram?.bio?.biography ?? "";
  const postTexts = [...textPosts(posts).map((p) => p.text), ...(bio ? [bio] : [])];
  const followers = followersZone(audience.cities);
  const countries = audience.countries.map((c) => c.country);

  // What the page and the agency fill when it is missing, on every look. The
  // agency's zone is looked up only when it may be used: no profile, post or
  // follower places the client (the model's read, on a move, outranks it too).
  const placed = !!resolveSocialLocation({ profileAddresses, postTexts, followers, countries }).source;
  const fill = pageFill(client, linkedin_page?.page ?? null, !placed && agencyMayFill(client) ? await agencyZone(db, client.id) : null);
  const fillRank = fill.fields.location ? rankOf((fill.fields.location as Row).source) : 99;
  const stamped = (l: unknown) => ({ ...(l as Row), read_at: now.toISOString() });

  // A quiet week: no model call, and no write but the fill; the evidence stays as its version set it.
  if (!moved) {
    const fields: Record<string, unknown> = { ...fill.fields, ...(fill.fields.location ? { location: stamped(fill.fields.location) } : {}) };
    const logoUrl = fill.logoUrl ? await storePageLogo(db, client, fill.logoUrl, io) : null;
    if (logoUrl) fields.logo_url = logoUrl;
    const written = await writeClientFields(db, client.id, fields as never, "lifecycle", fill.from as never);
    return { status: "done", result: { ...(prev ?? {}), ...base, moved: null, filled: written.written } };
  }

  const fs = client.field_sources;
  const may = (f: string) => lifecycleMayWrite(fs, f);
  const fields: Record<string, unknown> = {};
  const from: Record<string, string> = {};
  const stored = storedLocation(client);
  const storedRank = rankOf(stored?.source);

  // The logo: a person's, then the website's, then a profile picture; a picture replaces only an earlier picture.
  let logoUrl: string | null = null;
  if (logo && pictureMayReplaceLogo(client)) {
    const path = `${client.id}/brand/logo-profile-${slugOf(logo.platform)}-${logo.hash}.${logo.ext}`;
    const { error } = await db.storage.from("generated-media").upload(path, logo.bytes, { contentType: logo.mime, upsert: true });
    if (!error) logoUrl = db.storage.from("generated-media").getPublicUrl(path).data.publicUrl;
    if (logoUrl && logoUrl !== str(client.logo_url)) {
      fields.logo_url = logoUrl;
      from.logo_url = `profile_picture:${slugOf(logo.platform)}`;
    }
  }

  // The brand read: only when a field it fills is still the lifecycle's and no better source has it.
  const identityMay = may("brand_identity") && (!client.brand_identity || (setBy(fs, "brand_identity") === "lifecycle" && sourceOf(fs, "brand_identity") === "posts"));
  const exact = resolveSocialLocation({ profileAddresses, postTexts });
  const exactRank = exact.source && exact.source !== "country" ? SOURCE_RANK[exact.source] : 99;
  const zoneMay = may("timezone") && storedRank > SOURCE_RANK.post_read && fillRank > SOURCE_RANK.post_read && exactRank > SOURCE_RANK.post_text;
  let read: SocialBrandRead | null = null;
  if ((identityMay || zoneMay) && (await io.openaiReady())) {
    const modelPosts = [...top.map((t) => t.post), ...textPosts(posts)].filter((p, i, all) => p.hasText && all.findIndex((x) => x.id === p.id) === i).slice(0, MODEL_POSTS);
    try {
      read = await io.brandRead({
        clientName: String(client.name ?? ""), cost, images: await readImages(db, client, logo, multiples), bio: bio || null,
        postsText: modelPosts.map((p) => `[${p.platform}, ${p.publishedAt.slice(0, 10)}] ${plainTextKeepLinks(p.text).slice(0, 400)}`).join("\n"),
      });
    } catch (e) {
      // The read is tried again on the next move; the code's own values are written now.
      console.warn("[social_read] brand read did not finish:", e instanceof Error ? e.message : String(e));
    }
  }
  if (read?.identity && identityMay) {
    fields.brand_identity = read.identity;
    from.brand_identity = "posts";
  }

  // Where the business is, and its time zone.
  const stated = statedInPosts(read?.stated, postTexts);
  const location = resolveSocialLocation({ profileAddresses, postTexts, stated, followers, countries });
  if (location.source && replacesLocation(stored, { source: location.source, website: null })) {
    // A local profile's address names the profile it came from (a Google Business Profile, Yelp or Tripadvisor page).
    const via = location.source === "profile_address" ? (local.find((x) => zoneOf(x.address)?.zone === location.timezone) ?? local[0])?.network ?? null : null;
    fields.location = { ...location, website: null, ...(via ? { via } : {}), read_at: now.toISOString() };
    if (location.timezone && may("timezone") && (location.timezone !== str(client.timezone) || sourceOf(fs, "timezone") !== location.source)) {
      fields.timezone = location.timezone;
      from.timezone = location.source;
    }
  }

  // Regions: the business's country, then each country with 20% or more of followers, else the top one.
  const business = businessCountryOf(stored, profileAddresses, postTexts, stated);
  const regions = regionsFor(business, audience.countries);
  const regionsFrom = regions.some((r) => r !== business) ? "followers" : "posts";
  if (regions.length && may("geo") && (regions.join(",") !== str(client.geo) || sourceOf(fs, "geo") !== regionsFrom)) {
    fields.geo = regions.join(",");
    from.geo = regionsFrom;
  }

  // Languages: each in 25% or more of the posts with text, most used first; the posts outrank the site's language tag.
  const languages = postLanguages(langs).length ? postLanguages(langs) : (read?.languages ?? []).slice(0, 3);
  if (languages.length && may("language") && (languages.join(",") !== str(client.language) || sourceOf(fs, "language") !== "posts")) {
    fields.language = languages.join(",");
    from.language = "posts";
  }

  // The fill, merged: the move's own logo and location win; the page logo
  // only when the move gives none, and the fill's location only when it ranks
  // higher than the move's (on a tie the move's, so the next move does not
  // change it back). The fill's zone goes with the fill's location.
  const filled = new Set<string>();
  if (!fields.logo_url && fill.logoUrl) {
    const url = await storePageLogo(db, client, fill.logoUrl, io);
    if (url) {
      fields.logo_url = url;
      from.logo_url = PAGE_SOURCE;
      filled.add("logo_url");
    }
  }
  if (fill.fields.location ? fillRank < (fields.location ? rankOf(location.source) : 99) : !fields.location) {
    if (fill.fields.location) {
      fields.location = stamped(fill.fields.location);
      filled.add("location");
    }
    delete fields.timezone;
    delete from.timezone;
    if (fill.fields.timezone) {
      fields.timezone = fill.fields.timezone;
      from.timezone = fill.from.timezone;
      filled.add("timezone");
    }
  }

  const written = await writeClientFields(db, client.id, fields as never, "lifecycle", from as never);
  return {
    status: "done",
    result: {
      ...base, moved, version: (Number(prev?.version) || 0) + 1, version_at: now.toISOString(), snapshot, filled: written.written.filter((k) => filled.has(k)),
      posts: evidencePosts(top, posts),
      logo: logo ? { platform: logo.platform, width: logo.width, height: logo.height, hash: logo.hash, url: logoUrl } : null,
      location: location.source ? { source: location.source, timezone: location.timezone, country: location.country, region: location.region, locality: location.locality } : null,
      follower_countries: audience.countries.slice(0, 10), follower_city: followers,
      languages: langs.languages.slice(0, 5), language_posts: langs.total,
      model_read: !!read, written: written.written, kept: written.skipped,
    },
  };
}

// ── What the other steps read of it ────────────────────────────────────────

/** The social_read step's result, once it has one. */
export function socialResult(rows: Map<string, StepRow>): Row | null {
  const r = rows.get("social_read");
  return r?.result && typeof r.result === "object" && (r.result as Row).checked_at ? (r.result as Row) : null;
}

/**
 * The part of a step's inputs key the social evidence gives: its version.
 * The first version is a client's baseline: a step whose client has other
 * evidence (a website, a brief, a strategy document) keys on it only from
 * its first move, so shipping the read rewrites nothing for clients already
 * set up. A client with only its posts keys on every version.
 */
export function socialVersionKey(rows: Map<string, StepRow>, postsOnly: boolean): string {
  const v = Number(socialResult(rows)?.version) || 0;
  return v >= 2 || (postsOnly && v >= 1) ? `|social:${v}` : "";
}

/** The client's top posts' text, for a competitor read that has no homepage to read. */
export function topPostsText(result: Row | null, max = 6000): string {
  const posts = (Array.isArray(result?.posts) ? result!.posts : []) as EvidencePost[];
  return posts.map((p) => `[${p.platform}${p.label ? `, ${p.label}` : ""}] ${p.text}`).join("\n").slice(0, max);
}

/** The followers' countries as markets: the regions rule over the followers alone. */
export function followerMarkets(result: Row | null): string[] {
  const countries = (Array.isArray(result?.follower_countries) ? result!.follower_countries : []) as Array<{ country: string; share: number }>;
  return regionsFor(null, countries);
}
