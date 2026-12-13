// supabase/functions/_shared/satellite/wordpress.ts
//
// Reads an article's body and featured image from a Satellite site's public WordPress.
// Every request goes through fetchPublic, so a site address that points somewhere private is refused.

import { fetchPublic } from "../net/safeUrl.ts";

type Fetch = typeof fetch;

export interface WpArticle { excerpt: string; text: string; featuredMediaId: number | null }

const TEXT_LIMIT = 4000;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " ", hellip: "…" };

/** Rendered HTML as plain text: tags removed, entities decoded, whitespace collapsed. */
function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeChar(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, n) => NAMED[n.toLowerCase()] ?? m)
    .replace(/\s+/g, " ")
    .trim();
}

function safeChar(code: number): string {
  try { return String.fromCodePoint(code); } catch { return " "; }
}

async function getJson(url: string, f: Fetch): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetchPublic(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(10000) }, f);
    if (!res.ok) { await res.body?.cancel(); return null; }
    const body = await res.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const rendered = (v: unknown): string => htmlToText(String((v as { rendered?: unknown } | undefined)?.rendered ?? ""));

export async function readWpPost(domain: string, wpPostId: number, f: Fetch = fetch): Promise<WpArticle | null> {
  const post = await getJson(`https://${domain}/wp-json/wp/v2/posts/${wpPostId}?_fields=id,link,title,excerpt,featured_media,content`, f);
  if (!post) return null;
  const media = Number(post.featured_media);
  return {
    excerpt: rendered(post.excerpt),
    text: rendered(post.content).slice(0, TEXT_LIMIT),
    featuredMediaId: Number.isFinite(media) && media > 0 ? media : null,
  };
}

export async function featuredImageUrl(domain: string, mediaId: number, f: Fetch = fetch): Promise<string | null> {
  const media = await getJson(`https://${domain}/wp-json/wp/v2/media/${mediaId}?_fields=source_url,mime_type`, f);
  const url = media?.source_url;
  return typeof url === "string" && url ? url : null;
}

/**
 * A WordPress upload's full-size original, when the address is one of its resized copies: WordPress keeps
 * "logo.png" and writes "logo-300x300.png" beside it, and a theme's icon links name the copy. Null for any
 * other address. The original may still be missing (a site can delete it), so a caller falls back to the copy.
 */
export function wpOriginalUpload(url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (!u.pathname.includes("/wp-content/uploads/")) return null;
  const m = u.pathname.match(/^(.*)-\d{1,5}x\d{1,5}(\.(?:png|jpe?g|gif|webp))$/i);
  if (!m) return null;
  u.pathname = m[1] + m[2];
  u.search = "";
  u.hash = "";
  return u.toString();
}
