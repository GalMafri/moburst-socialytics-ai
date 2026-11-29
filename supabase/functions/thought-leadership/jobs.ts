// supabase/functions/thought-leadership/jobs.ts
//
// What every thought leadership job and user action shares (spec:
// docs/superpowers/specs/2026-11-29-thought-leadership-design.md, section 8).
//
//   - queueJob: one open job per person (read, learn, plan, preferences),
//     piece (draft, image) or client (proof). The dedupe key is always fresh;
//     the partial unique indexes of migration 20261130090000 do the deduping,
//     so a second click queues nothing. "Open" means queued or running. A
//     user action may tag its job (`<kind>:<ref>:<tag>:<uuid>`): the worker
//     replaces a job's payload but never its dedupe key, so the per-day
//     limits count the tagged jobs (actions/limits.ts).
//   - spendOn: no paid call runs unless spend is approved globally
//     (app_settings tl_spend_approved) and allowed for the client
//     (clients.tl_spend_allowed).
//   - stillRunnable: what a job checks at run time before it does anything;
//     a reason means the job ends as skipped with that reason.
//   - claim: the job drafting a piece holds it by its id (claim_job_id, with
//     claimed_at), and another job takes it over only once that job is no
//     longer open, so a queued job waiting behind other work keeps its claim.
//   - sweepStuck: the worker closes a dead job without calling back here, so
//     every job run and user action first puts right what such a job left.
//
// Order rule for every action and job (the sweep depends on it): queue the
// job first, then set the row that says work is under way (a person to
// `reading`, a piece's image_source to `pending`). The sweep reads those rows
// first and the open jobs after, so a row it sees as under way always has its
// job in what it reads next. A claim is set together with its job's id, so
// drafting needs nothing more.
//
// Jobs that look again later answer { status: "queued", available_at,
// deferred: true }, never "waiting"; a stage that moves on answers
// resetAttempts: true (run-scheduled-jobs/worker.ts, migration 20261113103000).

import type { ScheduledJob } from "../_shared/scheduled-jobs/types.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export type TlJobKind = "tl_read" | "tl_learn" | "tl_proof" | "tl_plan" | "tl_draft" | "tl_image" | "tl_pref";

const KINDS: readonly TlJobKind[] = ["tl_read", "tl_learn", "tl_proof", "tl_plan", "tl_draft", "tl_image", "tl_pref"];
const OPEN = ["queued", "running"];
/** Lower runs first. The SQL enqueuers use 40 (plan) and 45 (draft). */
const PRIORITY: Record<TlJobKind, number> = { tl_read: 40, tl_learn: 40, tl_proof: 50, tl_plan: 40, tl_draft: 45, tl_image: 45, tl_pref: 50 };
/** The kinds whose open-job index is on payload.piece_id; tl_proof's is on the client, the rest on payload.person_id. */
const PIECE_KINDS: ReadonlySet<TlJobKind> = new Set(["tl_draft", "tl_image"]);
/** What a job may claim: an idea, a draft, a piece waiting for approval or approved, or one a dead job left drafting (spec 8, Claims). */
const CLAIMABLE = ["idea", "drafting", "draft", "waiting_approval", "approved"];
const BUCKET = "design-references";

type DbError = { message: string; code?: string } | null;

function must<T>(r: { data: T; error: DbError }, what: string): T {
  if (r.error) throw new Error(`Could not ${what}: ${r.error.message}`);
  return r.data;
}

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const isTrue = (v: unknown) => v === true || (typeof v === "string" && v.trim().toLowerCase() === "true");

/** `<kind>:<ref>:<fresh uuid>` (`<kind>:<ref>:<tag>:<fresh uuid>` when tagged): never the same twice, so only the open-job index dedupes. */
export function dedupeKey(kind: TlJobKind, ref: string, tag?: string): string {
  return tag ? `${kind}:${ref}:${tag}:${crypto.randomUUID()}` : `${kind}:${ref}:${crypto.randomUUID()}`;
}

/** The id a kind's one-open-job index is on. A payload without it would slip past the index, so it is refused. */
function refOf(kind: TlJobKind, clientId: string, payload: Record<string, unknown>): string {
  if (kind === "tl_proof") return clientId;
  const key = PIECE_KINDS.has(kind) ? "piece_id" : "person_id";
  const ref = str(payload[key]);
  if (!ref) throw new Error(`A ${kind} job needs ${key} in its payload.`);
  return ref;
}

/**
 * Queues a job at `at`. When one of the kind is already open for the same
 * person, piece or client, the index refuses the insert and nothing is
 * queued ({ queued: false }). `tag` marks what asked for it in the dedupe key.
 */
export async function queueJob(db: Db, kind: TlJobKind, clientId: string, payload: Record<string, unknown>, at: Date, tag?: string): Promise<{ queued: boolean; jobId?: string }> {
  const ref = refOf(kind, clientId, payload);
  const { data, error } = await db.from("scheduled_jobs").insert({
    kind, client_id: clientId, dedupe_key: dedupeKey(kind, ref, tag), priority: PRIORITY[kind], available_at: at.toISOString(), payload,
  }).select("id").single();
  if (error) {
    if ((error as { code?: string }).code === "23505") return { queued: false };
    throw new Error(`Could not queue the ${kind} job: ${error.message}`);
  }
  return { queued: true, jobId: String((data as { id: string }).id) };
}

async function globalSpendOn(db: Db): Promise<boolean> {
  const row = must(await db.from("app_settings").select("value").eq("key", "tl_spend_approved").maybeSingle(), "read the spend switch") as { value: unknown } | null;
  return isTrue(row?.value);
}

/** Spend approved globally and allowed for the client: both, every time, before any paid call. */
export async function spendOn(db: Db, clientId: string): Promise<boolean> {
  if (!(await globalSpendOn(db))) return false;
  const row = must(await db.from("clients").select("tl_spend_allowed").eq("id", clientId).maybeSingle(), "read the client's spend switch") as { tl_spend_allowed: boolean } | null;
  return row?.tl_spend_allowed === true;
}

interface ClientRow { id: string; archived_at: string | null; thought_leadership_enabled: boolean; tl_spend_allowed: boolean }
interface PersonRow { id: string; client_id: string; archived_at: string | null; auto_draft: boolean }
interface PieceRow { id: string; client_id: string; person_id: string }

/**
 * What a job checks before it does anything (spec 8): the person and the
 * piece belong to the job's client, nothing is archived, the client's tab is
 * on (or a staff member started the job: payload.requested_by_staff), spend
 * is on, and for scheduled drafting (need.autoDraft) the person's Auto-draft
 * is on. Null when the job may run; otherwise the reason it ends as skipped.
 * The archive and the switch come before spend, so a job skipped for spend
 * is one that turning spend on may queue again.
 */
export async function stillRunnable(db: Db, job: ScheduledJob, need: { autoDraft?: boolean }): Promise<null | "spend_off" | "switch_off" | "archived" | "client_mismatch" | "auto_draft_off"> {
  const payload = job.payload ?? {};
  const pieceId = str(payload.piece_id);
  let personId = str(payload.person_id);
  if (pieceId) {
    const piece = must(await db.from("tl_pieces").select("id, client_id, person_id").eq("id", pieceId).maybeSingle(), "read the piece") as PieceRow | null;
    // A piece goes only with its person (a delete cascades).
    if (!piece) return "archived";
    if (piece.client_id !== job.client_id || (personId && piece.person_id !== personId)) return "client_mismatch";
    personId = piece.person_id;
  }
  let person: PersonRow | null = null;
  if (personId) {
    person = must(await db.from("tl_people").select("id, client_id, archived_at, auto_draft").eq("id", personId).maybeSingle(), "read the person") as PersonRow | null;
    if (!person) return "archived";
    if (person.client_id !== job.client_id) return "client_mismatch";
    if (person.archived_at) return "archived";
  }
  const client = must(await db.from("clients").select("id, archived_at, thought_leadership_enabled, tl_spend_allowed").eq("id", job.client_id).maybeSingle(), "read the client") as ClientRow | null;
  if (!client || client.archived_at) return "archived";
  if (!client.thought_leadership_enabled && payload.requested_by_staff !== true) return "switch_off";
  if (client.tl_spend_allowed !== true || !(await globalSpendOn(db))) return "spend_off";
  if (need.autoDraft && person && person.auto_draft === false) return "auto_draft_off";
  return null;
}

/**
 * Claims a piece for a job: the piece moves to drafting and keeps where it
 * goes back to (status_before_claim). Succeeds when the piece is unclaimed,
 * already claimed by this job, or claimed by a job that is no longer open; the
 * write is a compare-and-swap on the claim it read, so two jobs never both win.
 */
export async function claim(db: Db, pieceId: string, jobId: string, now: Date): Promise<boolean> {
  const piece = must(await db.from("tl_pieces").select("id, status, status_before_claim, claim_job_id").eq("id", pieceId).maybeSingle(), "read the piece") as
    { id: string; status: string; status_before_claim: string | null; claim_job_id: string | null } | null;
  if (!piece) return false;
  if (piece.claim_job_id === jobId) return true;
  if (!CLAIMABLE.includes(piece.status)) return false;
  if (piece.claim_job_id) {
    const open = must(await db.from("scheduled_jobs").select("id").eq("id", piece.claim_job_id).in("status", OPEN).limit(1), "read the claiming job") as unknown[] | null;
    if (open?.length) return false;
  }
  const at = now.toISOString();
  // Taken over from a dead job, the piece keeps the status it had before that job.
  const before = piece.status === "drafting" ? (piece.status_before_claim ?? "idea") : piece.status;
  let q = db.from("tl_pieces").update({ status: "drafting", status_before_claim: before, claim_job_id: jobId, claimed_at: at, updated_at: at })
    .eq("id", pieceId).eq("status", piece.status);
  q = piece.claim_job_id ? q.eq("claim_job_id", piece.claim_job_id) : q.is("claim_job_id", null);
  const rows = must(await q.select("id"), "claim the piece") as unknown[] | null;
  return (rows ?? []).length > 0;
}

/**
 * A person who has learned before: a voice (or corrections to one) or topics,
 * written only when a learning finishes (learn/learnJob.ts). Such a person
 * keeps working when a later read or learning fails.
 */
export function learnedBefore(p: { voice: unknown; topics: unknown }): boolean {
  return p.voice != null || (Array.isArray(p.topics) && p.topics.length > 0);
}

type Releasable = { last_good_read_at: string | null; voice: unknown; topics: unknown };

/** Where a person left `reading` by a read or learning that ended goes: ready only with a good read and a learning before. */
export function releasedStatus(p: Releasable): "ready" | "read_failed" {
  return p.last_good_read_at && learnedBefore(p) ? "ready" : "read_failed";
}

/**
 * Releases a person left `reading` by a read or learning that ended without
 * finishing: back to `ready` when they read well and learned before
 * (releasedStatus); anyone else becomes `otherwise` ("read_failed"), or, with
 * no `otherwise`, is left `reading` for the sweep. Only a person still
 * `reading` is changed.
 */
export async function releaseReading(db: Db, personId: string, otherwise?: "read_failed"): Promise<void> {
  const p = must(await db.from("tl_people").select("id, status, last_good_read_at, voice, topics").eq("id", personId).maybeSingle(), "read the person") as
    (Releasable & { status: string }) | null;
  if (!p || p.status !== "reading") return;
  const status = releasedStatus(p);
  if (status === "read_failed" && !otherwise) return;
  must(await db.from("tl_people").update({ status }).eq("id", personId).eq("status", "reading"), "release the person");
}

/**
 * Puts right what a dead job left for the client, cheaply and without spend:
 *   - a piece in drafting whose claiming job is not open goes back to
 *     status_before_claim (a draft or an idea when that was not kept);
 *   - a person in reading with no open read or learn job goes back to ready
 *     when they had a good read before (last_good_read_at) and learned from
 *     it (learnedBefore), else read_failed;
 *   - a piece waiting for an image with no open image job gets
 *     image_source 'none' (Upload image is offered);
 *   - pending proof with no open proof job gets one, while spend and the
 *     client's tab are on (the job would only be skipped otherwise);
 *   - candidate images of people no longer reading are deleted.
 * Database errors are thrown; a storage error only leaves the candidates for
 * the next sweep.
 */
export async function sweepStuck(db: Db, clientId: string, now: Date): Promise<{ pieces: number; people: number; images: number }> {
  const at = now.toISOString();
  // The rows that say work is under way first, the open jobs after (the order rule in the header):
  // a job queued before its row was set is then always in the open jobs read below.
  const drafting = (must(await db.from("tl_pieces").select("id, claim_job_id, status_before_claim, body").eq("client_id", clientId).eq("status", "drafting"), "read the pieces being drafted") ??
    []) as Array<{ id: string; claim_job_id: string | null; status_before_claim: string | null; body: string | null }>;
  const stuckPeople = (must(await db.from("tl_people").select("id, last_good_read_at, voice, topics").eq("client_id", clientId).eq("status", "reading"), "read the people being read") ?? []) as
    Array<{ id: string; last_good_read_at: string | null; voice: unknown; topics: unknown }>;
  const waiting = (must(await db.from("tl_pieces").select("id").eq("client_id", clientId).eq("image_source", "pending"), "read the pieces waiting for an image") ?? []) as Array<{ id: string }>;

  const open = (must(await db.from("scheduled_jobs").select("id, kind, payload").eq("client_id", clientId).in("kind", KINDS).in("status", OPEN), "read the open jobs") ??
    []) as Array<{ id: string; kind: TlJobKind; payload: Record<string, unknown> | null }>;
  const openIds = new Set(open.map((j) => j.id));
  const openFor = (kinds: TlJobKind[], key: string) => new Set(open.filter((j) => kinds.includes(j.kind)).map((j) => str(j.payload?.[key])).filter((v): v is string => !!v));
  const reading = openFor(["tl_read", "tl_learn"], "person_id");
  const imaging = openFor(["tl_image"], "piece_id");

  // Pieces left drafting. A claim held by a job filed under another client is looked up by id, so it is never taken.
  const unknown = [...new Set(drafting.map((p) => p.claim_job_id).filter((id): id is string => !!id && !openIds.has(id)))];
  if (unknown.length) {
    const more = (must(await db.from("scheduled_jobs").select("id").in("id", unknown).in("status", OPEN), "read the claiming jobs") ?? []) as Array<{ id: string }>;
    for (const r of more) openIds.add(r.id);
  }
  let pieces = 0;
  for (const p of drafting) {
    if (p.claim_job_id && openIds.has(p.claim_job_id)) continue;
    const back = p.status_before_claim && p.status_before_claim !== "drafting" ? p.status_before_claim : str(p.body) ? "draft" : "idea";
    let q = db.from("tl_pieces").update({ status: back, status_before_claim: null, claim_job_id: null, claimed_at: null, updated_at: at }).eq("id", p.id).eq("status", "drafting");
    q = p.claim_job_id ? q.eq("claim_job_id", p.claim_job_id) : q.is("claim_job_id", null);
    pieces += ((must(await q.select("id"), "release the piece") ?? []) as unknown[]).length;
  }

  // People left reading: one read well and learned from before keeps working (ready), anyone else's read failed.
  // A first read sets last_good_read_at before its learning runs, so a learning that died never makes a person
  // ready with nothing learned.
  let people = 0;
  for (const p of stuckPeople) {
    if (reading.has(p.id)) continue;
    const status = releasedStatus(p);
    const rows = must(await db.from("tl_people").update({ status }).eq("id", p.id).eq("status", "reading").select("id"), "release the person") as unknown[] | null;
    people += (rows ?? []).length;
  }

  // Pieces left waiting for an image.
  let images = 0;
  for (const p of waiting) {
    if (imaging.has(p.id)) continue;
    const rows = must(await db.from("tl_pieces").update({ image_source: "none", updated_at: at }).eq("id", p.id).eq("image_source", "pending").select("id"), "release the image") as unknown[] | null;
    images += (rows ?? []).length;
  }

  // Pending proof with no proof job.
  if (!open.some((j) => j.kind === "tl_proof")) {
    const pending = (must(await db.from("tl_proof").select("id").eq("client_id", clientId).eq("status", "pending").is("removed_at", null).limit(1), "read the pending proof") ?? []) as unknown[];
    if (pending.length) {
      const client = must(await db.from("clients").select("thought_leadership_enabled").eq("id", clientId).maybeSingle(), "read the client") as { thought_leadership_enabled: boolean } | null;
      if (client?.thought_leadership_enabled === true && (await spendOn(db, clientId))) await queueJob(db, "tl_proof", clientId, { scheduled: true }, now);
    }
  }

  // Candidate images of people no longer reading (the read copies them, the learning job keeps the graphics and deletes the rest).
  // The people are read after the releases above, so someone set back to reading meanwhile is left alone, and so is anyone
  // with an open read or learn job (queued before the person is set to reading).
  const everyone = (must(await db.from("tl_people").select("id, status").eq("client_id", clientId), "read the people") ?? []) as Array<{ id: string; status: string }>;
  const done = everyone.filter((p) => p.status !== "reading" && !reading.has(p.id));
  await Promise.all(done.map((p) => dropCandidates(db, `${clientId}/people/${p.id}/candidates`)));

  return { pieces, people, images };
}

async function dropCandidates(db: Db, folder: string): Promise<void> {
  try {
    const { data, error } = await db.storage.from(BUCKET).list(folder, { limit: 100 });
    if (error) throw new Error(error.message);
    const paths = ((data ?? []) as Array<{ name: string; id: string | null }>).filter((f) => f.id !== null && f.name).map((f) => `${folder}/${f.name}`);
    if (!paths.length) return;
    const removed = await db.storage.from(BUCKET).remove(paths);
    if (removed.error) throw new Error(removed.error.message);
  } catch (e) {
    console.warn(`[thought-leadership] candidates in ${folder} not deleted:`, e instanceof Error ? e.message : String(e));
  }
}
