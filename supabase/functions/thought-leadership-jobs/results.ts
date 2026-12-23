// Which of a person's LinkedIn posts were written here: each post read is tied to its piece, by its link or by its
// words, and a draft found on LinkedIn is marked as posted (thought leadership performance, 23 Dec 2026).

import { must } from "./util.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

const RUN = 3;
/** Fewer three-word runs than this say too little to tell two texts apart. */
export const MIN_RUNS = 8;
/** The share of the shorter text's runs found in the other that makes them the same post. */
export const SAME_AT = 0.6;
/** Pieces whose text may be on LinkedIn. */
const WRITTEN = ["draft", "waiting_approval", "approved", "published"];

/** LinkedIn's number for a post, from any of its addresses (feed/update/urn:li:activity:N, posts/name_words-activity-N-x). */
export function linkedInPostId(url: string | null | undefined): string | null {
  let u = url ?? "";
  try {
    u = decodeURIComponent(u);
  } catch {
    // An address with a stray % is read as it is.
  }
  return /(?:activity|share|ugcpost)[:-](\d{10,})/i.exec(u)?.[1] ?? null;
}

/** A text's words alone: links, hashtags and punctuation change when a post is made. */
const wordsOf = (text: string): string[] => text.toLowerCase().replace(/https?:\/\/\S+|(?:hashtag)?#\S+/g, " ").split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** The very same words in the same order, and enough of them to tell. */
export function sameText(a: string, b: string): boolean {
  const x = wordsOf(a);
  return x.length >= MIN_RUNS + RUN - 1 && x.join(" ") === wordsOf(b).join(" ");
}

function runs(text: string): Set<string> {
  const words = wordsOf(text);
  const out = new Set<string>();
  for (let i = 0; i + RUN <= words.length; i++) out.add(words.slice(i, i + RUN).join(" "));
  return out;
}

/** How much two texts are the same post, 0 to 1; 0 when either is too short to tell or one is over twice the other. */
export function sameWords(a: string, b: string): number {
  const x = runs(a), y = runs(b);
  const small = Math.min(x.size, y.size), large = Math.max(x.size, y.size);
  if (small < MIN_RUNS || small * 2 < large) return 0;
  let shared = 0;
  for (const r of x) if (y.has(r)) shared++;
  return shared / small;
}

interface Post { id: string; key: string; url: string | null; text: string | null; published_at: string | null; piece_id?: string | null }
interface Piece {
  id: string; kind: string; status: string; hook: string | null; body: string | null; published_url: string | null;
  current_version_id: string | null; approved_version_id: string | null; created_at: string | null;
}

export async function matchPieces(db: Db, personId: string, now: Date): Promise<{ linked: number; posted: number }> {
  const none = { linked: 0, posted: 0 };
  // Every column: piece_id is new, and a read must not fail while the column is still being added.
  const posts = (must(await db.from("tl_person_posts").select("*").eq("person_id", personId), "read the posts to match") ?? []) as Post[];
  const free = posts.filter((p) => !p.piece_id).sort((a, b) => String(a.published_at ?? "").localeCompare(String(b.published_at ?? "")));
  if (!free.length) return none;
  const taken = new Set(posts.map((p) => p.piece_id).filter(Boolean));
  const pieces = ((must(await db.from("tl_pieces").select("id, kind, status, hook, body, published_url, current_version_id, approved_version_id, created_at")
    .eq("person_id", personId).in("status", WRITTEN), "read the pieces to match") ?? []) as Piece[]).filter((p) => !taken.has(p.id));
  if (!pieces.length) return none;

  const textOf = (p: Piece) => [p.hook, p.body].filter((x) => x?.trim()).join("\n\n");
  const matches: Array<{ post: Post; piece: Piece; score: number }> = [];
  for (const post of free) {
    const ids = [linkedInPostId(post.url), post.key].filter(Boolean);
    for (const piece of pieces) {
      const id = linkedInPostId(piece.published_url);
      if (id && ids.includes(id)) {
        matches.push({ post, piece, score: 2 });
        continue;
      }
      if (piece.kind !== "post") continue;
      // A draft is on LinkedIn only in a post made after it was written, one with a link to keep.
      // Only the very same words: marking it as posted cannot be undone in the app, and a person may post twice from one
      // draft with a role or a city changed (review, 23 Dec 2026). A post edited on LinkedIn is marked by hand, then tied.
      if (piece.status !== "published") {
        if (!post.url || !post.published_at || !piece.created_at || Date.parse(post.published_at) < Date.parse(piece.created_at)) continue;
        if (sameText(textOf(piece), post.text ?? "")) matches.push({ post, piece, score: 1 });
        continue;
      }
      const score = sameWords(textOf(piece), post.text ?? "");
      if (score >= SAME_AT) matches.push({ post, piece, score });
    }
  }
  matches.sort((a, b) => b.score - a.score);

  const out = { ...none };
  const used = new Set<string>();
  for (const { post, piece } of matches) {
    if (used.has(post.id) || used.has(piece.id)) continue;
    if (piece.status !== "published") {
      const approved = !!piece.approved_version_id && piece.approved_version_id === piece.current_version_id;
      // Only while it is still as it was read: a piece being changed right now waits for the next read.
      const rows = must(await db.from("tl_pieces").update({
        status: "published", published_url: post.url, published_at: post.published_at, posted_without_approval: !approved, updated_at: now.toISOString(),
      }).eq("id", piece.id).eq("status", piece.status).select("id"), "mark the piece posted") as unknown[] | null;
      if (!rows?.length) continue;
      out.posted++;
    }
    used.add(post.id);
    used.add(piece.id);
    must(await db.from("tl_person_posts").update({ piece_id: piece.id }).eq("id", post.id), "tie the post to its piece");
    out.linked++;
  }
  return out;
}
