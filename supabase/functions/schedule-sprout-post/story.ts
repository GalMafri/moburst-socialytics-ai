// supabase/functions/schedule-sprout-post/story.ts
//
// What the calendar holds for the post being sent. Its format decides two
// things: a LinkedIn carousel goes as one PDF (_shared/sprout/publishRules.ts,
// sentAsPdf), and a Story is posted by hand: Sprout's Publishing API cannot create one
// (_shared/sprout/publishRules.ts). This function refuses it by the format the
// calendar holds for the post, read by its key, so a request that leaves the
// format out, or says another, never sends a Story as a feed post.

import { isStoryPost } from "../_shared/design/story.ts";
import { STORY_NOT_SCHEDULABLE } from "../_shared/sprout/publishRules.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

/** The calendar's own platform and format for this post; null when the calendar doesn't hold it. */
export async function storedPost(db: Db, clientId: string, postKey: string | null | undefined): Promise<{ format: string | null; platform: string | null } | null> {
  if (!postKey) return null;
  const { data: post, error } = await db.from("calendar_posts").select("format, platform").eq("client_id", clientId).eq("post_key", postKey).maybeSingle();
  if (error) throw new Error("Could not read the calendar post.");
  return post ?? null;
}

/** Why this calendar post can't be scheduled because it is a Story, or null. */
export function storyProblem(post: { format: string | null; platform: string | null } | null): string | null {
  return post && isStoryPost(post) ? STORY_NOT_SCHEDULABLE : null;
}
