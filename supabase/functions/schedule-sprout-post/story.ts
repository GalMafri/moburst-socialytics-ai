// supabase/functions/schedule-sprout-post/story.ts
//
// What the calendar holds for the post being sent. Its format decides two
// things: a LinkedIn carousel goes as one PDF (_shared/sprout/publishRules.ts,
// sentAsPdf), and a Story is posted by hand: Sprout's Publishing API cannot create one
// (_shared/sprout/publishRules.ts). This function refuses it by the format the
// calendar holds for the post, read by its key, so a request that leaves the
// format out, or says another, never sends a Story as a feed post.

import { isStoryPost } from "../_shared/design/story.ts";
import { networkKey, STORY_NOT_SCHEDULABLE } from "../_shared/sprout/publishRules.ts";
import { pagesOf } from "../_shared/calendar/bothPages.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export interface StoredPost { format: string | null; platform: string | null; also_on?: string | null }

/** The calendar's own platforms and format for this post; null when the calendar doesn't hold it. */
export async function storedPost(db: Db, clientId: string, postKey: string | null | undefined): Promise<StoredPost | null> {
  if (!postKey) return null;
  const { data: post, error } = await db.from("calendar_posts").select("format, platform, also_on").eq("client_id", clientId).eq("post_key", postKey).maybeSingle();
  if (error) throw new Error("Could not read the calendar post.");
  return post ?? null;
}

/** Why this calendar post can't be scheduled because it is a Story, or null. */
export function storyProblem(post: { format: string | null; platform: string | null } | null): string | null {
  return post && isStoryPost(post) ? STORY_NOT_SCHEDULABLE : null;
}

/**
 * The platform a send is recorded under. A shared post (Facebook and
 * Instagram) has a send for each page, and the page's own network names it,
 * so every screen can tell them apart; any other post keeps the platform the
 * request names.
 */
export function sentPlatform(post: StoredPost | null, network: string | null | undefined, asked: string | null): string | null {
  const pages = pagesOf(post);
  return pages.length > 1 ? pages.find((p) => networkKey(p) === networkKey(network)) ?? asked : asked;
}

/**
 * Why this page cannot take the post, or null. A shared post goes to Facebook and Instagram only. A send asked for as
 * one page of a shared post (`sharedPage`) is refused once the post no longer goes to that page.
 */
export function pageProblem(post: StoredPost | null, network: string | null | undefined, sharedPage = false): string | null {
  const pages = pagesOf(post);
  if ((pages.length < 2 && !sharedPage) || !pages.length || !network) return null;
  return pages.some((p) => networkKey(p) === networkKey(network)) ? null : `This post is for ${pages.join(" and ")}.`;
}
