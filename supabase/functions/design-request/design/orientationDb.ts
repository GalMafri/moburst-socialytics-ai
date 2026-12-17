// supabase/functions/design-request/design/orientationDb.ts
//
// The shape a person chose for a LinkedIn carousel or document (17 Dec 2026),
// kept on the post itself: calendar_posts.raw.carousel_orientation. The post
// board spreads raw into the post, so every screen reads it as
// post.carousel_orientation. A post with no row of its own (a report's post)
// keeps nothing, and its designs are made as before unless the request names
// a shape. Nothing here fails a request: a read that fails is no choice.

import { cleanOrientation, type Orientation } from "../../_shared/design/platformSize.ts";

/** The post's chosen shape, or null: none chosen, no calendar row, or a read that failed. */
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function storedOrientation(admin: any, clientId: string, postKey: string): Promise<Orientation | null> {
  try {
    const { data } = await admin.from("calendar_posts").select("raw").eq("client_id", clientId).eq("post_key", postKey).maybeSingle();
    return cleanOrientation(data?.raw?.carousel_orientation);
  } catch {
    return null;
  }
}

/** Keeps the chosen shape beside what the post's raw already holds. A post with no row, or a write that fails, keeps nothing. */
// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function rememberOrientation(admin: any, clientId: string, postKey: string, orientation: Orientation): Promise<void> {
  try {
    const { data } = await admin.from("calendar_posts").select("raw").eq("client_id", clientId).eq("post_key", postKey).maybeSingle();
    if (!data) return;
    const raw = data.raw && typeof data.raw === "object" ? data.raw : {};
    if (raw.carousel_orientation === orientation) return;
    await admin.from("calendar_posts").update({ raw: { ...raw, carousel_orientation: orientation } }).eq("client_id", clientId).eq("post_key", postKey);
  } catch (e) {
    console.error("[carousel-orientation] could not keep the chosen shape on the post:", e instanceof Error ? e.message : e);
  }
}
