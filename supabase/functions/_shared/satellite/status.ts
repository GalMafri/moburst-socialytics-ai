// supabase/functions/_shared/satellite/status.ts
//
// A Satellite post's status (spec: docs/superpowers/specs/2026-12-09-satellite-publisher-design.md, section 5). It
// is worked out from what is stored and never stored itself: the post's selected design, whether a design request
// is open, what a person decided (satellite_post_reviews) and what Satellites reported (satellite_post_results).
// The public API (socialytics-api/satellite-store.ts) and the week.ready callback (satellite/pack.ts) both read
// the facts with readPostFacts and the status with satellitePostStatus, so the two always agree.

export const SATELLITE_POST_STATUSES = ["designing", "no_design", "needs_review", "ready", "rejected", "posted", "post_failed", "skipped"] as const;
export type SatellitePostStatus = (typeof SATELLITE_POST_STATUSES)[number];

/** The design in use: the post's selected iteration that is not archived. It is a design only with a picture. */
export interface SelectedDesign { id: string; media_urls: string[] }
/** What a person decided, on the design (iteration_id) and the copy (copy_hash, from copyHash) they saw. */
export interface ReviewFacts { decision: "approved" | "rejected"; iteration_id: string | null; copy_hash: string | null }
export interface ResultFacts { status: "posted" | "failed" | "skipped" }

export interface StatusInput {
  /** copyHash of the post's copy as it is now. */
  copyHash: string;
  selected: SelectedDesign | null;
  /** A design request for the post is open (design_requests.status "preparing"). */
  openRequest: boolean;
  review: ReviewFacts | null;
  result: ResultFacts | null;
  /** satellite_sites.review_required. */
  reviewRequired: boolean;
}

/** The copy fields of a calendar post a review is made on. */
export interface PostCopy { copy: string | null; hashtags: string[] | null; cta: string | null }

/**
 * SHA-256 (hex) of a post's copy, hashtags and CTA. A review keeps the hash of the copy it saw, so only a copy edit
 * sets it aside: calendar_posts.updated_at moves on every write (a move, a posting time), the hash does not.
 */
export async function copyHash(p: PostCopy): Promise<string> {
  const text = JSON.stringify([p.copy ?? "", p.hashtags ?? [], p.cta ?? ""]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** The status, by the spec's table read top to bottom. */
export function satellitePostStatus(i: StatusInput): SatellitePostStatus {
  if (i.result) return i.result.status === "failed" ? "post_failed" : i.result.status;
  const design = i.selected && i.selected.media_urls.length > 0 ? i.selected : null;
  // A decision counts only for the design and copy it saw: a new design or a copy edit since sets it aside.
  const stands = !!i.review && i.review.iteration_id === (design?.id ?? null) && i.review.copy_hash === i.copyHash;
  if (stands && i.review!.decision === "rejected") return "rejected";
  if (!design) return i.openRequest ? "designing" : "no_design";
  return !i.reviewRequired || (stands && i.review!.decision === "approved") ? "ready" : "needs_review";
}

// ── Reading the facts ───────────────────────────────────────────────────────

// deno-lint-ignore no-explicit-any
type Db = any; // eslint-disable-line @typescript-eslint/no-explicit-any

/** copy_at (the post's updated_at when decided) is kept for information; the status goes by copy_hash. */
export interface ReviewRow extends ReviewFacts { note: string | null; copy_at: string; decided_at: string }
export interface ResultRow extends ResultFacts { post_url: string | null; posted_at: string | null; error: string | null; reported_at: string }
export interface PostFacts { selected: SelectedDesign | null; openRequest: boolean; review: ReviewRow | null; result: ResultRow | null }

/** The design request state of a request still being worked on (design-request); every other state is closed. */
export const OPEN_REQUEST = "preparing";
/** Posts read per query, so a list of filters stays a short URL. */
const CHUNK = 100;

const chunks = <T>(xs: T[]): T[][] => Array.from({ length: Math.ceil(xs.length / CHUNK) }, (_, n) => xs.slice(n * CHUNK, (n + 1) * CHUNK));
const byClient = (q: Db, ids: string[]) => (ids.length === 1 ? q.eq("client_id", ids[0]) : q.in("client_id", ids));

async function all<T>(what: string, queries: Array<PromiseLike<{ data: unknown; error: { message: string } | null }>>): Promise<T[]> {
  const out: T[] = [];
  for (const { data, error } of await Promise.all(queries)) {
    if (error) throw new Error(`Could not read ${what}: ${error.message}`);
    out.push(...((data ?? []) as T[]));
  }
  return out;
}

/**
 * Each post's selected design, open request, review and result, by post id. `subject` names the posts in an error
 * ("the week's designs").
 */
export async function readPostFacts(db: Db, posts: Array<{ id: string; client_id: string; post_key: string }>, subject = "the posts'"): Promise<Map<string, PostFacts>> {
  const out = new Map<string, PostFacts>();
  if (!posts.length) return out;
  const groups = chunks(posts);
  const clientsOf = (g: typeof posts) => [...new Set(g.map((p) => p.client_id))];
  const keysOf = (g: typeof posts) => g.map((p) => p.post_key);
  const idsOf = (g: typeof posts) => g.map((p) => p.id);
  type Iteration = { id: string; client_id: string; calendar_post_key: string; media_urls: string[] | null; created_at: string };
  type Request = { client_id: string; calendar_post_key: string };
  const [iterations, requests, reviews, results] = await Promise.all([
    all<Iteration>(`${subject} designs`, groups.map((g) => byClient(db.from("post_iterations").select("id, client_id, calendar_post_key, media_urls, created_at"), clientsOf(g))
      .in("calendar_post_key", keysOf(g)).eq("is_selected", true).is("archived_at", null).order("created_at", { ascending: false }))),
    all<Request>(`${subject} design requests`, groups.map((g) => byClient(db.from("design_requests").select("client_id, calendar_post_key"), clientsOf(g))
      .in("calendar_post_key", keysOf(g)).eq("status", OPEN_REQUEST))),
    all<ReviewRow & { post_id: string }>(`${subject} reviews`, groups.map((g) => db.from("satellite_post_reviews").select("post_id, decision, note, iteration_id, copy_hash, copy_at, decided_at").in("post_id", idsOf(g)))),
    all<ResultRow & { post_id: string }>(`${subject} results`, groups.map((g) => db.from("satellite_post_results").select("post_id, status, post_url, posted_at, error, reported_at").in("post_id", idsOf(g)))),
  ]);
  const at = (clientId: string, key: string) => `${clientId} ${key}`;
  // Newest first, so the first selected iteration with a picture is the one in use.
  const designs = new Map<string, SelectedDesign>();
  for (const i of iterations) {
    const k = at(i.client_id, i.calendar_post_key);
    if (!designs.has(k) && Array.isArray(i.media_urls) && i.media_urls.length) designs.set(k, { id: i.id, media_urls: i.media_urls });
  }
  const open = new Set(requests.map((r) => at(r.client_id, r.calendar_post_key)));
  const reviewOf = new Map(reviews.map((r) => [r.post_id, r]));
  const resultOf = new Map(results.map((r) => [r.post_id, r]));
  for (const p of posts) {
    const k = at(p.client_id, p.post_key);
    const review = reviewOf.get(p.id);
    const result = resultOf.get(p.id);
    out.set(p.id, {
      selected: designs.get(k) ?? null,
      openRequest: open.has(k),
      review: review ? { decision: review.decision, note: review.note, iteration_id: review.iteration_id, copy_hash: review.copy_hash, copy_at: review.copy_at, decided_at: review.decided_at } : null,
      result: result ? { status: result.status, post_url: result.post_url, posted_at: result.posted_at, error: result.error, reported_at: result.reported_at } : null,
    });
  }
  return out;
}
