// tl_learn (voice, angles, topics, look, finish) and tl_pref; one model call per run.

import { costCtx } from "../../_shared/paid/index.ts";
import type { CostContext } from "../../_shared/cost/context.ts";
import type { AnthropicResult } from "../../_shared/anthropic.ts";
import { answerText, replySample, roomFor } from "../../_shared/anthropicReply.ts";
import { COPY_MODEL } from "../../_shared/voice/load.ts";
import { parseMergeOps, type PlatformVoice, type Preference, type VoiceExample } from "../../_shared/voice/voice.ts";
import { type DesignStyleSynthesis, flattenSynthesis } from "../../_shared/design-prompts/flattenSynthesis.ts";
import { LOOK_VERSION, lookVersion, MIN_GRAPHICS, MIN_PHOTOS, type PersonPhotoStyle, photoStyleOf } from "../../_shared/design-prompts/personLook.ts";
import { commonAspect } from "../../_shared/design-prompts/personShape.ts";
import { imageSize } from "../../_shared/design/logoPick.ts";
import type { JobOutcome, ScheduledJob } from "../../_shared/scheduled-jobs/types.ts";
import { queueJob, releaseReading, stillRunnable } from "../jobs.ts";
import { carried, must } from "../util.ts";
import type { PersonPost } from "../reader.ts";
import { SOURCES } from "../readJob.ts";
import { queueRemakes } from "./remake.ts";
import { changeSince, engagement, performanceOf } from "./performance.ts";
import {
  anglesPrompt, type LearnPost, lookPrompt, mergeTopics, parseAngles, parseLook, parseTopics, parseVoice, PLATFORM, prefPrompt, provisionalVoicePrompt, readableOps, type Signal,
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
const MAX_IMAGE_BYTES = 3.5 * 1024 * 1024; // raw; its base64 stays under the model's 5 MB
const MAX_REQUEST_BYTES = 20 * 1024 * 1024;
const FIELD_DAYS = 60;
const FIELD_POSTS = 12;
const ANGLES_IN_TOPICS = 60;
const MAX_SIGNALS = 30;
// only: "look" learns the look alone; upgrade: true (the look upgrade sweep) also remakes the person's images (8 Dec 2026).
// only: "results" (the weekly read) names the topics of new posts and works out what performs, nothing else (23 Dec 2026).
// images_found: how many post images the read found, so a look is never judged empty when they could not be kept.
const CARRIED = ["person_id", "requested_by", "requested_by_staff", "scheduled", "only", "upgrade", "images_found"] as const;

export type Ask = (cost: CostContext, body: Record<string, unknown>) => Promise<AnthropicResult>;

export interface TlLearnDeps {
  now(): Date;
  ask: Ask;
  storage: Storage;
}

export interface PersonVoice {
  built_at: string;
  post_count: number;
  platforms: Record<string, PlatformVoice>;
  examples: Record<string, VoiceExample[]>;
  overall?: PlatformVoice;
  corrections?: unknown;
  /** A thin history's lower-confidence voice, from fewer than COPY_MIN_POSTS posts and the profile. */
  provisional?: boolean;
}

/**
 * tl_people.look. synthesis is the card style, kept only from MIN_GRAPHICS of the person's own graphics; photo_style, from
 * MIN_PHOTOS of their own photos; mix counts what the last learning saw (templates, such as memes, count for nothing).
 */
export interface PersonLook {
  /** The learning version that made it (LOOK_VERSION); missing on looks from before versions. */
  version?: number;
  synthesis: DesignStyleSynthesis | null;
  reference_paths: string[];
  photo_style?: PersonPhotoStyle;
  mix?: { graphics: number; photos: number; templates: number };
  /** Set by the upgrade sweep (enqueue_tl_look_upgrades): the version tried, how often and when. */
  upgrade_tried?: { version: number; count: number; at: string };
}

type Stage = "voice" | "angles" | "topics" | "provisional" | "look" | "finish";

export interface TlLearnState {
  stage: Stage;
  voice?: PersonVoice | null;
  topics?: Array<{ name: string; why?: string }> | string[];
  look?: PersonLook | null;
  /** The provisional voice could not be made: the voice the person already has stays (set by learningFailed). */
  keep_voice?: boolean;
}

interface PersonRow {
  id: string; client_id: string; full_name: string | null; headline: string | null; about: string | null; role: string | null; expertise: string | null;
  status: string; voice: PersonVoice | null; topics: unknown; look: PersonLook | null; performance?: unknown; kind?: string | null;
}

const later = (now: Date, minutes: number) => new Date(now.getTime() + minutes * 60_000).toISOString();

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

export async function runTlLearn(db: Db, job: ScheduledJob, deps: TlLearnDeps): Promise<JobOutcome> {
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  const base = carried(payload, CARRIED);
  const now = deps.now();
  if (typeof payload.person_id !== "string" || !payload.person_id) return { status: "failed", reason: "The job names no person." };
  const state: TlLearnState = (payload.state as TlLearnState | null) ?? { stage: payload.only === "look" ? "look" : payload.only === "results" ? "angles" : "voice" };

  const stop = await stillRunnable(db, job, {});
  if (stop) {
    if (stop !== "archived" && stop !== "client_mismatch") await releaseReading(db, payload.person_id);
    return { status: "skipped", reason: stop, payload: { ...base, state: null } };
  }
  const person = must(await db.from("tl_people").select("id, client_id, kind, full_name, headline, about, role, expertise, status, voice, topics, look, performance").eq("id", payload.person_id).maybeSingle(), "read the person") as PersonRow | null;
  if (!person) return { status: "skipped", reason: "archived", payload: { ...base, state: null } };

  try {
    switch (state.stage) {
      case "voice": return await voiceStage(db, job, deps, person, base, now);
      case "angles": return await anglesStage(db, job, deps, person, base, state, now);
      case "topics": return await topicsStage(db, job, deps, person, base, state, now);
      case "provisional": return await provisionalStage(db, job, deps, person, base, state, now);
      case "look": return await lookStage(job, deps, person, base, state, now);
      case "finish": return await finish(db, job, deps, person, base, state, now);
      default: return { status: "failed", reason: `Unknown learning stage ${String(state.stage)}.`, payload: { ...base, state: null } };
    }
  } catch (e) {
    // The look and a provisional voice are optional: retried, then skipped (learningFailed).
    if (!(e instanceof NoAnswer) && state.stage !== "look" && state.stage !== "provisional") throw e;
    return await learningFailed(db, job, person, base, state, e instanceof Error ? e.message : String(e), now);
  }
}

function next(person: PersonRow, base: Record<string, unknown>, state: TlLearnState, now: Date): JobOutcome {
  return { status: "queued", reason: `Learning from ${person.full_name ?? "the person"}: ${state.stage} next.`, available_at: now.toISOString(), resetAttempts: true, payload: { ...base, state } };
}

async function learningFailed(db: Db, job: ScheduledJob, person: PersonRow, base: Record<string, unknown>, state: TlLearnState, why: string, now: Date): Promise<JobOutcome> {
  const reason = `Learning stopped at ${state.stage}: ${why}`;
  if (job.attempts < job.max_attempts) return { status: "queued", reason, available_at: later(now, RETRY_MINUTES), payload: { ...base, state } };
  // What performs by format and length needs no topics: the week's results are never lost to a failed call.
  if (state.stage === "angles" && base.only === "results") {
    console.warn(`[thought-leadership] results of ${person.id} without new topics: ${reason}`);
    return next(person, base, { stage: "finish" }, now);
  }
  if (state.stage === "look") {
    console.warn(`[thought-leadership] learning ${person.id} kept the old look: ${reason}`);
    const { look: _unjudged, ...rest } = state;
    return next(person, base, { ...rest, stage: "finish" }, now);
  }
  if (state.stage === "provisional") {
    console.warn(`[thought-leadership] learning ${person.id} has no provisional voice: ${reason}`);
    return next(person, base, { ...state, stage: "look", voice: null, keep_voice: true }, now);
  }
  await releaseReading(db, person.id, "read_failed");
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
  const prompt = voicePrompt(person.full_name, sample, person.kind === "page");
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
  if (!waiting.length) return next(person, base, { ...state, stage: base.only === "results" ? "finish" : "topics" }, now);
  const empty = waiting.filter((r) => !(r.text ?? "").trim());
  for (const r of empty) must(await db.from("tl_person_posts").update({ angle: "", topic: null }).eq("id", r.id), "mark a post with no text");
  const batch = waiting.filter((r) => (r.text ?? "").trim()).slice(0, ANGLE_BATCH);
  if (!batch.length) return next(person, base, { ...state, stage: "angles" }, now);
  const reply = await call(deps, job, person.client_id, FEATURES.angles, { max_tokens: roomFor(batch.length * 100), ...userMessage(anglesPrompt(person.full_name, batch.map(learnPost))) });
  const angles = parseAngles(reply, batch.map((r) => r.id));
  if (!angles.size) throw new NoAnswer("no angle could be read");
  for (const r of batch) {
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
    postCount: rows.filter((r) => (r.text ?? "").trim()).length, page: person.kind === "page",
  });
  const topics = parseTopics(await call(deps, job, person.client_id, FEATURES.topics, { max_tokens: roomFor(1500), ...userMessage(prompt) }));
  if (!topics.length) throw new NoAnswer("no topic could be read");
  // The voice stage leaves voice null only for a thin history: it gets a provisional voice, now the topics are known.
  return next(person, base, { ...state, stage: state.voice == null ? "provisional" : "look", topics }, now);
}

async function provisionalStage(db: Db, job: ScheduledJob, deps: TlLearnDeps, person: PersonRow, base: Record<string, unknown>, state: TlLearnState, now: Date): Promise<JobOutcome> {
  const rows = (await personPosts(db, person.id)).filter((r) => r.published_at);
  const sample = voicePosts(rows.map(learnPost));
  const topics = mergeTopics(person.topics, (state.topics ?? []).map((t) => (typeof t === "string" ? { name: t } : t))).filter((t) => t.state !== "dropped").map((t) => t.name);
  const prompt = provisionalVoicePrompt({ name: person.full_name, headline: person.headline, role: person.role, expertise: person.expertise, about: person.about, topics, posts: sample }, person.kind === "page");
  if (!prompt) return next(person, base, { ...state, stage: "look", voice: null }, now);
  const parsed = parseVoice(await call(deps, job, person.client_id, FEATURES.voice, { max_tokens: roomFor(3000), ...userMessage(prompt) }));
  const pv = parsed?.linkedin ?? parsed?.overall;
  if (!pv) throw new NoAnswer("the provisional voice could not be read");
  const n = sample.length;
  const best = [...rows].filter((r) => (r.text ?? "").trim().length >= 20).sort((a, b) => engagementOf(b) - engagementOf(a)).slice(0, 3);
  const voice: PersonVoice = {
    built_at: now.toISOString(),
    post_count: n,
    provisional: true,
    platforms: { [PLATFORM]: { ...pv, summary: `Provisional, from ${n} post${n === 1 ? "" : "s"} and their profile: ${pv.summary}` } },
    examples: { [PLATFORM]: best.map((r) => ({ text: (r.text ?? "").trim().slice(0, 600), date: String(r.published_at).slice(0, 10), link: r.url, format: r.format ?? "text" })) },
  };
  return next(person, base, { ...state, stage: "look", voice }, now);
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
  const candidates = await listFiles(deps.storage, SOURCES(person.client_id, person.id));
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
    // The person truly has no images (none kept, and the read found none): a look from an older learning is replaced by
    // an empty one of this version, so the upgrade sweep does not read them again. Images that were found or kept but
    // could not be read are a failure: the look stays as it is, unjudged (review, 8 Dec 2026).
    const none = !candidates.length && !(Number(base.images_found) > 0);
    if (none && lookVersion(person.look) < LOOK_VERSION) return next(person, base, { ...state, stage: "finish", look: { version: LOOK_VERSION, synthesis: null, reference_paths: [] } }, now);
    const { look: _unjudged, ...rest } = state;
    return next(person, base, { ...rest, stage: "finish" }, now);
  }
  const content: unknown[] = [{ type: "text", text: lookPrompt(person.full_name, images.length) }];
  images.forEach((img, i) => {
    content.push({ type: "text", text: `Image ${i + 1}:` });
    content.push({ type: "image", source: { type: "base64", media_type: mediaType(img.path), data: base64(img.bytes) } });
  });
  const parsed = parseLook(await call(deps, job, person.client_id, FEATURES.look, { max_tokens: roomFor(3000), ...userMessage(content) }), images.length);
  if (!parsed) throw new NoAnswer("the images could not be read");
  // One graphic is a one-off, never a style (Neria Baruch's look was one meme): a card style takes MIN_GRAPHICS of the person's own.
  const graphics = parsed.graphics.length >= MIN_GRAPHICS ? parsed.graphics.map((n) => images[n - 1]) : [];
  if (graphics.length && !flattenSynthesis(parsed.style)) throw new NoAnswer("the graphics' style was not described");
  const photoStyle: PersonPhotoStyle | null = parsed.photos.length >= MIN_PHOTOS && parsed.photoStyle
    ? { ...(parsed.photoStyle as unknown as PersonPhotoStyle), aspect: commonAspect(parsed.photos.map((n) => imageSize(images[n - 1].bytes))) }
    : null;

  const stamp = now.getTime().toString(36);
  const kept: string[] = [];
  for (const g of graphics) {
    const to = `${person.client_id}/people/${person.id}/look-${stamp}-${g.path.split("/").pop()}`;
    const { error } = await deps.storage.from(BUCKET).upload(to, g.bytes, { contentType: mediaType(g.path), upsert: true });
    if (error) throw new Error(`Could not keep the graphic ${g.path}: ${error.message}`);
    kept.push(to);
  }
  // Always a look of this version, empty when nothing made a style, so the upgrade sweep knows this person was learned.
  const look: PersonLook = {
    version: LOOK_VERSION,
    synthesis: kept.length ? { ...parsed.style, synthesized_at: now.toISOString(), source_count: kept.length } : null,
    reference_paths: kept,
    ...(photoStyle ? { photo_style: photoStyle } : {}),
    mix: { graphics: parsed.graphics.length, photos: parsed.photos.length, templates: parsed.templates.length },
  };
  return next(person, base, { ...state, stage: "finish", look }, now);
}

async function finish(db: Db, job: ScheduledJob, deps: TlLearnDeps, person: PersonRow, base: Record<string, unknown>, state: TlLearnState, now: Date): Promise<JobOutcome> {
  if (base.only === "look") return await finishLook(db, deps, person, base, state, now);
  if (base.only === "results") return await finishResults(db, person, base, now);
  const rows = await personPosts(db, person.id);
  const perf = performanceOf(performancePosts(rows), now);
  const at = now.toISOString();
  const corrections = person.voice?.corrections;
  const hasCorrections = corrections != null && !(Array.isArray(corrections) && !corrections.length);
  // A provisional voice that could not be made leaves the one the person has (like the look); no voice by design leaves none.
  const voice: PersonVoice | null = state.voice
    ? { ...state.voice, ...(hasCorrections ? { corrections } : {}) }
    : state.keep_voice && person.voice ? person.voice
    : hasCorrections ? { built_at: at, post_count: 0, platforms: {}, examples: {}, corrections } : null;
  const learned = (state.topics ?? []).map((t) => (typeof t === "string" ? { name: t } : t));
  const topics = mergeTopics(person.topics, learned);
  const judged = "look" in state;
  const look = judged ? state.look ?? null : person.look;

  must(await db.from("tl_people").update({
    voice, topics, look, performance: storedPerformance(person, perf, rows.length, at), angles_built_at: at, last_good_read_at: at,
  }).eq("id", person.id), "store what was learned");
  must(await db.from("tl_people").update({ status: "ready" }).eq("id", person.id).eq("status", "reading"), "mark the person ready");

  const old = judged ? (person.look?.reference_paths ?? []).filter((p) => !(look?.reference_paths ?? []).includes(p)) : [];
  await removeFiles(deps.storage, old, "the earlier look");

  let planQueued = false;
  const pieces = must(await db.from("tl_pieces").select("id").eq("person_id", person.id).limit(1), "read the person's pieces") as unknown[] | null;
  if (!pieces?.length) planQueued = (await queueJob(db, "tl_plan", job.client_id, { ...base, person_id: person.id }, now)).queued;

  return {
    status: "done",
    reason: `Learned from ${rows.length} posts.`,
    result: { posts: rows.length, voice: !!state.voice, provisional_voice: state.voice?.provisional === true, topics: topics.filter((t) => t.state !== "dropped").length, graphics: look?.reference_paths.length ?? 0, statements: perf.statements.length, plan_queued: planQueued },
    payload: { ...base, state: null },
  };
}

function storedPerformance(person: PersonRow, perf: ReturnType<typeof performanceOf>, posts: number, at: string) {
  const changed = changeSince(person.performance, perf, at);
  return { ...perf, posts, built_at: at, ...(changed ? { changed } : {}) };
}

/**
 * The finish of a weekly results read: writes what performs now, which the next plan and drafts read. Voice, topics,
 * look, dates and status stay as they are, and no plan is queued (the daily one follows).
 */
async function finishResults(db: Db, person: PersonRow, base: Record<string, unknown>, now: Date): Promise<JobOutcome> {
  const rows = await personPosts(db, person.id);
  const perf = performanceOf(performancePosts(rows), now);
  must(await db.from("tl_people").update({ performance: storedPerformance(person, perf, rows.length, now.toISOString()) }).eq("id", person.id), "store what performs");
  const full = await takenOver(db, person, base, now);
  if (full) return full;
  return {
    status: "done",
    reason: `Results worked out from ${rows.length} posts.`,
    result: { results_only: true, posts: rows.length, statements: perf.statements.length },
    payload: { ...base, state: null },
  };
}

/** A manual read that ended meanwhile could not queue its learning (one open learning per person): this one goes on as it. */
async function takenOver(db: Db, person: PersonRow, base: Record<string, unknown>, now: Date): Promise<JobOutcome | null> {
  if (person.status !== "reading") return null;
  const reads = must(await db.from("scheduled_jobs").select("id").eq("kind", "tl_read").in("status", ["queued", "running"]).eq("payload->>person_id", person.id).limit(1), "read the person's open read") as unknown[] | null;
  if (reads?.length) return null;
  const { only: _only, upgrade: _upgrade, ...full } = base;
  return next(person, full, { stage: "voice" }, now);
}

/** Whether a look has a style an image follows: a photo style, or a card style from MIN_GRAPHICS of the person's graphics. */
function hasStyle(look: PersonLook | null | undefined): boolean {
  if (!look) return false;
  if (photoStyleOf(look.photo_style)) return true;
  const synthesis = look.synthesis as (DesignStyleSynthesis & { source_count?: unknown }) | null;
  if (!synthesis || typeof synthesis !== "object") return false;
  const count = Number.isFinite(Number(synthesis.source_count)) ? Number(synthesis.source_count) : (look.reference_paths ?? []).length;
  return count >= MIN_GRAPHICS;
}

/**
 * The finish of a look-only learning: writes the look when it was judged and removes the earlier look's files. Voice,
 * topics, performance, dates and status stay as they are, and no plan is queued.
 */
async function finishLook(db: Db, deps: TlLearnDeps, person: PersonRow, base: Record<string, unknown>, state: TlLearnState, now: Date): Promise<JobOutcome> {
  const judged = "look" in state;
  const look = judged ? state.look ?? null : person.look;
  let remade = 0;
  if (judged) {
    must(await db.from("tl_people").update({ look }).eq("id", person.id), "store the look");
    const old = (person.look?.reference_paths ?? []).filter((p) => !(look?.reference_paths ?? []).includes(p));
    await removeFiles(deps.storage, old, "the earlier look");
    // Remade only when there is a style to remake in, or one to remake away from: an empty look after an empty look
    // would buy the same unstyled image again (review, 8 Dec 2026).
    if (base.upgrade === true && (hasStyle(look) || hasStyle(person.look))) remade = await queueRemakes(db, person, look, now);
  }
  const full = await takenOver(db, person, base, now);
  if (full) return full;
  return {
    status: "done",
    reason: judged ? "Learned the look again." : "Kept the look: it could not be learned again.",
    result: { look_only: true, graphics: look?.reference_paths.length ?? 0, remade },
    payload: { ...base, state: null },
  };
}

export interface TlPrefDeps {
  now(): Date;
  ask: Ask;
}

interface Preferences { items?: Preference[]; [k: string]: unknown }

const asPreferences = (v: unknown): Preferences => (v && typeof v === "object" && !Array.isArray(v) ? v as Preferences : {});

export async function runTlPref(db: Db, job: ScheduledJob, deps: TlPrefDeps): Promise<JobOutcome> {
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  const base = carried(payload, CARRIED);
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
  let prompt: string | null;
  try {
    prompt = prefPrompt(person.full_name, current, signals);
  } catch (e) {
    return { status: "failed", reason: `Preferences not merged: ${e instanceof Error ? e.message : String(e)}`, payload: base };
  }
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
