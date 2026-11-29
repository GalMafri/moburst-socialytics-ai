// supabase/functions/thought-leadership/learn/learnJob.ts
//
// What a person's posts teach, as one tl_learn job of the scheduled-jobs
// worker (spec: docs/superpowers/specs/2026-11-29-thought-leadership-design.md,
// section 8.3), and the tl_pref job that merges people's edits and notes into
// the person's preferences (section 8.8).
//
// tl_learn runs one stage per job run, with at most one model call
// (claude-opus-5-5, through the injected `ask`, which index.ts wires to
// anthropicMessages with the person's wait):
//
//   voice   tl.voice: the person's posts as one platform, LinkedIn, through
//           the client voice's prompt and parsers. Fewer than COPY_MIN_POSTS
//           usable posts: no call, and no voice (the draft falls back).
//   angles  tl.angles: an angle and a topic for each post that has none,
//           ANGLE_BATCH posts per run, written on the post rows.
//   topics  tl.topics: 4 to 8 topics from the typed profile, the angles,
//           what performs, the company's pillars and what Trends already
//           stored from LinkedIn searches (no extra run).
//   look    tl.look: the candidate images the read copied, in one call,
//           each marked graphic or photo, and the graphics' style. Only the
//           graphics move to people/<personId>/; the candidates are deleted.
//           No candidates: no call, no look. Only photos: no look.
//   finish  no call: performance, then voice, topics, look, angles_built_at
//           and last_good_read_at written together, the person `ready`
//           (while still `reading`), and the first tl_plan queued when the
//           person has no pieces.
//
// What a stage learns is carried in payload.state and written at finish, so
// a learning that fails half way never leaves half a person: a person is
// never `ready` without a voice, or with no voice only when their posts are
// too few. What people corrected is never overwritten: pinned, added and
// dropped topics (re-read at finish), voice corrections (voice.corrections,
// kept) and preferences (never written here).
//
// Every run starts with stillRunnable (spend, switch, archive, client); the
// door has swept the client already. A stage that moves on answers
// { status: "queued", available_at: now, resetAttempts: true, payload }, and
// every payload keeps person_id and who asked. A model call that fails, is
// cut off or cannot be read is tried again (queued, the attempt counted)
// while attempts remain; after the last, a person who has a voice or topics
// from an earlier learning goes back to `ready` with what they had, anyone
// else becomes `read_failed`. A database error is thrown, so the worker
// tries the job again with the payload it had.

import { costCtx } from "../../_shared/paid/index.ts";
import type { CostContext } from "../../_shared/cost/context.ts";
import type { AnthropicResult } from "../../_shared/anthropic.ts";
import { answerText, replySample, roomFor } from "../../_shared/anthropicReply.ts";
import { COPY_MODEL } from "../../_shared/voice/load.ts";
import { parseMergeOps, type PlatformVoice, type Preference, type VoiceExample } from "../../_shared/voice/voice.ts";
import { type DesignStyleSynthesis, flattenSynthesis } from "../../_shared/design-prompts/flattenSynthesis.ts";
import type { JobOutcome, ScheduledJob } from "../../_shared/scheduled-jobs/types.ts";
import { learnedBefore, queueJob, stillRunnable } from "../jobs.ts";
import type { PersonPost } from "../reader.ts";
import { engagement, performanceOf } from "./performance.ts";
import {
  anglesPrompt, type LearnPost, lookPrompt, mergeTopics, parseAngles, parseLook, parseTopics, parseVoice, PLATFORM, prefPrompt, readableOps, type Signal,
  topicChoices, topicsPrompt, voicePosts, voicePrompt,
} from "./prompts.ts";

// deno-lint-ignore no-explicit-any
type Db = any;
// deno-lint-ignore no-explicit-any
type Storage = any;

export const ANGLE_BATCH = 25;
export const RETRY_MINUTES = 5;
export const FEATURES = { voice: "tl.voice", angles: "tl.angles", topics: "tl.topics", look: "tl.look", preferences: "tl.preferences" } as const;

const BUCKET = "design-references";
/** Images over this size are not sent; the request stays well under the API's limit. */
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_REQUEST_BYTES = 20 * 1024 * 1024;
const FIELD_DAYS = 60;
const FIELD_POSTS = 12;
const ANGLES_IN_TOPICS = 60;
const MAX_SIGNALS = 30;
const CARRIED = ["person_id", "requested_by", "requested_by_staff", "scheduled"] as const;

export type Ask = (cost: CostContext, body: Record<string, unknown>) => Promise<AnthropicResult>;

export interface TlLearnDeps {
  now(): Date;
  /** One model call; index.ts sends it through anthropicMessages with waitMs PERSON_WAIT_MS. */
  ask: Ask;
  /** The storage API (db.storage). */
  storage: Storage;
}

/** The person's voice as stored (tl_people.voice): the client voice's shape, with the corrections people made. */
export interface PersonVoice {
  built_at: string;
  post_count: number;
  platforms: Record<string, PlatformVoice>;
  examples: Record<string, VoiceExample[]>;
  overall?: PlatformVoice;
  corrections?: unknown;
}

export interface PersonLook { synthesis: DesignStyleSynthesis; reference_paths: string[] }

type Stage = "voice" | "angles" | "topics" | "look" | "finish";

/** What the job carries between runs (scheduled_jobs.payload.state). */
export interface TlLearnState {
  stage: Stage;
  /** The learned voice; null when the posts were too few. Set from the angles stage on. */
  voice?: PersonVoice | null;
  /** The learned topic names, with why. Set from the look stage on. */
  topics?: Array<{ name: string; why?: string }> | string[];
  /** The kept graphics' style; null with none. Set at finish. */
  look?: PersonLook | null;
}

interface PersonRow {
  id: string; client_id: string; full_name: string | null; headline: string | null; about: string | null; role: string | null; expertise: string | null;
  status: string; voice: PersonVoice | null; topics: unknown; look: PersonLook | null;
}

const must = <T>(r: { data: T; error: { message: string } | null }, what: string): T => {
  if (r.error) throw new Error(`Could not ${what}: ${r.error.message}`);
  return r.data;
};

function carried(payload: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of CARRIED) if (payload[k] !== undefined) out[k] = payload[k];
  return out;
}

const later = (now: Date, minutes: number) => new Date(now.getTime() + minutes * 60_000).toISOString();

/** A model call that did not give an answer: said in words for the job's reason. */
class NoAnswer extends Error {}

async function call(deps: { ask: Ask }, job: ScheduledJob, clientId: string, feature: string, body: Record<string, unknown>): Promise<string> {
  let reply: AnthropicResult;
  try {
    reply = await deps.ask(costCtx({ clientId, feature, actor: "schedule", executionId: job.id }), { model: COPY_MODEL, ...body });
  } catch (e) {
    throw new NoAnswer(`the call failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300));
  }
  const text = answerText(reply);
  if (!text.trim()) throw new NoAnswer(replySample(reply) || "the reply was empty");
  return text;
}

const userMessage = (content: unknown) => ({ messages: [{ role: "user", content }] });

// ── tl_learn ────────────────────────────────────────────────────────────────

export async function runTlLearn(db: Db, job: ScheduledJob, deps: TlLearnDeps): Promise<JobOutcome> {
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  const base = carried(payload);
  const now = deps.now();
  if (typeof payload.person_id !== "string" || !payload.person_id) return { status: "failed", reason: "The job names no person." };
  const state: TlLearnState = (payload.state as TlLearnState | null) ?? { stage: "voice" };

  const stop = await stillRunnable(db, job, {});
  if (stop) {
    // An archived person or one filed under another client is never touched; anyone who learned before keeps working.
    if (stop !== "archived" && stop !== "client_mismatch") await backToReadyIfLearned(db, payload.person_id);
    return { status: "skipped", reason: stop, payload: { ...base, state: null } };
  }
  const person = must(await db.from("tl_people").select("id, client_id, full_name, headline, about, role, expertise, status, voice, topics, look").eq("id", payload.person_id).maybeSingle(), "read the person") as PersonRow | null;
  if (!person) return { status: "skipped", reason: "archived", payload: { ...base, state: null } };

  try {
    switch (state.stage) {
      case "voice": return await voiceStage(db, job, deps, person, base, now);
      case "angles": return await anglesStage(db, job, deps, person, base, state, now);
      case "topics": return await topicsStage(db, job, deps, person, base, state, now);
      case "look": return await lookStage(job, deps, person, base, state, now);
      case "finish": return await finish(db, job, deps, person, base, state, now);
      default: return { status: "failed", reason: `Unknown learning stage ${String(state.stage)}.`, payload: { ...base, state: null } };
    }
  } catch (e) {
    if (!(e instanceof NoAnswer)) throw e;
    return await learningFailed(db, job, person, base, state, e.message, now);
  }
}

function next(person: PersonRow, base: Record<string, unknown>, state: TlLearnState, now: Date): JobOutcome {
  return { status: "queued", reason: `Learning from ${person.full_name ?? "the person"}: ${state.stage} next.`, available_at: now.toISOString(), resetAttempts: true, payload: { ...base, state } };
}

async function backToReadyIfLearned(db: Db, personId: string): Promise<void> {
  const p = must(await db.from("tl_people").select("id, status, voice, topics").eq("id", personId).maybeSingle(), "read the person") as { status: string; voice: unknown; topics: unknown } | null;
  if (p?.status === "reading" && learnedBefore(p)) must(await db.from("tl_people").update({ status: "ready" }).eq("id", personId).eq("status", "reading"), "send the person back to ready");
}

/** A stage's call gave no answer: tried again while attempts remain, else the learning failed (R16). */
async function learningFailed(db: Db, job: ScheduledJob, person: PersonRow, base: Record<string, unknown>, state: TlLearnState, why: string, now: Date): Promise<JobOutcome> {
  const reason = `Learning stopped at ${state.stage}: ${why}`;
  if (job.attempts < job.max_attempts) return { status: "queued", reason, available_at: later(now, RETRY_MINUTES), payload: { ...base, state } };
  const status = learnedBefore(person) ? "ready" : "read_failed";
  must(await db.from("tl_people").update({ status }).eq("id", person.id).eq("status", "reading"), "record the failed learning");
  console.warn(`[thought-leadership] learning ${person.id} failed: ${reason}`);
  return { status: "failed", reason, payload: { ...base, state: null } };
}

interface PostRow {
  id: string; published_at: string | null; url: string | null; text: string | null; format: string | null;
  reactions: number | null; comments: number | null; reposts: number | null; angle: string | null; topic: string | null;
}

async function personPosts(db: Db, personId: string): Promise<PostRow[]> {
  return (must(await db.from("tl_person_posts").select("id, published_at, url, text, format, reactions, comments, reposts, angle, topic").eq("person_id", personId), "read the posts") ?? []) as PostRow[];
}

const learnPost = (r: PostRow): LearnPost => ({ id: r.id, publishedAt: r.published_at ?? "", text: r.text ?? "", format: r.format ?? "text", url: r.url });

async function voiceStage(db: Db, job: ScheduledJob, deps: TlLearnDeps, person: PersonRow, base: Record<string, unknown>, now: Date): Promise<JobOutcome> {
  const rows = (await personPosts(db, person.id)).filter((r) => r.published_at);
  const sample = voicePosts(rows.map(learnPost));
  const prompt = voicePrompt(person.full_name, sample);
  // Too few posts: no call, no voice; the draft writes from the typed profile and the company's voice.
  if (!prompt) return next(person, base, { stage: "angles", voice: null }, now);
  const parsed = parseVoice(await call(deps, job, person.client_id, FEATURES.voice, { max_tokens: roomFor(6000), ...userMessage(prompt) }));
  if (!parsed) throw new NoAnswer("the voice could not be read");
  const best = [...rows].filter((r) => (r.text ?? "").trim().length >= 20).sort((a, b) => (engagementOf(b) - engagementOf(a))).slice(0, 3);
  const voice: PersonVoice = {
    built_at: now.toISOString(),
    post_count: sample.length,
    platforms: { [PLATFORM]: (parsed.linkedin ?? parsed.overall)! },
    examples: { [PLATFORM]: best.map((r) => ({ text: (r.text ?? "").trim().slice(0, 600), date: String(r.published_at).slice(0, 10), link: r.url, format: r.format ?? "text" })) },
    ...(parsed.overall ? { overall: parsed.overall } : {}),
  };
  return next(person, base, { stage: "angles", voice }, now);
}

const engagementOf = (r: PostRow) => engagement(r) ?? 0;

async function anglesStage(db: Db, job: ScheduledJob, deps: TlLearnDeps, person: PersonRow, base: Record<string, unknown>, state: TlLearnState, now: Date): Promise<JobOutcome> {
  const waiting = (await personPosts(db, person.id)).filter((r) => r.angle == null).sort((a, b) => String(b.published_at ?? "").localeCompare(String(a.published_at ?? "")));
  if (!waiting.length) return next(person, base, { ...state, stage: "topics" }, now);
  // A post with no text has no angle to find: marked done ("") without a call, so it is never asked about again.
  const empty = waiting.filter((r) => !(r.text ?? "").trim());
  for (const r of empty) must(await db.from("tl_person_posts").update({ angle: "", topic: null }).eq("id", r.id), "mark a post with no text");
  const batch = waiting.filter((r) => (r.text ?? "").trim()).slice(0, ANGLE_BATCH);
  if (!batch.length) return next(person, base, { ...state, stage: "angles" }, now);
  const reply = await call(deps, job, person.client_id, FEATURES.angles, { max_tokens: roomFor(batch.length * 100), ...userMessage(anglesPrompt(person.full_name, batch.map(learnPost))) });
  const angles = parseAngles(reply, batch.map((r) => r.id));
  if (!angles.size) throw new NoAnswer("no angle could be read");
  for (const r of batch) {
    // A post the reply skipped is marked done (""), so the batches always move on.
    const a = angles.get(r.id) ?? { angle: "", topic: null };
    must(await db.from("tl_person_posts").update({ angle: a.angle, topic: a.topic }).eq("id", r.id), "store a post's angle");
  }
  return next(person, base, { ...state, stage: "angles" }, now);
}

interface ClientRow { name: string | null; content_pillars: unknown }

const pillarNames = (v: unknown): string[] =>
  (Array.isArray(v) ? v : []).map((p) => (typeof p === "string" ? p : p && typeof p === "object" ? String((p as { name?: unknown }).name ?? "") : "")).map((s) => s.trim()).filter(Boolean);

async function topicsStage(db: Db, job: ScheduledJob, deps: TlLearnDeps, person: PersonRow, base: Record<string, unknown>, state: TlLearnState, now: Date): Promise<JobOutcome> {
  const rows = await personPosts(db, person.id);
  const client = must(await db.from("clients").select("name, content_pillars").eq("id", person.client_id).maybeSingle(), "read the client") as ClientRow | null;
  // What people in the field discuss: the LinkedIn posts Trends already stored and kept for this client. No run here.
  const field = (must(await db.from("trend_posts").select("text, why, engagement, created_at").eq("client_id", person.client_id).eq("platform", "linkedin").eq("kept", true)
    .gt("created_at", new Date(now.getTime() - FIELD_DAYS * 86_400_000).toISOString()).order("engagement", { ascending: false }).limit(FIELD_POSTS), "read the field's LinkedIn posts") ?? []) as
    Array<{ text: string | null; why: string | null }>;
  const choices = topicChoices(person.topics);
  const angles = rows.filter((r) => r.angle).sort((a, b) => String(b.published_at ?? "").localeCompare(String(a.published_at ?? ""))).slice(0, ANGLES_IN_TOPICS)
    .map((r) => ({ angle: r.angle!, topic: r.topic }));
  const prompt = topicsPrompt({
    name: person.full_name, headline: person.headline, role: person.role, expertise: person.expertise, about: person.about, company: client?.name ?? null,
    pillars: pillarNames(client?.content_pillars), angles, performance: performanceOf(performancePosts(rows), now).statements.map((s) => s.text),
    kept: choices.kept, dropped: choices.dropped, field: field.filter((f) => (f.text ?? "").trim()).map((f) => ({ text: f.text!, why: f.why })),
  });
  const topics = parseTopics(await call(deps, job, person.client_id, FEATURES.topics, { max_tokens: roomFor(1500), ...userMessage(prompt) }));
  if (!topics.length) throw new NoAnswer("no topic could be read");
  return next(person, base, { ...state, stage: "look", topics }, now);
}

const performancePosts = (rows: PostRow[]) =>
  rows.filter((r) => r.published_at).map((r) => ({
    key: r.id, publishedAt: r.published_at!, url: r.url, text: r.text ?? "", format: (r.format ?? "text") as PersonPost["format"], imageUrls: [], reactions: r.reactions, comments: r.comments, reposts: r.reposts, topic: r.topic,
  }));

function base64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

const mediaType = (path: string) => (/\.png$/i.test(path) ? "image/png" : /\.webp$/i.test(path) ? "image/webp" : /\.gif$/i.test(path) ? "image/gif" : "image/jpeg");

async function listFiles(storage: Storage, folder: string): Promise<string[]> {
  const { data, error } = await storage.from(BUCKET).list(folder, { limit: 100 });
  if (error) throw new Error(`Could not list ${folder}: ${error.message}`);
  return ((data ?? []) as Array<{ name: string; id: string | null }>).filter((f) => f.id !== null && f.name).map((f) => `${folder}/${f.name}`).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

/** Removes files; a storage error is logged and leaves them for the sweep. */
async function removeFiles(storage: Storage, paths: string[], what: string): Promise<void> {
  if (!paths.length) return;
  try {
    const { error } = await storage.from(BUCKET).remove(paths);
    if (error) throw new Error(error.message);
  } catch (e) {
    console.warn(`[thought-leadership] ${what} not removed:`, e instanceof Error ? e.message : String(e));
  }
}

async function lookStage(job: ScheduledJob, deps: TlLearnDeps, person: PersonRow, base: Record<string, unknown>, state: TlLearnState, now: Date): Promise<JobOutcome> {
  const folder = `${person.client_id}/people/${person.id}/candidates`;
  const candidates = await listFiles(deps.storage, folder);
  const images: Array<{ path: string; bytes: Uint8Array }> = [];
  let total = 0;
  for (const path of candidates) {
    try {
      const { data, error } = await deps.storage.from(BUCKET).download(path);
      if (error || !data) continue;
      const bytes = new Uint8Array(await data.arrayBuffer());
      if (!bytes.length || bytes.length > MAX_IMAGE_BYTES || total + bytes.length > MAX_REQUEST_BYTES) continue;
      total += bytes.length;
      images.push({ path, bytes });
    } catch (e) {
      console.warn(`[thought-leadership] candidate ${path} not read:`, e instanceof Error ? e.message : String(e));
    }
  }
  if (!images.length) {
    await removeFiles(deps.storage, candidates, "candidates");
    return next(person, base, { ...state, stage: "finish", look: null }, now);
  }
  const content: unknown[] = [{ type: "text", text: lookPrompt(person.full_name, images.length) }];
  images.forEach((img, i) => {
    content.push({ type: "text", text: `Image ${i + 1}:` });
    content.push({ type: "image", source: { type: "base64", media_type: mediaType(img.path), data: base64(img.bytes) } });
  });
  const parsed = parseLook(await call(deps, job, person.client_id, FEATURES.look, { max_tokens: roomFor(2500), ...userMessage(content) }), images.length);
  if (!parsed) throw new NoAnswer("the images could not be read");
  const graphics = parsed.graphics.map((n) => images[n - 1]);
  if (graphics.length && !flattenSynthesis(parsed.style)) throw new NoAnswer("the graphics' style was not described");

  // Only the graphics move to the person's folder, under this learning's stamp, so the look in use is never overwritten.
  const stamp = now.getTime().toString(36);
  const kept: string[] = [];
  for (const g of graphics) {
    const to = `${person.client_id}/people/${person.id}/look-${stamp}-${g.path.split("/").pop()}`;
    const { error } = await deps.storage.from(BUCKET).upload(to, g.bytes, { contentType: mediaType(g.path), upsert: true });
    if (error) throw new Error(`Could not keep the graphic ${g.path}: ${error.message}`);
    kept.push(to);
  }
  await removeFiles(deps.storage, candidates, "candidates");
  const look: PersonLook | null = kept.length
    ? { synthesis: { ...parsed.style, synthesized_at: now.toISOString(), source_count: kept.length }, reference_paths: kept }
    : null;
  return next(person, base, { ...state, stage: "finish", look }, now);
}

async function finish(db: Db, job: ScheduledJob, deps: TlLearnDeps, person: PersonRow, base: Record<string, unknown>, state: TlLearnState, now: Date): Promise<JobOutcome> {
  const rows = await personPosts(db, person.id);
  const perf = performanceOf(performancePosts(rows), now);
  const at = now.toISOString();
  // What people corrected stays: the voice's corrections, and the pinned, added and dropped topics as they are now.
  const corrections = person.voice?.corrections;
  const hasCorrections = corrections != null && !(Array.isArray(corrections) && !corrections.length);
  const voice: PersonVoice | null = state.voice
    ? { ...state.voice, ...(hasCorrections ? { corrections } : {}) }
    : hasCorrections ? { built_at: at, post_count: 0, platforms: {}, examples: {}, corrections } : null;
  const learned = (state.topics ?? []).map((t) => (typeof t === "string" ? { name: t } : t));
  const topics = mergeTopics(person.topics, learned);
  const look = state.look ?? null;

  must(await db.from("tl_people").update({
    voice, topics, look, performance: { ...perf, posts: rows.length, built_at: at }, angles_built_at: at, last_good_read_at: at,
  }).eq("id", person.id), "store what was learned");
  must(await db.from("tl_people").update({ status: "ready" }).eq("id", person.id).eq("status", "reading"), "mark the person ready");

  // The earlier look's graphics go once the new look replaces them.
  const old = (person.look?.reference_paths ?? []).filter((p) => !(look?.reference_paths ?? []).includes(p));
  await removeFiles(deps.storage, old, "the earlier look");

  let planQueued = false;
  const pieces = must(await db.from("tl_pieces").select("id").eq("person_id", person.id).limit(1), "read the person's pieces") as unknown[] | null;
  if (!pieces?.length) planQueued = (await queueJob(db, "tl_plan", job.client_id, { ...base, person_id: person.id }, now)).queued;

  return {
    status: "done",
    reason: `Learned from ${rows.length} posts.`,
    result: { posts: rows.length, voice: !!state.voice, topics: topics.filter((t) => t.state !== "dropped").length, graphics: look?.reference_paths.length ?? 0, statements: perf.statements.length, plan_queued: planQueued },
    payload: { ...base, state: null },
  };
}

// ── tl_pref ─────────────────────────────────────────────────────────────────

export interface TlPrefDeps {
  now(): Date;
  ask: Ask;
}

interface Preferences { items?: Preference[]; [k: string]: unknown }

const asPreferences = (v: unknown): Preferences => (v && typeof v === "object" && !Array.isArray(v) ? v as Preferences : {});

/**
 * Merges every waiting signal (tl_signals with no merged_at) into the
 * person's preferences in one call, with the shared merge prompt and parser,
 * and marks them merged. Writes tl_people.preferences only, never the
 * client's brand_voice_learnings.
 */
export async function runTlPref(db: Db, job: ScheduledJob, deps: TlPrefDeps): Promise<JobOutcome> {
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  const base = carried(payload);
  const now = deps.now();
  if (typeof payload.person_id !== "string" || !payload.person_id) return { status: "failed", reason: "The job names no person." };
  const stop = await stillRunnable(db, job, {});
  if (stop) return { status: "skipped", reason: stop, payload: base };
  const person = must(await db.from("tl_people").select("id, client_id, full_name, preferences").eq("id", payload.person_id).maybeSingle(), "read the person") as
    { id: string; client_id: string; full_name: string | null; preferences: unknown } | null;
  if (!person) return { status: "skipped", reason: "archived", payload: base };

  const signals = (must(await db.from("tl_signals").select("id, kind, payload, at").eq("person_id", person.id).is("merged_at", null).order("at", { ascending: true }).limit(MAX_SIGNALS), "read the signals") ?? []) as Signal[];
  if (!signals.length) return { status: "done", reason: "No signals waiting.", result: { signals: 0, ops: 0 }, payload: base };

  const prefs = asPreferences(person.preferences);
  const current = Array.isArray(prefs.items) ? prefs.items : [];
  const prompt = prefPrompt(person.full_name, current, signals);
  let items = current;
  let ops = 0;
  if (prompt) {
    let reply: string;
    try {
      reply = await call(deps, job, person.client_id, FEATURES.preferences, { max_tokens: roomFor(1500), ...userMessage(prompt) });
      if (!readableOps(reply)) throw new NoAnswer("the reply could not be read");
    } catch (e) {
      if (!(e instanceof NoAnswer)) throw e;
      const reason = `Preferences not merged: ${e.message}`;
      if (job.attempts < job.max_attempts) return { status: "queued", reason, available_at: later(now, RETRY_MINUTES), payload: base };
      return { status: "failed", reason, payload: base };
    }
    const merged = parseMergeOps(reply, current.map((p) => p.id));
    ops = merged.length;
    items = applyOps(current, merged, now);
  }
  must(await db.from("tl_people").update({ preferences: { ...prefs, items, updated_at: now.toISOString() } }).eq("id", person.id), "store the preferences");
  must(await db.from("tl_signals").update({ merged_at: now.toISOString() }).in("id", signals.map((s) => s.id)).is("merged_at", null), "mark the signals merged");
  return { status: "done", reason: `Merged ${signals.length} signals.`, result: { signals: signals.length, ops }, payload: base };
}

function applyOps(current: Preference[], ops: ReturnType<typeof parseMergeOps>, now: Date): Preference[] {
  const at = now.toISOString();
  const items = current.map((p) => ({ ...p }));
  for (const op of ops) {
    if (op.op === "confirm") {
      const p = items.find((x) => x.id === op.id);
      if (p) Object.assign(p, { times_confirmed: (p.times_confirmed ?? 0) + 1, last_confirmed_at: at });
    } else if (op.op === "replace") {
      const i = items.findIndex((x) => x.id === op.id);
      if (i >= 0) items[i] = { id: crypto.randomUUID(), pattern_type: op.pattern_type, pattern_description: op.description, times_confirmed: 1, source: "tl_signal", last_confirmed_at: at, platform: op.platform };
    } else {
      items.push({ id: crypto.randomUUID(), pattern_type: op.pattern_type, pattern_description: op.description, times_confirmed: 1, source: "tl_signal", last_confirmed_at: at, platform: op.platform });
    }
  }
  return items;
}
