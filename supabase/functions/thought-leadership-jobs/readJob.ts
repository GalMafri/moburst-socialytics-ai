// tl_read: a person's LinkedIn posts, start then look, never holding the worker (spec 8.1).

import { type ApifyClient, ApifyTokenMissing, ApifyTokenRefused, isFinalRunStatus } from "../_shared/apify/client.ts";
import type { JobOutcome, ScheduledJob } from "../_shared/scheduled-jobs/types.ts";
import { queueJob, releaseReading, stillRunnable } from "./jobs.ts";
import { matchPieces } from "./results.ts";
import { carried, must } from "./util.ts";
import { isLinkedInMediaUrl, isUploadedPhoto, PAGE_POSTS_ACTOR, pagePostsInput, type PersonPost, personPosts, type PersonProfile, personProfile, POSTS_ACTOR, postsInput, PROFILE_ACTOR, profileInput } from "./reader.ts";

// deno-lint-ignore no-explicit-any
type Db = any;
// deno-lint-ignore no-explicit-any
type Storage = any;

export const TL_READ_FEATURE = "tl.read";
// Three years at most 100 posts: a year held 2 of Jonathan Wolf's posts and none of his on housing policy (3 Dec 2026).
export const FIRST_READ_DAYS = 3 * 365;
export const READ_MAX_POSTS = 100;
/** The weekly results read: posts older than this no longer change (only: "results", 23 Dec 2026). */
export const RESULTS_READ_DAYS = 180;
export const LOOK_AGAIN_MINUTES = 3;
export const GIVE_UP_MINUTES = 60;
export const RUN_RETRIES = 2;
export const MAX_LOOK_IMAGES = 8;
/**
 * Where a read keeps a person's post images (bucket design-references), replaced by each read. The learning reads them and
 * leaves them, so a later look-only learning (the upgrade sweep) needs no paid read (8 Dec 2026).
 */
export const SOURCES = (clientId: string, personId: string) => `${clientId}/people/${personId}/sources`;

const BUCKET = "design-references";
/** Where the screens show images from (useThoughtLeadership.ts tlImageUrl). */
const PHOTO_BUCKET = "generated-media";
const DAY = 86_400_000;
const TEXT_CHARS = 5000;
const MAX_ITEMS = 2000;
const CHUNK = 200;
// only: "look" and upgrade: true come from the look upgrade sweep and pass on to the learning (8 Dec 2026).
// only: "results" is the weekly read of new posts and counts (23 Dec 2026): no profile, no images, nothing on the person.
const CARRIED = ["person_id", "requested_by", "requested_by_staff", "scheduled", "only", "upgrade"] as const;

export interface RunRecord {
  actor: string;
  run_id: string;
  status: string;
  usd: number | null;
}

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
  /** The author's LinkedIn profile photo; its address expires, so the images stage keeps a copy. */
  photo?: string | null;
  /** The profile run started beside the posts run; its answer is read once the posts are in. */
  profile_run_id?: string | null;
  about?: string | null;
  title?: string | null;
  /** A company page's name, from its posts. */
  name?: string | null;
  /** Started as the weekly results read: the last 180 days, no profile. */
  results?: boolean;
}

export interface TlReadDeps {
  now(): Date;
  apify(job: ScheduledJob): ApifyClient;
  fetchImage(url: string): Promise<Uint8Array | null>;
  storage: Storage;
}

interface PersonRow { id: string; client_id: string; linkedin_slug: string; kind?: string | null; full_name?: string | null; headline: string | null; about: string | null; role: string | null; photo_path?: string | null; last_good_read_at: string | null; status?: string }

const later = (now: Date, minutes: number) => new Date(now.getTime() + minutes * 60_000).toISOString();
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export async function runTlRead(db: Db, job: ScheduledJob, deps: TlReadDeps): Promise<JobOutcome> {
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  let base = carried(payload, CARRIED);
  let state = (payload.state ?? null) as TlReadState | null;
  const now = deps.now();
  if (typeof payload.person_id !== "string" || !payload.person_id) return { status: "failed", reason: "The job names no person." };

  const stop = await stillRunnable(db, job, {});
  if (stop) {
    if (state) await finishRead(db, state.read_id, { status: "skipped", reason: stop, runs: state.runs }, now);
    if (stop !== "archived" && stop !== "client_mismatch") await releaseReading(db, payload.person_id);
    return { status: "skipped", reason: stop, payload: { ...base, state: null } };
  }
  const person = must(await db.from("tl_people").select("id, client_id, linkedin_slug, kind, full_name, headline, about, role, photo_path, last_good_read_at, status").eq("id", payload.person_id).maybeSingle(), "read the person") as PersonRow | null;
  if (!person) return { status: "skipped", reason: "archived", payload: { ...base, state: null } };

  // The team asked for a read while the weekly one ran or waited: a short read with no profile is not that read, so the
  // full one starts here (review, 23 Dec 2026). The posts the weekly one brought are kept.
  if (base.only === "results" && person.status === "reading" && (!state || (state.results && state.stage === "images"))) {
    if (state) await finishRead(db, state.read_id, { status: "done", runs: state.runs }, now);
    const { only: _only, ...full } = base;
    base = full;
    state = null;
  }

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
  await releaseReading(db, person.id);
  return { status: "skipped", reason, payload: { ...base, state: null } };
}

/** A company page is read with the company posts reader, and has no profile to read. */
const isPage = (person: PersonRow) => person.kind === "page";
const postsActor = (person: PersonRow) => (isPage(person) ? PAGE_POSTS_ACTOR : POSTS_ACTOR);

async function startRun(apify: ApifyClient, person: PersonRow, since: string) {
  const actor = postsActor(person);
  const input = isPage(person) ? pagePostsInput(person.linkedin_slug, since, READ_MAX_POSTS) : postsInput(person.linkedin_slug, since, READ_MAX_POSTS);
  return await apify.startRun(actor.id, input, { timeoutSecs: actor.timeoutSecs, memoryMbytes: actor.memoryMbytes });
}

/** The profile run is extra: a refusal leaves the read to the posts. */
async function startProfile(apify: ApifyClient, person: PersonRow) {
  try {
    return await apify.startRun(PROFILE_ACTOR.id, profileInput(person.linkedin_slug), { timeoutSecs: PROFILE_ACTOR.timeoutSecs, memoryMbytes: PROFILE_ACTOR.memoryMbytes });
  } catch (e) {
    if (e instanceof ApifyTokenMissing || e instanceof ApifyTokenRefused) throw e;
    console.warn(`[thought-leadership] ${person.linkedin_slug} profile not read:`, e instanceof Error ? e.message : String(e));
    return null;
  }
}

/** The profile run's answer, once the posts are in; a run still going, failed or unreadable gives nothing. */
async function readProfile(apify: ApifyClient, person: PersonRow, state: TlReadState): Promise<{ profile: PersonProfile | null; runs: RunRecord[] }> {
  const id = state.profile_run_id;
  if (!id) return { profile: null, runs: state.runs };
  try {
    const run = await apify.getRun(id, { waitSecs: 20 });
    const runs = state.runs.map((r) => (r.run_id === id ? { ...r, status: String(run.status), usd: num(run.usageTotalUsd) } : r));
    if (run.status !== "SUCCEEDED") {
      console.warn(`[thought-leadership] ${person.linkedin_slug} profile run ${run.status}`);
      return { profile: null, runs };
    }
    return { profile: personProfile(await apify.datasetItems(run.defaultDatasetId, { maxItems: 10 }), person.linkedin_slug), runs };
  } catch (e) {
    console.warn(`[thought-leadership] ${person.linkedin_slug} profile not read:`, e instanceof Error ? e.message : String(e));
    return { profile: null, runs: state.runs };
  }
}

async function start(db: Db, job: ScheduledJob, person: PersonRow, apify: ApifyClient, base: Record<string, unknown>, now: Date): Promise<JobOutcome> {
  const results = base.only === "results";
  const since = new Date(now.getTime() - (results ? RESULTS_READ_DAYS : FIRST_READ_DAYS) * DAY).toISOString().slice(0, 10);
  const read = must(await db.from("tl_reads").insert({
    person_id: person.id, client_id: job.client_id, job_id: job.id, status: "running", runs: [], started_at: now.toISOString(),
  }).select("id").single(), "record the read") as { id: string };
  const runs: RunRecord[] = [];
  try {
    const run = await startRun(apify, person, since);
    runs.push({ actor: postsActor(person).name, run_id: run.id, status: run.status, usd: null });
    // The profile run is extra: whatever stops it leaves the posts run, already started, to be collected.
    const profile = isPage(person) || results ? null : await startProfile(apify, person).catch((e) => {
      console.warn(`[thought-leadership] ${person.linkedin_slug} profile not started:`, e instanceof Error ? e.message : String(e));
      return null;
    });
    if (profile) runs.push({ actor: PROFILE_ACTOR.name, run_id: profile.id, status: profile.status, usd: null });
    const state: TlReadState = { read_id: read.id, stage: "posts", run_id: run.id, run_started_at: now.toISOString(), tries: 0, since, profile_run_id: profile?.id ?? null, runs, ...(results ? { results: true } : {}) };
    await saveRuns(db, state);
    return lookAgain(person, base, state, now, true);
  } catch (e) {
    // The job throws and is tried again from the start with a row of its own: this one is closed, never left "running".
    const token = e instanceof ApifyTokenMissing || e instanceof ApifyTokenRefused;
    const reason = e instanceof ApifyTokenRefused ? "apify_refused" : e instanceof ApifyTokenMissing ? "no_apify_token" : "start_failed";
    try {
      await finishRead(db, read.id, { status: token ? "skipped" : "failed", reason, runs }, now);
    } catch (closing) {
      console.warn(`[thought-leadership] read ${read.id} not closed:`, closing instanceof Error ? closing.message : String(closing));
    }
    throw e;
  }
}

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
  if (items && items.length && items.every((i) => !!i && typeof i === "object" && (i as { error?: unknown }).error)) {
    items = null;
    status = "ERROR";
  }
  if (!items) return await again(db, person, apify, base, { ...state, runs }, now, status);

  const { posts: all, author, others } = personPosts(items, person.linkedin_slug, isPage(person) ? "page" : "person");
  // Only someone else's posts: the profile was not read.
  if (!all.length && others) return await failRead(db, person, base, { ...state, runs }, "posts_by_someone_else", now);
  const posts = all.filter((p) => p.publishedAt.slice(0, 10) >= state.since);
  await storePosts(db, person, posts, now);
  await tiePieces(db, person, now);
  const read = await readProfile(apify, person, { ...state, runs });
  const p = read.profile;
  const next: TlReadState = {
    ...state, stage: "images", runs: read.runs, posts: posts.length, headline: author.headline ?? p?.headline ?? null, images: candidates(posts),
    photo: p?.photo ?? author.photo, about: p?.about ?? null, title: p?.title ?? null, ...(isPage(person) ? { name: author.name } : {}),
  };
  await saveRuns(db, next);
  return lookAgain(person, base, next, now, true, 0);
}

async function again(db: Db, person: PersonRow, apify: ApifyClient, base: Record<string, unknown>, state: TlReadState, now: Date, status: string): Promise<JobOutcome> {
  if (state.tries < RUN_RETRIES) {
    const run = await startRun(apify, person, state.since);
    const next: TlReadState = {
      ...state, run_id: run.id, run_started_at: now.toISOString(), tries: state.tries + 1,
      runs: [...state.runs, { actor: postsActor(person).name, run_id: run.id, status: run.status, usd: null }],
    };
    await saveRuns(db, next);
    return lookAgain(person, base, next, now, true);
  }
  return await failRead(db, person, base, state, `posts_run_${status.toLowerCase().replace(/-/g, "_")}`, now);
}

async function failRead(db: Db, person: PersonRow, base: Record<string, unknown>, state: TlReadState, reason: string, now: Date): Promise<JobOutcome> {
  await finishRead(db, state.read_id, { status: "failed", reason, runs: state.runs }, now);
  // A sweep's failed read leaves the person as it was (the look upgrade marks its try on the look).
  if (!(base.only && person.status !== "reading")) must(await db.from("tl_people").update({ last_read_at: now.toISOString() }).eq("id", person.id), "record the failed read on the person");
  await releaseReading(db, person.id, "read_failed");
  console.warn(`[thought-leadership] ${person.linkedin_slug} read failed: ${reason}`);
  return { status: "done", reason: `Read failed: ${reason}.`, result: { read_id: state.read_id, failed: reason }, payload: { ...base, state: null } };
}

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
  // The system's own reads (the look upgrade, the weekly results) change no date or detail on the person, unless the team
  // asked for a read meanwhile (the person is reading), when it is that read and its learning is the full one.
  // A weekly read taken over never comes here: runTlRead starts the full one.
  const quiet = (base.only === "look" || base.only === "results") && person.status !== "reading";
  const resultsOnly = quiet && base.only === "results";
  const folder = SOURCES(job.client_id, person.id);
  const urls = resultsOnly ? [] : (state.images ?? []).filter(isLinkedInMediaUrl).slice(0, MAX_LOOK_IMAGES);
  const copied = await Promise.all(urls.map((url, i) => copyImage(deps, url, `${folder}/${i + 1}`)));
  const imagesCopied = copied.filter(Boolean).length;
  // This read's images replace the last read's; when none could be copied, the last read's stay (review, 8 Dec 2026).
  if (!resultsOnly && (imagesCopied || !urls.length)) await clearFolder(deps.storage, folder, new Set(copied.filter((p): p is string => !!p)));
  // A read that finds no photo, or cannot fetch it, leaves the one the person has; a photo the team uploaded stays.
  const photo = !quiet && state.photo && isLinkedInMediaUrl(state.photo) && !isUploadedPhoto(person.photo_path) ? await copyImage(deps, state.photo, `${job.client_id}/people/${person.id}/photo`, PHOTO_BUCKET) : null;

  const learnPayload: Record<string, unknown> = { person_id: person.id };
  for (const k of ["requested_by", "requested_by_staff", "scheduled", ...(quiet ? ["only", "upgrade"] as const : [])] as const) if (base[k] !== undefined) learnPayload[k] = base[k];
  if (!resultsOnly) learnPayload.images_found = urls.length;
  const learn = await queueJob(db, "tl_learn", job.client_id, learnPayload, now);

  await finishRead(db, state.read_id, { status: "done", runs: state.runs }, now);
  const at = now.toISOString();
  if (!quiet) must(await db.from("tl_people").update({
    last_read_at: at, last_good_read_at: at, ...(!person.headline?.trim() && state.headline ? { headline: state.headline } : {}), ...(photo ? { photo_path: photo } : {}),
    // About and title fill what is empty: what the team wrote stays.
    ...(!person.about?.trim() && state.about ? { about: state.about } : {}), ...(!person.role?.trim() && state.title ? { role: state.title } : {}),
    ...(!person.full_name?.trim() && state.name ? { full_name: state.name } : {}),
  }).eq("id", person.id), "record the read on the person");
  return {
    status: "done", reason: `Read ${state.posts ?? 0} posts.`,
    result: { read_id: state.read_id, posts: state.posts ?? 0, images: imagesCopied, learn_queued: learn.queued, usd: totalUsd(state.runs) },
    payload: { ...base, state: null },
  };
}

function imageType(b: Uint8Array): { ext: string; contentType: string } | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: "jpg", contentType: "image/jpeg" };
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { ext: "png", contentType: "image/png" };
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return { ext: "webp", contentType: "image/webp" };
  if (b.length >= 4 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return { ext: "gif", contentType: "image/gif" };
  return null;
}

/** Copies an image to `path` plus its type's extension; gives the stored path, or null when it could not be copied. */
async function copyImage(deps: TlReadDeps, url: string, path: string, bucket = BUCKET): Promise<string | null> {
  try {
    const bytes = await deps.fetchImage(url);
    const type = bytes ? imageType(bytes) : null;
    if (!bytes || !type) return null;
    const { error } = await deps.storage.from(bucket).upload(`${path}.${type.ext}`, bytes, { contentType: type.contentType, upsert: true });
    if (error) throw new Error(error.message);
    return `${path}.${type.ext}`;
  } catch (e) {
    console.warn(`[thought-leadership] image ${path} not copied:`, e instanceof Error ? e.message : String(e));
    return null;
  }
}

/** Removes the folder's files, except those in keep. */
async function clearFolder(storage: Storage, folder: string, keep: Set<string> = new Set()): Promise<void> {
  try {
    const { data, error } = await storage.from(BUCKET).list(folder, { limit: 100 });
    if (error) throw new Error(error.message);
    const paths = ((data ?? []) as Array<{ name: string; id: string | null }>).filter((f) => f.id !== null && f.name).map((f) => `${folder}/${f.name}`).filter((p) => !keep.has(p));
    if (!paths.length) return;
    const removed = await storage.from(BUCKET).remove(paths);
    if (removed.error) throw new Error(removed.error.message);
  } catch (e) {
    console.warn(`[thought-leadership] images in ${folder} not cleared:`, e instanceof Error ? e.message : String(e));
  }
}

const IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_WAIT_MS = 15_000;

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

// The runs are also on the job's own state, which the retry reads: failing to note them on the read row must never throw
// after a paid run has started, or the retry would start (and pay for) another.
async function saveRuns(db: Db, state: TlReadState) {
  try {
    must(await db.from("tl_reads").update({ runs: state.runs, usd: totalUsd(state.runs) }).eq("id", state.read_id), "record the read's runs");
  } catch (e) {
    console.warn(`[thought-leadership] read ${state.read_id}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

async function finishRead(db: Db, readId: string, o: { status: string; reason?: string; runs: RunRecord[] }, now: Date) {
  must(await db.from("tl_reads").update({
    status: o.status, reason: o.reason ?? null, runs: o.runs, usd: totalUsd(o.runs), finished_at: now.toISOString(),
  }).eq("id", readId), "finish the read");
}

/** Ties posts written here to their pieces. Extra to the read: a failure waits for the next one, never costs a paid run. */
async function tiePieces(db: Db, person: PersonRow, now: Date): Promise<void> {
  try {
    await matchPieces(db, person.id, now);
  } catch (e) {
    console.warn(`[thought-leadership] ${person.linkedin_slug} posts not matched to pieces:`, e instanceof Error ? e.message : String(e));
  }
}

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
