// supabase/functions/_shared/competitive/reportPictures.ts
//
// The pictures of a new report's posts, copied into our storage the moment the
// report is made. The networks' own picture links stop working within days, and
// they were copied only when somebody first opened the report: a report opened
// three weeks later had lost them (QA 30 Dec 2026, 11 of 36 on one report).
// The copy is post-preview's; this only says which posts, in its size of call.

import type { CallResult } from "../invoke.ts";

/** What post-preview takes in one call (its MAX_PER_CALL). */
const PER_CALL = 40;

// deno-lint-ignore no-explicit-any
type Any = any;
export interface PostPicture { url: string; image: string | null; media_type: string | null }

/** Every post a competitive report shows, once: each company's top posts, overall and per network. */
export function postsShown(reportData: unknown): PostPicture[] {
  const out = new Map<string, PostPicture>();
  for (const c of ((reportData as Any)?.aggregates?.companies ?? []) as Any[]) {
    for (const b of [c, ...Object.values(c?.by_channel ?? {})] as Any[]) {
      for (const p of (Array.isArray(b?.top_posts) ? b.top_posts : []) as Any[]) {
        if (typeof p?.url === "string" && p.url && !out.has(p.url)) out.set(p.url, { url: p.url, image: p.image ?? null, media_type: p.media_type ?? null });
      }
    }
  }
  return [...out.values()];
}

/** Asks for the copies. The report is already written, so nothing here can stop it: what is not copied is tried again when it is opened. */
export async function copyPictures(posts: PostPicture[], call: (body: unknown) => Promise<CallResult>): Promise<void> {
  for (let i = 0; i < posts.length; i += PER_CALL) {
    const res = await call({ posts: posts.slice(i, i + PER_CALL) });
    if (!res.ok) console.warn(`[report pictures] ${res.status}: ${res.text.slice(0, 200)}`);
  }
}
