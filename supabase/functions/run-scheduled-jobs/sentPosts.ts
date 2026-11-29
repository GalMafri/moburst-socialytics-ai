// supabase/functions/run-scheduled-jobs/sentPosts.ts
//
// A post sent to Sprout is marked published once the profile published it
// (P61-03, QA 22 Nov 2026: nothing read Sprout back, so a sent post read
// "scheduled" forever). Sprout's API creates drafts only, and its read of a
// publishing post "will always have a delivery_status: PENDING, even if it has
// already been published" (Publishing Post Limitations), so the sweep reads
// the profile's published posts (the same Post Analytics read the reports use)
// and finds the post by its words: most of its words, with links left out, so
// a link or a moved hashtag added in Sprout still matches. Every 30 minutes,
// for posts whose time passed in the last 30 days. One published
// post marks one sent post. A post never found stays as it is.

import type { SproutPost } from "../_shared/sprout/posts.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export const SENT_SWEEP_MINUTES = 30;
export const sentSweepDue = (now: Date): boolean => now.getUTCMinutes() % SENT_SWEEP_MINUTES === 0;
/** How far back a sent post's time may be for it to be looked for. */
export const LOOK_BACK_DAYS = 30;
/** A post is looked for once its time is this far behind. */
const AFTER_MS = 10 * 60_000;
/** The share of the shorter post's words the other must hold. */
const SAME_WORDS = 0.8;

function wordsOf(text: string): string[] {
  return String(text ?? "").toLowerCase().replace(/https?:\/\/\S+/g, " ").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3);
}

/** Whether two posts are the same post: most of the shorter one's words are in the other, or, for a short post, the same words. */
export function sameText(a: string, b: string): boolean {
  const x = new Set(wordsOf(a)), y = new Set(wordsOf(b));
  if (!x.size || !y.size) return false;
  const [small, big] = x.size <= y.size ? [x, y] : [y, x];
  if (small.size < 3) return small.size === big.size && [...small].every((w) => big.has(w));
  return [...small].filter((w) => big.has(w)).length / small.size >= SAME_WORDS;
}

export interface SentDeps {
  now(): Date;
  /** The profiles' published posts in the window (listBrandPosts). */
  listPosts(sproutProfileIds: string[], o: { since: Date; until: Date; customerId?: string }): Promise<SproutPost[]>;
}

interface SentRow { id: string; client_id: string; profile_id: string | null; post_content: string | null; scheduled_time: string; created_at: string }

export async function settleSentPosts(db: Db, deps: SentDeps): Promise<{ checked: number; published: string[] }> {
  const now = deps.now();
  const { data, error } = await db.from("scheduled_posts").select("id, client_id, profile_id, post_content, scheduled_time, created_at, status")
    .in("status", ["scheduled", "sent_now"]).lte("scheduled_time", new Date(now.getTime() - AFTER_MS).toISOString())
    .gte("scheduled_time", new Date(now.getTime() - LOOK_BACK_DAYS * 86_400_000).toISOString()).limit(100);
  if (error) throw new Error(`Could not read the posts sent to Sprout: ${error.message}`);
  const rows = ((data ?? []) as SentRow[]).filter((r) => r.profile_id && r.post_content);
  if (!rows.length) return { checked: 0, published: [] };

  const { data: profiles, error: pErr } = await db.from("sprout_profiles").select("id, sprout_profile_id").in("id", [...new Set(rows.map((r) => r.profile_id))]);
  if (pErr) throw new Error(`Could not read the sent posts' profiles: ${pErr.message}`);
  const sproutId = new Map(((profiles ?? []) as Array<{ id: string; sprout_profile_id: number | string }>).map((p) => [p.id, String(p.sprout_profile_id)]));
  const { data: clients, error: cErr } = await db.from("clients").select("id, sprout_customer_id").in("id", [...new Set(rows.map((r) => r.client_id))]);
  if (cErr) throw new Error(`Could not read the sent posts' clients: ${cErr.message}`);
  const customerOf = new Map(((clients ?? []) as Array<{ id: string; sprout_customer_id: string | null }>).map((c) => [c.id, c.sprout_customer_id ?? ""]));

  // One read per Sprout customer, for all its profiles and the oldest post's window.
  const byCustomer = new Map<string, SentRow[]>();
  for (const r of rows) {
    if (!sproutId.has(String(r.profile_id))) continue;
    const key = customerOf.get(r.client_id) ?? "";
    byCustomer.set(key, [...(byCustomer.get(key) ?? []), r]);
  }
  const published: string[] = [];
  for (const [customer, list] of byCustomer) {
    const since = new Date(Math.min(...list.map((r) => Date.parse(r.created_at))) - 3_600_000);
    const posts = await deps.listPosts([...new Set(list.map((r) => sproutId.get(String(r.profile_id))!))], { since, until: now, ...(customer ? { customerId: customer } : {}) });
    const used = new Set<SproutPost>();
    const ordered = [...list].sort((a, b) => a.scheduled_time.localeCompare(b.scheduled_time) || a.created_at.localeCompare(b.created_at));
    for (const r of ordered) {
      const after = Date.parse(r.created_at) - 5 * 60_000;
      const match = posts
        .filter((p) => !used.has(p) && p.profile_id === sproutId.get(String(r.profile_id)) && Date.parse(p.created_time ?? "") >= after && sameText(String(r.post_content), p.text))
        .sort((a, b) => String(a.created_time).localeCompare(String(b.created_time)))[0];
      if (!match) continue;
      used.add(match);
      const { error: uErr } = await db.from("scheduled_posts").update({ status: "published" }).eq("id", r.id).in("status", ["scheduled", "sent_now"]);
      if (uErr) throw new Error(`Could not mark a sent post published: ${uErr.message}`);
      published.push(r.id);
    }
  }
  return { checked: rows.length, published };
}
