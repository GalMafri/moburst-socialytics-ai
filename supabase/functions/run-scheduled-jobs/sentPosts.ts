// supabase/functions/run-scheduled-jobs/sentPosts.ts
//
// A post sent to Sprout is marked published once the profile published it
// (P61-03, QA 22 Nov 2026: nothing read Sprout back, so a sent post read
// "scheduled" forever). Sprout's API creates drafts only, and its read of a
// publishing post "will always have a delivery_status: PENDING, even if it has
// already been published" (Publishing Post Limitations), so the sweep reads
// each profile's published posts and finds the post by its words.
//
// Every 30 minutes (from the tick's start), for sent posts whose time passed
// in the last 30 days, newest first, within a minute's budget:
//   - one read per profile, newest post first (listRecentPosts), so a post
//     just published is never the one a page limit leaves out; a profile whose
//     read fails is skipped and tried next sweep;
//   - a pair counts when the published post came after the draft was made and
//     most of each one's words are in the other (links left out);
//   - each published post goes to the sent post whose time is nearest, and is
//     kept on its row (published_post), so no later sweep gives it to another;
//   - a post never found stays as it is.

import type { SproutPost } from "../_shared/sprout/posts.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export const SENT_SWEEP_MINUTES = 30;
export const sentSweepDue = (at: Date): boolean => at.getUTCMinutes() % SENT_SWEEP_MINUTES === 0;
/** How far back a sent post's time may be for it to be looked for. */
export const LOOK_BACK_DAYS = 30;
/** A post is looked for once its time is this far behind. */
const AFTER_MS = 10 * 60_000;
/** The sweep stops reading new profiles after this long; the rest wait for the next sweep. */
export const SWEEP_BUDGET_MS = 60_000;
const SAME_SMALL = 0.8, SAME_BIG = 0.6;
const LOOKED_FOR = ["scheduled", "sent_now", "unconfirmed"];

function wordsOf(text: string): string[] {
  return String(text ?? "").normalize("NFKC").toLowerCase().replace(/https?:\/\/\S+/g, " ").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3);
}

/** Whether two posts are the same post: most of each one's words are in the other, or, for a short post, the same words. */
export function sameText(a: string, b: string): boolean {
  const x = new Set(wordsOf(a)), y = new Set(wordsOf(b));
  if (!x.size || !y.size) return false;
  const [small, big] = x.size <= y.size ? [x, y] : [y, x];
  const shared = [...small].filter((w) => big.has(w)).length;
  if (small.size < 3) return shared === small.size && small.size === big.size;
  return shared / small.size >= SAME_SMALL && shared / big.size >= SAME_BIG;
}

/** A published post's lasting key: its link, else its profile and time. */
export const postKey = (p: SproutPost): string => p.perma_link || `${p.profile_id}@${p.created_time}`;

export interface SentDeps {
  now(): Date;
  /** One profile's published posts in the window, newest first (listRecentPosts). */
  listPosts(sproutProfileIds: string[], o: { since: Date; until: Date; customerId?: string }): Promise<SproutPost[]>;
}

interface SentRow { id: string; client_id: string; profile_id: string | null; post_content: string | null; scheduled_time: string; created_at: string }

export async function settleSentPosts(db: Db, deps: SentDeps): Promise<{ checked: number; published: string[]; skipped: string[] }> {
  const now = deps.now();
  const start = now.getTime();
  const windowStart = new Date(start - LOOK_BACK_DAYS * 86_400_000).toISOString();
  const { data, error } = await db.from("scheduled_posts").select("id, client_id, profile_id, post_content, scheduled_time, created_at, status")
    .in("status", LOOKED_FOR).lte("scheduled_time", new Date(start - AFTER_MS).toISOString())
    .gte("scheduled_time", windowStart).order("scheduled_time", { ascending: false }).limit(100);
  if (error) throw new Error(`Could not read the posts sent to Sprout: ${error.message}`);
  const rows = ((data ?? []) as SentRow[]).filter((r) => r.profile_id && String(r.post_content ?? "").trim());
  if (!rows.length) return { checked: 0, published: [], skipped: [] };

  const { data: profiles, error: pErr } = await db.from("sprout_profiles").select("id, sprout_profile_id").in("id", [...new Set(rows.map((r) => r.profile_id))]);
  if (pErr) throw new Error(`Could not read the sent posts' profiles: ${pErr.message}`);
  const sproutId = new Map(((profiles ?? []) as Array<{ id: string; sprout_profile_id: number | string }>).map((p) => [p.id, String(p.sprout_profile_id)]));
  const { data: clients, error: cErr } = await db.from("clients").select("id, sprout_customer_id").in("id", [...new Set(rows.map((r) => r.client_id))]);
  if (cErr) throw new Error(`Could not read the sent posts' clients: ${cErr.message}`);
  const customerOf = new Map(((clients ?? []) as Array<{ id: string; sprout_customer_id: string | null }>).map((c) => [c.id, c.sprout_customer_id ?? ""]));
  // Published posts already given to a sent post, never given again.
  const { data: taken, error: tErr } = await db.from("scheduled_posts").select("published_post").eq("status", "published").gte("scheduled_time", windowStart);
  if (tErr) throw new Error(`Could not read the posts already marked published: ${tErr.message}`);
  const used = new Set(((taken ?? []) as Array<{ published_post: string | null }>).map((t) => t.published_post).filter(Boolean));

  // One read per profile (and its customer).
  const byProfile = new Map<string, { sprout: string; customer: string; rows: SentRow[] }>();
  for (const r of rows) {
    const sprout = sproutId.get(String(r.profile_id));
    if (!sprout) continue;
    const customer = customerOf.get(r.client_id) ?? "";
    const key = `${customer}|${sprout}`;
    const group = byProfile.get(key) ?? { sprout, customer, rows: [] };
    group.rows.push(r);
    byProfile.set(key, group);
  }

  const published: string[] = [], skipped: string[] = [];
  for (const group of byProfile.values()) {
    if (deps.now().getTime() - start > SWEEP_BUDGET_MS) { skipped.push(group.sprout); continue; }
    let posts: SproutPost[];
    try {
      const since = new Date(Math.min(...group.rows.map((r) => Date.parse(r.created_at))) - 3_600_000);
      posts = await deps.listPosts([group.sprout], { since, until: now, ...(group.customer ? { customerId: group.customer } : {}) });
    } catch (e) {
      console.warn(`[sent posts] profile ${group.sprout} not read this time:`, e instanceof Error ? e.message : String(e));
      skipped.push(group.sprout);
      continue;
    }
    // Every pair that may be the same post, nearest in time first; each post and each sent post taken once.
    const pairs: Array<{ row: SentRow; post: SproutPost; gap: number }> = [];
    for (const post of posts) {
      if (post.profile_id !== group.sprout || used.has(postKey(post))) continue;
      const at = Date.parse(post.created_time ?? "");
      if (!Number.isFinite(at)) continue;
      for (const row of group.rows) {
        if (at < Date.parse(row.created_at) - 5 * 60_000 || !sameText(String(row.post_content), post.text)) continue;
        pairs.push({ row, post, gap: Math.abs(at - Date.parse(row.scheduled_time)) });
      }
    }
    pairs.sort((a, b) => a.gap - b.gap);
    const done = new Set<string>();
    for (const { row, post } of pairs) {
      if (done.has(row.id) || used.has(postKey(post))) continue;
      const { error: uErr } = await db.from("scheduled_posts")
        .update({ status: "published", published_post: postKey(post), published_at: post.created_time })
        .eq("id", row.id).in("status", LOOKED_FOR);
      if (uErr) throw new Error(`Could not mark a sent post published: ${uErr.message}`);
      done.add(row.id);
      used.add(postKey(post));
      published.push(row.id);
    }
  }
  return { checked: rows.length, published, skipped };
}
