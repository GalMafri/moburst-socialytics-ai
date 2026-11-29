// supabase/functions/thought-leadership/readJob.ts
//
// A person's LinkedIn posts read, as one tl_read job of the scheduled-jobs
// worker (spec: docs/superpowers/specs/2026-11-29-thought-leadership-design.md,
// section 8.1). Start-then-look, as social-read/readJob.ts: the job never
// holds the worker.
//
//   start   the run-time checks (stillRunnable: spend, switch, archive,
//           client), then the posts run (harvestapi/linkedin-profile-posts,
//           the last 12 months, at most 100 posts, original posts only); the
//           job looks again 3 minutes later.
//   posts   looks at the run. Under way: looks again. Failed, timed out or
//           answered only with errors: started again, at most RUN_RETRIES
//           times, then the read is failed (never "no posts"): a person
//           with a good read before goes back to `ready` and keeps working,
//           anyone else becomes `read_failed`. Succeeded: the person's own posts are stored on
//           (person_id, key), and up to MAX_LOOK_IMAGES of their image links
//           (LinkedIn's media hosts only, newest posts first) are kept for
//           the next stage.
//   images  copies those images into
//           design-references/<clientId>/people/<personId>/candidates/
//           (LinkedIn's image links expire), queues tl_learn, records the read
//           and leaves the person `reading` (the learning job sets `ready`).
//           An image that cannot be fetched or stored is skipped.
//
// Every run starts with stillRunnable, so a read whose spend, switch or person
// went away meanwhile ends as skipped before another Apify call. The door
// (index.ts) has swept the client already. A job that looks again answers
// { status: "queued", available_at, deferred: true }; a stage that moves on
// adds resetAttempts: true; every payload keeps person_id and who asked
// (stillRunnable reads requested_by_staff). Without an Apify token, or with
// one Apify refuses, the read is skipped with that reason. A skip sends a
// person with a good read before back from `reading` to `ready`; anyone else
// left `reading` is the sweep's (read_failed). A database error
// is thrown, so the worker tries the job again with the payload it had.
//
// Every Apify call goes through the paying desk (apify/client.ts uses
// paid.fetch) with the job's client, feature tl.read, the schedule as the
// actor and the job as the execution; the read keeps the dollars Apify
// reported for staff (tl_reads.usd).

import { type ApifyClient, ApifyTokenMissing, ApifyTokenRefused, isFinalRunStatus } from "../_shared/apify/client.ts";
import type { JobOutcome, ScheduledJob } from "../_shared/scheduled-jobs/types.ts";
import { queueJob, stillRunnable } from "./jobs.ts";
import { isLinkedInMediaUrl, type PersonPost, personPosts, POSTS_ACTOR, postsInput } from "./reader.ts";

// deno-lint-ignore no-explicit-any
type Db = any;
// deno-lint-ignore no-explicit-any
type Storage = any;

export const TL_READ_FEATURE = "tl.read";
export const FIRST_READ_DAYS = 365;
export const READ_MAX_POSTS = 100;
export const LOOK_AGAIN_MINUTES = 3;
/** A run still going after this long is taken as failed. */
export const GIVE_UP_MINUTES = 60;
export const RUN_RETRIES = 2;
export const MAX_LOOK_IMAGES = 8;

const BUCKET = "design-references";
const DAY = 86_400_000;
const TEXT_CHARS = 5000;
/** Items read from the run's dataset; more is an error, never a silent cut. */
const MAX_ITEMS = 2000;
const CHUNK = 200;
/** What a job carries from the payload it was given into every payload it returns. */
const CARRIED = ["person_id", "requested_by", "requested_by_staff", "scheduled"] as const;

export interface RunRecord {
  actor: string;
  run_id: string;
  status: string;
  usd: number | null;
}

/** What the job carries between runs (scheduled_jobs.payload.state). */
export interface TlReadState {
  read_id: string;
  stage: "posts" | "images";
  run_id: string;
  run_started_at: string;
  tries: number;
  since: string;
  runs: RunRecord[];
  posts?: number;
  headline?: string | null;
  images?: string[];
}

export interface TlReadDeps {
  now(): Date;
  /** The Apify client for this job (its cost context set), or a thrown ApifyTokenMissing. */
  apify(job: ScheduledJob): ApifyClient;
  /** An image's bytes, or null when it cannot be fetched. */
  fetchImage(url: string): Promise<Uint8Array | null>;
  /** The storage API (db.storage). */
  storage: Storage;
}

interface PersonRow { id: string; client_id: string; linkedin_slug: string; headline: string | null; last_good_read_at: string | null }

const later = (now: Date, minutes: number) => new Date(now.getTime() + minutes * 60_000).toISOString();
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

const must = <T>(r: { data: T; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`Could not ${what}: ${r.error.message}`);
  return r.data;
};

/** The payload a run returns: what the job was given (person and who asked), with the state replaced. */
function carried(payload: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of CARRIED) if (payload[k] !== undefined) out[k] = payload[k];
  return out;
}

export async function runTlRead(db: Db, job: ScheduledJob, deps: TlReadDeps): Promise<JobOutcome> {
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  const base = carried(payload);
  const state = (payload.state ?? null) as TlReadState | null;
  const now = deps.now();
  if (typeof payload.person_id !== "string" || !payload.person_id) return { status: "failed", reason: "The job names no person." };

  const stop = await stillRunnable(db, job, {});
  if (stop) {
    if (state) await finishRead(db, state.read_id, { status: "skipped", reason: stop, runs: state.runs }, now);
    // An archived person or one filed under another client is never touched.
    if (stop !== "archived" && stop !== "client_mismatch") await backToReady(db, payload.person_id);
    return { status: "skipped", reason: stop, payload: { ...base, state: null } };
  }
  const person = must(await db.from("tl_people").select("id, client_id, linkedin_slug, headline, last_good_read_at").eq("id", payload.person_id).maybeSingle(), "read the person") as PersonRow | null;
  if (!person) return { status: "skipped", reason: "archived", payload: { ...base, state: null } };

  if (state?.stage === "images") return await images(db, job, person, deps, base, state, now);

  let apify: ApifyClient;
  try {
    apify = deps.apify(job);
  } catch (e) {
    return await noApify(db, person, base, state, e, now);
  }
  try {
    if (!state) return await start(db, job, person, apify, base, now);
    return await look(db, person, apify, base, state, now);
  } catch (e) {
    if (e instanceof ApifyTokenMissing || e instanceof ApifyTokenRefused) return await noApify(db, person, base, state, e, now);
    throw e;
  }
}

async function noApify(db: Db, person: PersonRow, base: Record<string, unknown>, state: TlReadState | null, e: unknown, now: Date): Promise<JobOutcome> {
  const reason = e instanceof ApifyTokenRefused ? "apify_refused" : "no_apify_token";
  console.warn(`[thought-leadership] ${person.linkedin_slug} not read: ${reason}`, e instanceof Error ? e.message : String(e));
  if (state) await finishRead(db, state.read_id, { status: "skipped", reason, runs: state.runs }, now);
  await backToReady(db, person.id);
  return { status: "skipped", reason, payload: { ...base, state: null } };
}

/** A person with a good read before, left `reading` by a read that did not happen, goes back to `ready`. */
async function backToReady(db: Db, personId: string): Promise<void> {
  must(await db.from("tl_people").update({ status: "ready" }).eq("id", personId).eq("status", "reading").not("last_good_read_at", "is", null), "send the person back to ready");
}

async function startRun(apify: ApifyClient, person: PersonRow, since: string) {
  return await apify.startRun(POSTS_ACTOR.id, postsInput(person.linkedin_slug, since, READ_MAX_POSTS), { timeoutSecs: POSTS_ACTOR.timeoutSecs, memoryMbytes: POSTS_ACTOR.memoryMbytes });
}

async function start(db: Db, job: ScheduledJob, person: PersonRow, apify: ApifyClient, base: Record<string, unknown>, now: Date): Promise<JobOutcome> {
  const since = new Date(now.getTime() - FIRST_READ_DAYS * DAY).toISOString().slice(0, 10);
  const read = must(await db.from("tl_reads").insert({
    person_id: person.id, client_id: job.client_id, job_id: job.id, status: "running", runs: [], started_at: now.toISOString(),
  }).select("id").single(), "record the read") as { id: string };
  const run = await startRun(apify, person, since);
  const state: TlReadState = {
    read_id: read.id, stage: "posts", run_id: run.id, run_started_at: now.toISOString(), tries: 0, since,
    runs: [{ actor: POSTS_ACTOR.name, run_id: run.id, status: run.status, usd: null }],
  };
  await saveRuns(db, state);
  return lookAgain(person, base, state, now, true);
}

/** Called again in a few minutes. A stage that moved on (a new run, or on to the images) starts its tries again. */
function lookAgain(person: PersonRow, base: Record<string, unknown>, state: TlReadState, now: Date, movedOn: boolean, minutes = LOOK_AGAIN_MINUTES): JobOutcome {
  return {
    status: "queued", reason: `Reading ${person.linkedin_slug}: ${state.stage === "posts" ? "posts run under way" : "copying images"}.`,
    available_at: later(now, minutes), deferred: true, ...(movedOn ? { resetAttempts: true } : {}), payload: { ...base, state },
  };
}

async function look(db: Db, person: PersonRow, apify: ApifyClient, base: Record<string, unknown>, state: TlReadState, now: Date): Promise<JobOutcome> {
  const run = await apify.getRun(state.run_id);
  const late = now.getTime() - Date.parse(state.run_started_at) > GIVE_UP_MINUTES * 60_000;
  if (!isFinalRunStatus(run.status) && !late) return lookAgain(person, base, state, now, false);
  let status = isFinalRunStatus(run.status) ? String(run.status) : "TIMED-OUT";
  const runs = state.runs.map((r) => (r.run_id === state.run_id ? { ...r, status, usd: num(run.usageTotalUsd) } : r));
  let items: unknown[] | null = status === "SUCCEEDED" ? await apify.datasetItems(run.defaultDatasetId, { maxItems: MAX_ITEMS }) : null;
  // A run that answered only with errors (the profile blocked or not there) is a read that did not happen.
  if (items && items.length && items.every((i) => !!i && typeof i === "object" && (i as { error?: unknown }).error)) {
    items = null;
    status = "ERROR";
  }
  if (!items) return await again(db, person, apify, base, { ...state, runs }, now, status);

  const { posts: all, author } = personPosts(items, person.linkedin_slug);
  const posts = all.filter((p) => p.publishedAt.slice(0, 10) >= state.since);
  await storePosts(db, person, posts, now);
  const next: TlReadState = { ...state, stage: "images", runs, posts: posts.length, headline: author.headline, images: candidates(posts) };
  await saveRuns(db, next);
  return lookAgain(person, base, next, now, true, 0);
}

/** A run that did not give its answer: started again while tries remain, else the read failed. */
async function again(db: Db, person: PersonRow, apify: ApifyClient, base: Record<string, unknown>, state: TlReadState, now: Date, status: string): Promise<JobOutcome> {
  if (state.tries < RUN_RETRIES) {
    const run = await startRun(apify, person, state.since);
    const next: TlReadState = {
      ...state, run_id: run.id, run_started_at: now.toISOString(), tries: state.tries + 1,
      runs: [...state.runs, { actor: POSTS_ACTOR.name, run_id: run.id, status: run.status, usd: null }],
    };
    await saveRuns(db, next);
    return lookAgain(person, base, next, now, true);
  }
  const reason = `posts_run_${status.toLowerCase().replace(/-/g, "_")}`;
  await finishRead(db, state.read_id, { status: "failed", reason, runs: state.runs }, now);
  // When the read was last, never last_good_read_at. A person with a good read before keeps working (back to ready);
  // only one never read well becomes read_failed.
  must(await db.from("tl_people").update({ last_read_at: now.toISOString() }).eq("id", person.id), "record the failed read on the person");
  if (person.last_good_read_at) await backToReady(db, person.id);
  else must(await db.from("tl_people").update({ status: "read_failed" }).eq("id", person.id), "mark the read failed");
  console.warn(`[thought-leadership] ${person.linkedin_slug} read failed: ${reason}`);
  return { status: "done", reason: `Read failed: ${reason}.`, result: { read_id: state.read_id, failed: reason }, payload: { ...base, state: null } };
}

/** Up to MAX_LOOK_IMAGES image links from image and carousel posts, newest first, each post's first image before any second one. */
export function candidates(posts: PersonPost[]): string[] {
  const visual = posts.filter((p) => p.format === "image" || p.format === "carousel").sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  const lists = visual.map((p) => p.imageUrls.filter(isLinkedInMediaUrl));
  const out: string[] = [];
  for (let i = 0; out.length < MAX_LOOK_IMAGES && lists.some((l) => l.length > i); i++) {
    for (const l of lists) {
      if (out.length >= MAX_LOOK_IMAGES) break;
      if (l.length > i && !out.includes(l[i])) out.push(l[i]);
    }
  }
  return out;
}

async function images(db: Db, job: ScheduledJob, person: PersonRow, deps: TlReadDeps, base: Record<string, unknown>, state: TlReadState, now: Date): Promise<JobOutcome> {
  const folder = `${job.client_id}/people/${person.id}/candidates`;
  await clearFolder(deps.storage, folder);
  const urls = (state.images ?? []).filter(isLinkedInMediaUrl).slice(0, MAX_LOOK_IMAGES);
  const copied = await Promise.all(urls.map((url, i) => copyImage(deps, url, `${folder}/${i + 1}`)));
  const imagesCopied = copied.filter(Boolean).length;

  // The learning job is queued while this read is still open, so the person is never `reading` without an open job.
  const learnPayload: Record<string, unknown> = { person_id: person.id };
  for (const k of ["requested_by", "requested_by_staff", "scheduled"] as const) if (base[k] !== undefined) learnPayload[k] = base[k];
  const learn = await queueJob(db, "tl_learn", job.client_id, learnPayload, now);

  await finishRead(db, state.read_id, { status: "done", runs: state.runs }, now);
  const at = now.toISOString();
  must(await db.from("tl_people").update({
    last_read_at: at, last_good_read_at: at, ...(!person.headline?.trim() && state.headline ? { headline: state.headline } : {}),
  }).eq("id", person.id), "record the read on the person");
  return {
    status: "done", reason: `Read ${state.posts ?? 0} posts.`,
    result: { read_id: state.read_id, posts: state.posts ?? 0, images: imagesCopied, learn_queued: learn.queued, usd: totalUsd(state.runs) },
    payload: { ...base, state: null },
  };
}

/** The image types a candidate may be, told by their first bytes. */
function imageType(b: Uint8Array): { ext: string; contentType: string } | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: "jpg", contentType: "image/jpeg" };
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { ext: "png", contentType: "image/png" };
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return { ext: "webp", contentType: "image/webp" };
  if (b.length >= 4 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return { ext: "gif", contentType: "image/gif" };
  return null;
}

/** One candidate copied, or false: a failed fetch or upload is skipped and never fails the read. */
async function copyImage(deps: TlReadDeps, url: string, path: string): Promise<boolean> {
  try {
    const bytes = await deps.fetchImage(url);
    const type = bytes ? imageType(bytes) : null;
    if (!bytes || !type) return false;
    const { error } = await deps.storage.from(BUCKET).upload(`${path}.${type.ext}`, bytes, { contentType: type.contentType, upsert: true });
    if (error) throw new Error(error.message);
    return true;
  } catch (e) {
    console.warn(`[thought-leadership] candidate ${path} not copied:`, e instanceof Error ? e.message : String(e));
    return false;
  }
}

/** Empties the candidates folder, so the learning job sees this read's images only. A storage error leaves it as it is. */
async function clearFolder(storage: Storage, folder: string): Promise<void> {
  try {
    const { data, error } = await storage.from(BUCKET).list(folder, { limit: 100 });
    if (error) throw new Error(error.message);
    const paths = ((data ?? []) as Array<{ name: string; id: string | null }>).filter((f) => f.id !== null && f.name).map((f) => `${folder}/${f.name}`);
    if (!paths.length) return;
    const removed = await storage.from(BUCKET).remove(paths);
    if (removed.error) throw new Error(removed.error.message);
  } catch (e) {
    console.warn(`[thought-leadership] candidates in ${folder} not cleared:`, e instanceof Error ? e.message : String(e));
  }
}

const IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_WAIT_MS = 15_000;

/** An image from LinkedIn's media hosts (never elsewhere, redirects included), at most 10 MB, or null. */
export async function fetchLinkedInImage(url: string): Promise<Uint8Array | null> {
  if (!isLinkedInMediaUrl(url)) return null;
  try {
    const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(IMAGE_WAIT_MS) });
    if (!res.ok || (res.url && !isLinkedInMediaUrl(res.url))) return null;
    if (!String(res.headers.get("content-type") ?? "").startsWith("image/")) return null;
    if (Number(res.headers.get("content-length") ?? 0) > IMAGE_BYTES) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    return bytes.length > 0 && bytes.length <= IMAGE_BYTES ? bytes : null;
  } catch {
    return null;
  }
}

const totalUsd = (runs: RunRecord[]) => {
  const known = runs.map((r) => r.usd).filter((u): u is number => u !== null);
  return known.length ? Math.round(known.reduce((s, u) => s + u, 0) * 10_000) / 10_000 : null;
};

async function saveRuns(db: Db, state: TlReadState) {
  must(await db.from("tl_reads").update({ runs: state.runs, usd: totalUsd(state.runs) }).eq("id", state.read_id), "record the read's runs");
}

async function finishRead(db: Db, readId: string, o: { status: string; reason?: string; runs: RunRecord[] }, now: Date) {
  must(await db.from("tl_reads").update({
    status: o.status, reason: o.reason ?? null, runs: o.runs, usd: totalUsd(o.runs), finished_at: now.toISOString(),
  }).eq("id", readId), "finish the read");
}

/** The person's posts, upserted on (person_id, key): a post read before keeps its row, its angle and topic, and gains new counts. */
async function storePosts(db: Db, person: PersonRow, posts: PersonPost[], now: Date) {
  const at = now.toISOString();
  const unique = [...new Map(posts.map((p) => [p.key, p])).values()];
  for (let i = 0; i < unique.length; i += CHUNK) {
    const rows = unique.slice(i, i + CHUNK).map((p) => ({
      person_id: person.id, client_id: person.client_id, key: p.key, published_at: p.publishedAt, url: p.url, text: p.text.slice(0, TEXT_CHARS),
      format: p.format, reactions: p.reactions, comments: p.comments, reposts: p.reposts, read_at: at,
    }));
    must(await db.from("tl_person_posts").upsert(rows, { onConflict: "person_id,key" }), "store the posts");
  }
}
