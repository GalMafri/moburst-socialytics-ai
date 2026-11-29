// supabase/functions/thought-leadership/reader.ts
//
// A person's public LinkedIn posts with harvestapi/linkedin-profile-posts
// (output fields as the actor's store page documents them, read 29 Nov 2026).
// A pure mapping file: which actor, its input and how its answer is read. No
// network, no database, nothing imported. Only the person's own posts count:
// reposts and other authors' posts are dropped.

// deno-lint-ignore no-explicit-any
type Any = any;

export const POSTS_ACTOR = { id: "A3cAPGpwBEG8RJwse", name: "harvestapi/linkedin-profile-posts", timeoutSecs: 600, memoryMbytes: 512 };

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

/** The profile slug in a person's address, lowercased and decoded, or null when the value is not one. */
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

/** The address of a person's profile, with a non-Latin slug percent-encoded. */
export const profileUrl = (slug: string): string => `https://www.linkedin.com/in/${encodeURIComponent(slug)}`;

export const postsInput = (slug: string, since: string, max: number) => ({
  targetUrls: [profileUrl(slug)], maxPosts: max, postedLimitDate: since, includeReposts: false, scrapeReactions: false, scrapeComments: false,
});

/** LinkedIn's media hosts (licdn.com and its subdomains), https only. */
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

export function personPosts(items: unknown, slug: string): { posts: PersonPost[]; author: { name: string | null; headline: string | null } } {
  const posts: PersonPost[] = [];
  const author = { name: null as string | null, headline: null as string | null };
  const wanted = str(slug).toLowerCase();
  if (!Array.isArray(items)) return { posts, author };
  for (const r of items as Any[]) {
    if (!r || typeof r !== "object" || r.error || r.type !== "post") continue;
    if (r.repost || r.repostedBy || /reposted this/i.test(str(obj(r.header).text))) continue;
    const a = obj(r.author);
    const who = str(a.publicIdentifier).toLowerCase() || slugOf(str(a.linkedinUrl)) || "";
    if (who !== wanted) continue;
    const at = iso(obj(r.postedAt).date ?? obj(r.postedAt).timestamp);
    const link = str(r.linkedinUrl);
    const key = str(r.id) || link;
    if (!at || !key) continue;
    if (!author.name) author.name = str(a.name) || null;
    if (!author.headline) author.headline = str(a.info) || null;
    const imageUrls = (Array.isArray(r.postImages) ? r.postImages : []).map((i: Any) => str(obj(i).url)).filter(Boolean);
    const e = obj(r.engagement);
    posts.push({
      key, publishedAt: at, url: /^https:\/\/(?:www\.)?linkedin\.com\//.test(link) ? link : null, text: str(r.content),
      format: r.document ? "carousel" : r.postVideo ? "video" : r.article ? "article" : imageUrls.length ? "image" : "text",
      imageUrls, reactions: reactionsOf(e), comments: count(e.comments), reposts: count(e.shares),
    });
  }
  return { posts, author };
}
