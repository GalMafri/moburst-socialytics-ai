// Copy of thought-leadership/reader.ts; edit the source and run scripts/tl-copy-shared.mjs
// The harvestapi/linkedin-profile-posts and harvestapi/linkedin-profile-scraper inputs and output mapping; no network.

// deno-lint-ignore no-explicit-any
type Any = any;

export const POSTS_ACTOR = { id: "A3cAPGpwBEG8RJwse", name: "harvestapi/linkedin-profile-posts", timeoutSecs: 600, memoryMbytes: 512 };
/** The person's profile (photo, About, current title), $4 per 1,000 profiles. The posts reader often gives no avatar (3 Dec 2026). */
export const PROFILE_ACTOR = { id: "LpVuK3Zozwuipa5bp", name: "harvestapi/linkedin-profile-scraper", timeoutSecs: 300, memoryMbytes: 256 };

export type PostFormat = "text" | "image" | "carousel" | "video" | "link" | "article";

export interface PersonPost {
  key: string;
  publishedAt: string;
  url: string | null;
  text: string;
  format: PostFormat;
  imageUrls: string[];
  reactions: number | null;
  comments: number | null;
  reposts: number | null;
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const obj = (v: unknown): Any => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
const count = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};
const iso = (v: unknown): string | null => {
  if (v === null || v === undefined || v === "") return null;
  const d = typeof v === "number" ? new Date(v < 1e12 ? v * 1000 : v) : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

export function slugOf(url: string): string | null {
  let u: URL;
  try {
    u = new URL(str(url));
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (!/^(?:www\.|[a-z]{2,3}\.)?linkedin\.com$/i.test(u.hostname)) return null;
  const m = u.pathname.match(/^\/in\/([^/]+)\/?$/i);
  if (!m) return null;
  let slug: string;
  try {
    slug = decodeURIComponent(m[1]);
  } catch {
    return null;
  }
  slug = slug.trim().toLowerCase();
  return slug && !/[\s/?#]/.test(slug) ? slug : null;
}

export const profileUrl = (slug: string): string => `https://www.linkedin.com/in/${encodeURIComponent(slug)}`;

/** A LinkedIn company page (8 Dec 2026): its slug from /company/<slug>, with anything after it (/posts, a query). */
export function pageSlugOf(url: string): string | null {
  let u: URL;
  try {
    u = new URL(str(url));
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (!/^(?:www\.|[a-z]{2,3}\.)?linkedin\.com$/i.test(u.hostname)) return null;
  const m = u.pathname.match(/^\/company\/([^/]+)(?:\/.*)?$/i);
  if (!m) return null;
  let slug: string;
  try {
    slug = decodeURIComponent(m[1]);
  } catch {
    return null;
  }
  slug = slug.trim().toLowerCase();
  return slug && !/[\s/?#]/.test(slug) ? slug : null;
}

export const pageUrl = (slug: string): string => `https://www.linkedin.com/company/${encodeURIComponent(slug)}`;

/** A company page's posts: the actor the social reports already run (_shared/pipelines/linkedin/sources.ts). */
export const PAGE_POSTS_ACTOR = { id: "WI0tj4Ieb5Kq458gB", name: "harvestapi/linkedin-company-posts", timeoutSecs: 600, memoryMbytes: 512 };

export const pagePostsInput = (slug: string, since: string, max: number) => ({
  targetUrls: [pageUrl(slug)], maxPosts: max, postedLimitDate: since, includeReposts: false, includeQuotePosts: true, scrapeReactions: false, scrapeComments: false,
});

/** A photo set by hand with Change photo (a LinkedIn photo may be shown to signed-in members only); a read never replaces it. */
export const uploadedPhotoPath = (clientId: string, personId: string, ext: string, at: Date): string => `${clientId}/people/${personId}/photo-uploaded-${at.getTime()}.${ext}`;
export const isUploadedPhoto = (path: string | null | undefined): boolean => !!path && /\/photo-uploaded-[^/]+$/.test(path);

// Quote posts (a reshare with the person's own words) are theirs; bare reposts are not. Same inputs as the company
// readers (social-read/readers/linkedin.ts). Quote posts count toward maxPosts, so the cost per read is unchanged.
export const postsInput = (slug: string, since: string, max: number) => ({
  targetUrls: [profileUrl(slug)], maxPosts: max, postedLimitDate: since, includeReposts: false, includeQuotePosts: true, scrapeReactions: false, scrapeComments: false,
});

export function isLinkedInMediaUrl(url: string): boolean {
  try {
    const u = new URL(str(url));
    return u.protocol === "https:" && (u.hostname === "licdn.com" || u.hostname.endsWith(".licdn.com"));
  } catch {
    return false;
  }
}

const reactionsOf = (e: Any): number | null => {
  const likes = count(e.likes);
  if (likes !== null) return likes;
  if (!Array.isArray(e.reactions)) return null;
  let sum = 0;
  let any = false;
  for (const r of e.reactions) {
    const n = count(obj(r).count);
    if (n !== null) {
      sum += n;
      any = true;
    }
  }
  return any ? sum : null;
};

const decoded = (v: string): string => {
  try {
    return decodeURIComponent(v).toLowerCase();
  } catch {
    return v.toLowerCase();
  }
};

// A bare repost: LinkedIn's "reposted this" header, or the reposter named on someone else's post.
const bareRepost = (r: Any): boolean => !!r.repostedBy || /reposted this/i.test(str(obj(r.header).text));

// A quote post: the person's own item, the reshared post as an object in `repost`, and words of their own on top.
const quotePost = (r: Any, mine: boolean): boolean => {
  const own = str(r.content);
  return mine && !!own && Object.keys(obj(r.repost)).length > 0 && own !== str(obj(r.repost).content);
};

// others: posts by someone else (reshares never count). A quote post (the person's words over a reshared post in
// `repost`) is the person's post, with their words only; a reshare with no words of their own is skipped.
export function personPosts(items: unknown, slug: string, kind: "person" | "page" = "person"): { posts: PersonPost[]; author: { name: string | null; headline: string | null; photo: string | null }; others: number } {
  const posts: PersonPost[] = [];
  const author = { name: null as string | null, headline: null as string | null, photo: null as string | null };
  const wanted = str(slug).toLowerCase();
  let others = 0;
  if (!Array.isArray(items)) return { posts, author, others };
  for (const r of items as Any[]) {
    if (!r || typeof r !== "object" || r.error || r.type !== "post") continue;
    if (bareRepost(r)) continue;
    const a = obj(r.author);
    const ids = kind === "page" ? [pageSlugOf(str(a.linkedinUrl)) ?? ""].filter(Boolean) : [decoded(str(a.publicIdentifier)), slugOf(str(a.linkedinUrl)) ?? ""].filter(Boolean);
    if (r.repost && !quotePost(r, ids.includes(wanted))) continue;
    if (!ids.includes(wanted)) {
      if (ids.length) others++;
      continue;
    }
    const at = iso(obj(r.postedAt).date ?? obj(r.postedAt).timestamp);
    const link = str(r.linkedinUrl);
    const key = str(r.id) || link;
    if (!at || !key) continue;
    if (!author.name) author.name = str(a.name) || null;
    if (!author.headline && kind === "person") author.headline = str(a.info) || null;
    // The profile photo, only from LinkedIn's own media host. Its address expires: the read keeps a copy.
    if (!author.photo && isLinkedInMediaUrl(str(obj(a.avatar).url))) author.photo = str(obj(a.avatar).url);
    const imageUrls = (Array.isArray(r.postImages) ? r.postImages : []).map((i: Any) => str(obj(i).url)).filter(Boolean);
    const e = obj(r.engagement);
    posts.push({
      key, publishedAt: at, url: /^https:\/\/(?:www\.)?linkedin\.com\//.test(link) ? link : null, text: str(r.content),
      format: r.document ? "carousel" : r.postVideo ? "video" : r.article ? "article" : imageUrls.length ? "image" : "text",
      imageUrls, reactions: reactionsOf(e), comments: count(e.comments), reposts: count(e.shares),
    });
  }
  return { posts, author, others };
}

export const profileInput = (slug: string) => ({ profileScraperMode: "Profile details no email ($4 per 1k)", queries: [profileUrl(slug)] });

export interface PersonProfile { photo: string | null; about: string | null; headline: string | null; title: string | null }

/** The person's own profile from the profile reader's answer; null when it holds no profile of theirs. */
export function personProfile(items: unknown, slug: string): PersonProfile | null {
  const wanted = str(slug).toLowerCase();
  if (!Array.isArray(items)) return null;
  for (const r of items as Any[]) {
    if (!r || typeof r !== "object" || r.error) continue;
    const ids = [decoded(str(r.publicIdentifier)), slugOf(str(r.linkedinUrl)) ?? ""].filter(Boolean);
    if (!ids.includes(wanted)) continue;
    const photo = str(r.photo) || str(obj(r.profilePicture).url);
    const current = Array.isArray(r.currentPosition) && r.currentPosition.length > 0;
    const first = Array.isArray(r.experience) ? obj(r.experience[0]) : {};
    return {
      photo: isLinkedInMediaUrl(photo) ? photo : null,
      about: str(r.about).slice(0, 2600) || null,
      headline: str(r.headline) || null,
      title: current ? str(first.position).slice(0, 120) || null : null,
    };
  }
  return null;
}
