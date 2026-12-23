// supabase/functions/schedule-sprout-post/largeFiles.ts
//
// The large files Sprout is still reading, kept between presses. Sprout can
// need longer for a video than one send may wait, so the next press asks
// about the same submission instead of starting over (Sprout keeps one for 24
// hours). Rows live in sprout_large_files, which only this function reads.

import type { KeptSubmissions } from "./sprout/publishing.ts";

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

/** A little under Sprout's 24 hours. */
const KEPT_MS = 23 * 60 * 60 * 1000;

/** Nothing here stops a send: a row that cannot be read or written only means Sprout is handed the file again. */
export function keptSubmissions(db: Db, customerId: string): KeptSubmissions {
  return {
    async find(url) {
      const { data } = await db.from("sprout_large_files").select("submission_id")
        .eq("customer_id", customerId).eq("media_url", url).gt("created_at", new Date(Date.now() - KEPT_MS).toISOString()).maybeSingle();
      return data?.submission_id ? String(data.submission_id) : null;
    },
    async keep(url, submissionId) {
      const { error } = await db.from("sprout_large_files").upsert({ customer_id: customerId, media_url: url, submission_id: submissionId, created_at: new Date().toISOString() }, { onConflict: "customer_id,media_url" });
      if (error) console.error("A large file's submission was not kept:", error.message);
    },
    async drop(url) {
      await db.from("sprout_large_files").delete().eq("customer_id", customerId).eq("media_url", url);
    },
  };
}
