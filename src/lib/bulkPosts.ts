/**
 * Planning several posts around one theme (New post, several at once, 17 Dec
 * 2026). The pure parts: how many, which day and platform each gets, what each
 * is asked, and the calendar row each becomes. The posts are written by the
 * same writer a single new post uses (generate-ad-hoc-post); a post with
 * pasted copy never goes to it and keeps its words exactly.
 */

import { addDays } from "@/lib/calendarPosts";
import { commonPostingTime } from "@/lib/calendarDate";

/**
 * The most posts planned at once. Each one without copy is a paid writing, and
 * each later gets its own design; twelve is two working weeks of a daily post
 * and still a set a person can read through and check on one screen.
 */
export const MAX_BULK_POSTS = 12;
/** Most design references one set carries (the planner is shown each of them). */
export const MAX_REFERENCES = 6;
/** The largest picture a reference can be (the design planner's own limit is 5 MB a picture). */
export const MAX_REFERENCE_BYTES = 5 * 1024 * 1024;
/** The largest video a reference picture is taken from. */
export const MAX_REFERENCE_VIDEO_BYTES = 200 * 1024 * 1024;

export const clampCount = (n: number): number => (Number.isFinite(n) ? Math.min(MAX_BULK_POSTS, Math.max(1, Math.floor(n))) : 1);

/** One post of the set as the form holds it. time is null until someone types one, so the platform's usual time shows. */
export interface BulkRow { key: string; date: string; platform: string; format: string; copy: string; time: string | null }

let counter = 0;
const nextKey = () => `bulk-${Date.now().toString(36)}-${counter++}`;

/**
 * The set's rows for `count` posts: the ones already there are kept as typed, new ones follow one a day after the
 * last, taking the client's platforms in turn.
 */
export function bulkRows(count: number, ctx: { startDate: string; platforms: string[] }, existing: BulkRow[] = []): BulkRow[] {
  const n = clampCount(count);
  const rows = existing.slice(0, n);
  while (rows.length < n) {
    const i = rows.length;
    rows.push({
      key: nextKey(),
      date: i === 0 ? ctx.startDate : addDays(rows[i - 1].date || ctx.startDate, 1),
      platform: ctx.platforms.length ? ctx.platforms[i % ctx.platforms.length] : "",
      format: "auto",
      copy: "",
      time: null,
    });
  }
  return rows;
}

const ANGLES = [
  "the announcement itself: what it is and why it matters now",
  "the problem it solves for the audience",
  "how it works, with one concrete detail",
  "a proof point, an example or a result",
  "a common question or misunderstanding it answers",
  "the people or the thinking behind it",
  "a clear invitation to act",
];

/**
 * What the writer is asked for one post of the set. The first line is the theme as typed; the rest gives the post its
 * place in the set and its own angle, so the posts do not repeat each other.
 */
export function topicFor(theme: string, index: number, total: number): string {
  const t = theme.trim();
  if (total <= 1) return t;
  return `${t}\n\nThis is post ${index + 1} of ${total} on this theme. Angle for this post: ${ANGLES[index % ANGLES.length]}. Each post stands on its own and does not repeat the others in the set.`;
}

/** The time each platform's planned posts use most, and the time all of them use. */
export function timesByPlatform(rows: Array<{ platform?: string | null; posting_time?: string | null }>): { byPlatform: Record<string, string>; overall: string | null } {
  const groups = new Map<string, Array<string | null | undefined>>();
  for (const r of rows) {
    const key = String(r.platform ?? "").trim().toLowerCase();
    if (key) groups.set(key, [...(groups.get(key) ?? []), r.posting_time]);
  }
  const byPlatform: Record<string, string> = {};
  for (const [k, times] of groups) {
    const t = commonPostingTime(times);
    if (t) byPlatform[k] = t;
  }
  return { byPlatform, overall: commonPostingTime(rows.map((r) => r.posting_time)) };
}

type FileLike = { name: string; type: string; size: number };

/** Why a file cannot be a design reference, in plain words; null when it can. */
export function referenceProblem(file: FileLike): string | null {
  const isVideo = /^video\//i.test(file.type);
  if (!isVideo && !/^image\/(png|jpe?g|webp)$/i.test(file.type)) return `${file.name} is not a picture or a video.`;
  if (isVideo) return file.size > MAX_REFERENCE_VIDEO_BYTES ? `${file.name} is over 200 MB. Use a shorter clip.` : null;
  return file.size > MAX_REFERENCE_BYTES ? `${file.name} is over 5 MB. Use a smaller picture.` : null;
}

/** Where a reference is kept: the design references folder, under the client, one folder for the set. The same file always lands on the same path. */
export function referencePath(clientId: string, setId: string, file: { name: string; size: number; lastModified: number }): string {
  const name = file.name.replace(/[^a-zA-Z0-9._-]/g, "-");
  return `${clientId}/post-references/${setId}/${file.lastModified}-${file.size}-${name}`;
}

/** The calendar row one post of the set becomes. `written` is what the writer returned, or null for a post with pasted copy. */
export function calendarRowOf(a: {
  id: string; clientId: string; date: string; time: string; theme: string; userId: string | null;
  row: { platform: string; format: string; copy: string };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  written: Record<string, any> | null;
  referencePaths: string[];
}) {
  const w = a.written;
  const exact = !w;
  const refs = a.referencePaths.length ? { reference_paths: a.referencePaths } : {};
  const hashtags = !w ? [] : Array.isArray(w.hashtags) ? w.hashtags.map(String) : typeof w.hashtags === "string" ? w.hashtags.split(/[\s,]+/).filter(Boolean) : [];
  return {
    id: a.id,
    client_id: a.clientId,
    post_date: a.date,
    posting_time: a.time || null,
    platform: w?.platform || a.row.platform,
    // Pasted copy has no writer to choose a format: "best fit" is an image.
    format: w?.format || (a.row.format === "auto" ? (exact ? "Image" : null) : a.row.format),
    pillar: w?.pillar || null,
    copy: exact ? a.row.copy.trim() : (w?.caption_angle || w?.concept || ""),
    hashtags,
    cta: w?.CTA || null,
    visual_direction: w?.visual_direction || null,
    rationale: w?.concept || null,
    reasons: [{ type: "idea", label: a.theme.trim() }],
    source: "ad_hoc",
    report_id: null,
    raw: { ...(w ?? { exact_copy: true }), ...refs } as Record<string, unknown>,
    created_by: a.userId,
  };
}

/** `fn` over `items`, at most `limit` at a time, the answers in the order of the items. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
