// supabase/functions/_shared/calendar/bothPages.ts
//
// One post for Facebook and Instagram (Sinéad, December 2026; approved by
// Lital, 29 Dec 2026). Spec: docs/superpowers/specs/2026-12-29-shared-post-and-reference-choice-design.md
//
// calendar_posts.platform is a post's main platform and also_on the other
// one; null on every post that goes out on one platform. This file is the
// one place that says which pages a post goes to, for the app and the
// functions alike. Free of Deno and network imports.

import { isStoryPost } from "../design/story.ts";
import { networkKey } from "../sprout/publishRules.ts";

/** A post as any reader holds it: a calendar row (also_on) or the board's post (_alsoOn). */
export interface PagedPost { platform?: string | null; also_on?: string | null; _alsoOn?: string | null; format?: string | null }

/** The other platform a post can also go to: Facebook for Instagram, Instagram for Facebook, else none. */
export function otherPage(platform: string | null | undefined): "Facebook" | "Instagram" | null {
  const key = networkKey(platform);
  return key === "instagram" ? "Facebook" : key === "facebook" ? "Instagram" : null;
}

/** Whether a post can go to both: a Facebook or Instagram post that is not a Story. */
export const canShare = (post: PagedPost | null | undefined): boolean => !!post && !!otherPage(post.platform) && !isStoryPost(post);

/** The platforms a post goes to, its main one first: two for a shared post, else one; none for a post with no platform. */
export function pagesOf(post: PagedPost | null | undefined): string[] {
  const main = String(post?.platform ?? "").trim();
  if (!main) return [];
  const also = post?.also_on ?? post?._alsoOn;
  return also && canShare(post) && networkKey(also) === networkKey(otherPage(main)) ? [main, otherPage(main)!] : [main];
}

/** "Instagram and Facebook", or the one platform. */
export const pagesWords = (post: PagedPost | null | undefined): string => pagesOf(post).join(" and ");

/** Whether a post goes out on this platform. */
export const isOnPage = (post: PagedPost | null | undefined, platform: string | null | undefined): boolean => pagesOf(post).some((p) => networkKey(p) === networkKey(platform));
