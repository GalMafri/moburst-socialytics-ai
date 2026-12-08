// Copy of thought-leadership/jobs.ts; edit the source and run scripts/tl-copy-shared.mjs
// What jobs and actions share: queueing, spend, claims and the sweep (spec 8).
// Worker: a job looking again later answers queued with deferred: true (never waiting); a stage that moves on adds resetAttempts.

import type { ScheduledJob } from "../_shared/scheduled-jobs/types.ts";
import { hasKey } from "../_shared/paid/index.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export type TlJobKind = "tl_read" | "tl_learn" | "tl_proof" | "tl_plan" | "tl_draft" | "tl_image" | "tl_pref";

const KINDS: readonly TlJobKind[] = ["tl_read", "tl_learn", "tl_proof", "tl_plan", "tl_draft", "tl_image", "tl_pref"];
const OPEN = ["queued", "running"];
const PRIORITY: Record<TlJobKind, number> = { tl_read: 40, tl_learn: 40, tl_proof: 50, tl_plan: 40, tl_draft: 45, tl_image: 45, tl_pref: 50 };
const PIECE_KINDS: ReadonlySet<TlJobKind> = new Set(["tl_draft", "tl_image"]);
const CLAIMABLE = ["idea", "drafting", "draft", "waiting_approval", "approved"];
const BUCKET = "design-references";

type DbError = { message: string; code?: string } | null;

function must<T>(r: { data: T; error: DbError }, what: string): T {
  if (r.error) throw new Error(`Could not ${what}: ${r.error.message}`);
  return r.data;
}

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const isTrue = (v: unknown) => v === true || (typeof v === "string" && v.trim().toLowerCase() === "true");

export function dedupeKey(kind: TlJobKind, ref: string, tag?: string): string {
  return tag ? `${kind}:${ref}:${tag}:${crypto.randomUUID()}` : `${kind}:${ref}:${crypto.randomUUID()}`;
}

function refOf(kind: TlJobKind, clientId: string, payload: Record<string, unknown>): string {
  if (kind === "tl_proof") return clientId;
  const key = PIECE_KINDS.has(kind) ? "piece_id" : "person_id";
  const ref = str(payload[key]);
  if (!ref) throw new Error(`A ${kind} job needs ${key} in its payload.`);
  return ref;
}

// One open job per person, piece or client: the partial unique indexes refuse a second (23505), so a second click queues nothing.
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

export async function spendOn(db: Db, clientId: string): Promise<boolean> {
  if (!(await globalSpendOn(db))) return false;
  const row = must(await db.from("clients").select("tl_spend_allowed").eq("id", clientId).maybeSingle(), "read the client's spend switch") as { tl_spend_allowed: boolean } | null;
  return row?.tl_spend_allowed === true;
}

interface ClientRow { id: string; archived_at: string | null; thought_leadership_enabled: boolean; tl_spend_allowed: boolean }
interface PersonRow { id: string; client_id: string; archived_at: string | null; auto_draft: boolean }
interface PieceRow { id: string; client_id: string; person_id: string }

// Archive and switch are checked before spend, so a job skipped for spend is one that turning spend on may queue again.
export async function stillRunnable(db: Db, job: ScheduledJob, need: { autoDraft?: boolean }): Promise<null | "spend_off" | "switch_off" | "archived" | "client_mismatch" | "auto_draft_off"> {
  const payload = job.payload ?? {};
  const pieceId = str(payload.piece_id);
  let personId = str(payload.person_id);
  if (pieceId) {
    const piece = must(await db.from("tl_pieces").select("id, client_id, person_id").eq("id", pieceId).maybeSingle(), "read the piece") as PieceRow | null;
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

// A compare-and-swap on the claim read; a claim is taken over only once its job is no longer open.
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
  const before = piece.status === "drafting" ? (piece.status_before_claim ?? "idea") : piece.status;
  let q = db.from("tl_pieces").update({ status: "drafting", status_before_claim: before, claim_job_id: jobId, claimed_at: at, updated_at: at })
    .eq("id", pieceId).eq("status", piece.status);
  q = piece.claim_job_id ? q.eq("claim_job_id", piece.claim_job_id) : q.is("claim_job_id", null);
  const rows = must(await q.select("id"), "claim the piece") as unknown[] | null;
  return (rows ?? []).length > 0;
}

export function learnedBefore(p: { voice: unknown; topics: unknown }): boolean {
  return p.voice != null || (Array.isArray(p.topics) && p.topics.length > 0);
}

type Releasable = { last_good_read_at: string | null; voice: unknown; topics: unknown };

// R13, R16: back to ready only with a good read and an earlier learning (voice or topics); anyone else read_failed.
export function releasedStatus(p: Releasable): "ready" | "read_failed" {
  return p.last_good_read_at && learnedBefore(p) ? "ready" : "read_failed";
}

export async function releaseReading(db: Db, personId: string, otherwise?: "read_failed"): Promise<void> {
  const p = must(await db.from("tl_people").select("id, status, last_good_read_at, voice, topics").eq("id", personId).maybeSingle(), "read the person") as
    (Releasable & { status: string }) | null;
  if (!p || p.status !== "reading") return;
  const status = releasedStatus(p);
  if (status === "read_failed" && !otherwise) return;
  must(await db.from("tl_people").update({ status }).eq("id", personId).eq("status", "reading"), "release the person");
}

// Order rule: every action and job queues the job first, then sets the row (reading, pending). The sweep reads
// those rows first and the open jobs after, so a row it sees as under way always has its job.
export async function sweepStuck(db: Db, clientId: string, now: Date): Promise<{ pieces: number; people: number; images: number }> {
  const at = now.toISOString();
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

  let people = 0;
  for (const p of stuckPeople) {
    if (reading.has(p.id)) continue;
    const status = releasedStatus(p);
    const rows = must(await db.from("tl_people").update({ status }).eq("id", p.id).eq("status", "reading").select("id"), "release the person") as unknown[] | null;
    people += (rows ?? []).length;
  }

  let images = 0;
  for (const p of waiting) {
    if (imaging.has(p.id)) continue;
    const rows = must(await db.from("tl_pieces").update({ image_source: "none", updated_at: at }).eq("id", p.id).eq("image_source", "pending").select("id"), "release the image") as unknown[] | null;
    images += (rows ?? []).length;
  }

  if (!open.some((j) => j.kind === "tl_proof")) {
    const pending = (must(await db.from("tl_proof").select("id").eq("client_id", clientId).eq("status", "pending").is("removed_at", null).limit(1), "read the pending proof") ?? []) as unknown[];
    if (pending.length) {
      const client = must(await db.from("clients").select("thought_leadership_enabled").eq("id", clientId).maybeSingle(), "read the client") as { thought_leadership_enabled: boolean } | null;
      if (client?.thought_leadership_enabled === true && (await spendOn(db, clientId)) && (await hasKey("firecrawl"))) {
        // QA 8 Dec 2026, S-07: with no Firecrawl key the job could only end skipped, and the next sweep queued another.
        await queueJob(db, "tl_proof", clientId, { scheduled: true }, now);
      }
    }
  }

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
