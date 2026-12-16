// tl_image: a piece's image from generate-post-image, saved as a new version (spec 8.7).

import { type CallEnv, callFunction } from "../_shared/invoke.ts";
import { REFERENCE_PIPELINE_V1 } from "../_shared/design-prompts/personLook.ts";
import type { JobOutcome, ScheduledJob } from "../_shared/scheduled-jobs/types.ts";
import { IMAGE_BUCKET } from "./common.ts";
import { stillRunnable } from "./jobs.ts";
import { carried, jsonObject, must } from "./util.ts";
import { costCtx } from "../_shared/paid/index.ts";
import { answerText, roomFor } from "../_shared/anthropicReply.ts";
import { COPY_MODEL } from "../_shared/voice/load.ts";
import type { Ask } from "./learn/learnJob.ts";

// deno-lint-ignore no-explicit-any
type Db = any;

export const IMAGE_TIMEOUT_MS = 120_000;
export const DEFER_MINUTES = 2;
export const RETRY_MINUTES = 5;
// upgrade: true marks a remake after the person's look was learned again (learn/remake.ts, 8 Dec 2026).
const CARRIED = ["piece_id", "person_id", "requested_by", "requested_by_staff", "scheduled", "style", "upgrade"] as const;
// The words the image carries, kept on the job once asked for: a retry does not pay for them again.
const WORDS = "words";
/** The cost label of the call that writes an image's words. */
export const LINE_FEATURE = "tl.image.line";

export interface TlImageDeps {
  call: typeof callFunction;
  env: CallEnv;
  now?: () => Date;
  timeoutMs?: number;
  /** The model, for an image's words when the hook is too long to be them. Without it, such an image has no words. */
  ask?: Ask;
}

interface PieceRow {
  id: string; client_id: string; person_id: string; kind: "post" | "article"; status: string; topic: string | null; angle: string | null; why_now: string | null;
  title: string | null; hook: string | null; body: string | null; sections: unknown; hashtags: string[] | null;
  image_path: string | null; image_source: string | null; current_version_id: string | null; approved_version_id: string | null;
}
interface VersionRow { title: string | null; hook: string | null; body: string | null; sections: unknown; hashtags: string[] | null }

const PIECE_COLUMNS = "id, client_id, person_id, kind, status, topic, angle, why_now, title, hook, body, sections, hashtags, image_path, image_source, current_version_id, approved_version_id";

const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
const later = (now: Date, minutes: number) => new Date(now.getTime() + minutes * 60_000).toISOString();

async function readPiece(db: Db, id: string): Promise<PieceRow | null> {
  return must(await db.from("tl_pieces").select(PIECE_COLUMNS).eq("id", id).maybeSingle(), "read the piece") as PieceRow | null;
}

/** Ends an image that was not made: the piece offers Upload image, or, for a remake (keep), keeps the image it had. */
async function noImage(db: Db, pieceId: string, now: Date, keep: boolean): Promise<void> {
  must(await db.from("tl_pieces").update({ image_source: keep ? "generated" : "none", updated_at: now.toISOString() }).eq("id", pieceId).eq("image_source", "pending"), keep ? "keep the piece's image" : "mark the piece as having no image");
}

function timedFetch(base: CallEnv["fetchImpl"], ms: number): (url: string, init: RequestInit) => Promise<Response> {
  const doFetch = base ?? ((u: string, i: RequestInit) => fetch(u, i));
  return async (url, init) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(new Error(`generate-post-image did not answer within ${Math.round(ms / 1000)} s (request aborted)`)), ms);
    try {
      return await doFetch(url, { ...init, signal: ctl.signal });
    } finally {
      clearTimeout(timer);
    }
  };
}

async function actingUser(db: Db, clientId: string, candidates: Array<string | null>): Promise<string | null> {
  for (const user of [...new Set(candidates.filter((u): u is string => !!u))]) {
    const { data, error } = await db.rpc("user_can_access_client", { _user: user, _client: clientId });
    if (error) throw new Error(`Could not check the user: ${error.message}`);
    if (data === true) return user;
  }
  return null;
}

/**
 * How this piece's image is laid out, within the person's own design language
 * (it is sent as the calendar's variant angle). Taken in turn along the
 * person's plan by date, so neighbouring pieces differ, and moved on by the
 * images the piece already had, so New image brings another layout. 2 Dec
 * 2026: every piece of a person came out as the same card. QA 2 Dec 2026, TL
 * images: the layouts asked for diagrams, two halves and two objects side by
 * side, which broke looks that forbid charts and collage; each is now one
 * subject placed, scaled or viewed differently.
 */
export const LAYOUTS = [
  "Centre the one subject large, filling about two thirds of the frame, on a calm ground.",
  "Set the one subject small and off-centre, a third in from an edge, in a wide field of empty space that is part of the idea.",
  "Crop in tight on one detail of the one subject so it runs past the frame edges.",
  "View the one subject from directly above, flat and graphic, with a plain ground around it.",
  "Set the one subject low in the frame with a tall calm field above it.",
  "Tilt the one subject on a strong diagonal across the frame, with calm space at the opposite corner.",
] as const;

export function layoutFor(position: number, made: number): string {
  return LAYOUTS[(Math.max(0, position) + Math.max(0, made)) % LAYOUTS.length];
}

/** The piece's place in the person's plan by date (discarded pieces left out) and how many images it had before. */
async function placeOf(db: Db, piece: PieceRow): Promise<{ position: number; made: number }> {
  const rows = must(await db.from("tl_pieces").select("id, planned_for, status").eq("person_id", piece.person_id), "read the person's pieces") as
    Array<{ id: string; planned_for: string | null; status: string }> | null;
  const plan = (rows ?? [])
    .filter((r) => r.status !== "discarded" || r.id === piece.id)
    .sort((a, b) => String(a.planned_for ?? "9999").localeCompare(String(b.planned_for ?? "9999")) || a.id.localeCompare(b.id));
  return { position: Math.max(0, plan.findIndex((r) => r.id === piece.id)), made: Number(/-(\d+)\.png$/.exec(piece.image_path ?? "")?.[1] ?? 0) };
}

function briefOf(piece: PieceRow): { prompt: string; copy: string } {
  const what = piece.kind === "article" ? "the cover image of an article" : "the image of a post";
  const lines = [`Design ${what} for a thought leadership piece.`];
  if (piece.topic) lines.push(`Topic: ${piece.topic}.`);
  if (piece.angle) lines.push(`Its point: ${piece.angle}.`);
  if (piece.why_now) lines.push(`Why it matters now: ${piece.why_now}. (Background only: do not illustrate it.)`);
  lines.push("Show this post's own point through one visual metaphor made for it, not one reused from the person's other posts.");
  const copy = piece.kind === "article"
    ? [piece.title, piece.hook].filter((s): s is string => !!str(s)).join("\n\n")
    : [piece.hook, piece.body].filter((s): s is string => !!str(s)).join("\n\n");
  return { prompt: lines.join(" "), copy: copy || piece.topic || piece.angle || "A thought leadership piece" };
}

const cleanWords = (v: unknown): string => String(v ?? "").replace(/#[\p{L}\p{N}_]+/gu, "").replace(/\s+/g, " ").trim().replace(/[.,;:!?]+$/, "");
const SAFE_HEADLINE = /^[\p{L}\p{N}][\p{L}\p{N} '’&%$,.-]*$/u;
const within = (s: string, min: number, max: number) => {
  const n = s.split(" ").filter(Boolean).length;
  return n >= min && n <= max && s.length <= 48 && SAFE_HEADLINE.test(s);
};

/** The most words an image carries: few enough for the image model to spell (QA 2 Dec 2026: a 12-word hook came back misspelled). */
export const HEADLINE_WORDS = 7;

const sameWords = (a: string, b: string | null) => !!b && a.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "") === b.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * The words the image carries when the piece already has them: a post's hook, or an article's title, when its first
 * sentence is at most HEADLINE_WORDS words. Else null, and imageLine asks for a short statement. Never the topic's name
 * (6 Dec 2026, owner: images "fully off-brand"; most carried a topic label such as "Agency model").
 */
export function imageHeadline(piece: Pick<PieceRow, "kind" | "title" | "hook" | "topic">): string | null {
  // A sentence ends only where a new one starts (a capital, a figure, a quote or an emoji): "Monopoly GO! from ..." is one
  // sentence. 16 Dec 2026: Neria Baruch's image read "Scaling Monopoly GO".
  const first = (v: unknown) => cleanWords(String(v ?? "").split(/(?<=[.!?])\s+(?=[\p{Lu}\p{Lo}\p{N}"“'‘(\p{Extended_Pictographic}])|\n+/u)[0]);
  const lead = first(piece.kind === "article" ? piece.title : piece.hook);
  return lead && within(lead, 2, HEADLINE_WORDS) && !sameWords(lead, piece.topic) ? lead : null;
}

export function imageLinePrompt(name: string | null, piece: Pick<PieceRow, "kind" | "title" | "hook" | "angle" | "topic">): string {
  const who = name?.trim() || "this person";
  return [
    `Write the only words for the image of this LinkedIn ${piece.kind === "article" ? "article's cover" : "post"} by ${who}: one short statement of its point, ` +
      `2 to ${HEADLINE_WORDS} words, the way ${who} would say it. A statement, never a label or the topic's name. No hashtags, emojis, quotation marks or numbers.`,
    [piece.title && `Title: ${piece.title}`, piece.hook && `Opening: ${piece.hook}`, piece.angle && `Its point: ${piece.angle}`, piece.topic && `Topic (never the words): ${piece.topic}`]
      .filter(Boolean).join("\n"),
    'Reply with JSON only: {"line":"..."}',
  ].join("\n\n");
}

/** The statement the model wrote, kept only when short, spellable and more than the topic's name. */
export function parseImageLine(text: string, topic: string | null): string | null {
  const line = cleanWords(jsonObject(text)?.line);
  return line && within(line, 2, HEADLINE_WORDS) && !sameWords(line, topic) ? line : null;
}

/**
 * The image's words: the piece's own when short, else one short statement from the model, else none (a picture only).
 * asked: what an earlier attempt of this job already got from the model (a statement, or none), so a retry asks nothing.
 * answered: set when the model was asked and answered now, for the job to keep.
 */
async function wordsFor(job: ScheduledJob, piece: PieceRow, name: string | null, deps: TlImageDeps, asked: { line: string | null } | null): Promise<{ headline: string | null; answered?: { line: string | null } }> {
  const own = imageHeadline(piece);
  if (own || !deps.ask || !(piece.hook || piece.title || piece.angle)) return { headline: own };
  if (asked) return { headline: asked.line };
  try {
    const reply = await deps.ask(costCtx({ clientId: job.client_id, feature: LINE_FEATURE, actor: "schedule", executionId: job.id }), {
      model: COPY_MODEL, max_tokens: roomFor(120), messages: [{ role: "user", content: imageLinePrompt(name, piece) }],
    });
    const line = parseImageLine(answerText(reply), piece.topic);
    return { headline: line, answered: { line } };
  } catch (e) {
    console.warn(`[thought-leadership] words for the image of ${piece.id} failed: ${e instanceof Error ? e.message : String(e)}`.slice(0, 300));
    return { headline: null };
  }
}

function decodeDataUrl(url: unknown): { bytes: Uint8Array; mime: string } | null {
  const m = typeof url === "string" ? /^data:([^;,]+);base64,(.+)$/s.exec(url) : null;
  if (!m) return null;
  try {
    const bin = atob(m[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.length ? { bytes, mime: m[1] } : null;
  } catch {
    return null;
  }
}

async function storeImage(db: Db, clientId: string, pieceId: string, image: { bytes: Uint8Array; mime: string }): Promise<string> {
  const folder = `${clientId}/tl`;
  const listed = await db.storage.from(IMAGE_BUCKET).list(folder, { limit: 1000, search: `${pieceId}-` });
  if (listed.error) throw new Error(`Could not read the image folder: ${listed.error.message}`);
  const own = new RegExp(`^${pieceId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-(\\d+)\\.png$`);
  let n = 1 + Math.max(0, ...((listed.data ?? []) as Array<{ name: string }>).map((f) => Number(own.exec(f.name)?.[1] ?? 0)));
  for (let tries = 0; tries < 3; tries++, n++) {
    const path = `${folder}/${pieceId}-${n}.png`;
    const up = await db.storage.from(IMAGE_BUCKET).upload(path, image.bytes, { contentType: image.mime, upsert: false });
    if (!up.error) return path;
    if (!/exist|duplicate/i.test(up.error.message)) throw new Error(`Could not store the image: ${up.error.message}`);
  }
  throw new Error("Could not store the image: no free name in the piece's folder.");
}

async function removeImage(db: Db, path: string): Promise<void> {
  try {
    const r = await db.storage.from(IMAGE_BUCKET).remove([path]);
    if (r.error) throw new Error(r.error.message);
  } catch (e) {
    console.warn(`[thought-leadership] image ${path} not removed:`, e instanceof Error ? e.message : String(e));
  }
}

export async function runTlImage(db: Db, job: ScheduledJob, deps: TlImageDeps): Promise<JobOutcome> {
  const payload = (job.payload ?? {}) as Record<string, unknown>;
  const base = carried(payload, CARRIED);
  const now = deps.now?.() ?? new Date();
  const pieceId = str(payload.piece_id);
  if (!pieceId) return { status: "failed", reason: "The job names no piece.", payload: base };
  const end = (status: JobOutcome["status"], reason: string, extra: Partial<JobOutcome> = {}): JobOutcome => ({ status, reason, ...extra, payload: base });

  const stop = await stillRunnable(db, job, {});
  if (stop) {
    // A stopped remake gives the piece back the image it had; any other stopped image is released by the stuck sweep.
    if (payload.upgrade === true && stop !== "archived" && stop !== "client_mismatch") await noImage(db, pieceId, now, true);
    return end("skipped", stop);
  }
  const piece = await readPiece(db, pieceId);
  if (!piece) return end("skipped", "archived");
  if (piece.status === "drafting") {
    return { status: "queued", reason: "The piece is being drafted; its image waits.", available_at: later(now, DEFER_MINUTES), deferred: true, payload: base };
  }
  if (piece.image_source !== "pending") return end("skipped", "not_pending");
  // A remake is only for an open piece: one approved (or moved on) meanwhile keeps its image and its approval.
  const remakeOpen = (status: string) => status === "draft" || status === "waiting_approval";
  if (payload.upgrade === true && !remakeOpen(piece.status)) {
    await noImage(db, pieceId, now, true);
    return end("skipped", "changed");
  }

  const person = must(await db.from("tl_people").select("id, user_id, created_by, full_name").eq("id", piece.person_id).maybeSingle(), "read the person") as
    { id: string; user_id: string | null; created_by: string | null; full_name: string | null } | null;
  if (!person) return end("skipped", "archived");
  const requestedBy = payload.scheduled === true ? null : str(payload.requested_by);
  const user = await actingUser(db, job.client_id, [requestedBy, person.created_by]);
  if (!user) {
    await noImage(db, pieceId, now, payload.upgrade === true);
    console.warn(`[thought-leadership] image of ${pieceId}: nobody to act for reaches the client`);
    return end("skipped", "no_acting_user");
  }

  const { prompt, copy } = briefOf(piece);
  const place = await placeOf(db, piece);
  // An AI photo in the person's photo style carries no words; a designed card carries a short statement or none.
  const style = payload.style === "photo" ? "photo" : "card";
  const earlier = payload[WORDS];
  const asked = earlier && typeof earlier === "object" && "line" in earlier ? { line: str((earlier as { line?: unknown }).line) } : null;
  const words = style === "photo" ? { headline: null } : await wordsFor(job, piece, person.full_name, deps, asked);
  const headline = words.headline;
  const kept: Record<string, unknown> = words.answered ? { [WORDS]: words.answered } : asked ? { [WORDS]: asked } : {};
  const res = await deps.call("generate-post-image", {
    client_id: job.client_id, platform: "linkedin", format: piece.kind === "article" ? "article" : "single_image", prompt, post: { copy }, person_id: piece.person_id,
    variant_angle: layoutFor(place.position, place.made), variant_index: place.position + place.made, headline, image_style: style,
  },{ ...deps.env, actAs: user, fetchImpl: timedFetch(deps.env.fetchImpl, deps.timeoutMs ?? IMAGE_TIMEOUT_MS) });

  const data = (res.data && typeof res.data === "object" ? res.data : {}) as { image_url?: unknown; error?: unknown; code?: unknown };
  if (data.code === REFERENCE_PIPELINE_V1) {
    await noImage(db, pieceId, now, payload.upgrade === true);
    console.log(`[thought-leadership] image of ${pieceId}: the client's references are from the first pipeline; Upload image is offered`);
    return end("done", `No image: ${REFERENCE_PIPELINE_V1}.`);
  }
  const image = res.ok ? decodeDataUrl(data.image_url) : null;
  if (!image) {
    const why = str(data.error) ?? (res.text ? res.text.slice(0, 300) : `status ${res.status}`);
    const reason = `generate-post-image gave no image: ${why}`;
    if (job.attempts < job.max_attempts) return { status: "queued", reason, available_at: later(now, RETRY_MINUTES), payload: { ...base, ...kept } };
    await noImage(db, pieceId, now, payload.upgrade === true);
    console.warn(`[thought-leadership] image of ${pieceId} failed: ${reason}`);
    return end("failed", reason);
  }

  const fresh = await readPiece(db, pieceId);
  if (!fresh || fresh.status === "drafting" || fresh.image_source !== "pending") return end("skipped", "changed");
  if (payload.upgrade === true && !remakeOpen(fresh.status)) {
    await noImage(db, pieceId, now, true);
    return end("skipped", "changed");
  }

  const path = await storeImage(db, job.client_id, pieceId, image);
  const current = fresh.current_version_id
    ? must(await db.from("tl_piece_versions").select("title, hook, body, sections, hashtags").eq("id", fresh.current_version_id).maybeSingle(), "read the current version") as VersionRow | null
    : null;
  const text: VersionRow = current ?? fresh;
  const at = now.toISOString();
  const version = must(await db.from("tl_piece_versions").insert({
    piece_id: pieceId, client_id: fresh.client_id, title: text.title, hook: text.hook, body: text.body, sections: text.sections, hashtags: text.hashtags ?? [],
    image_path: path, by: requestedBy, at, reason: "new_image",
  }).select("id").single(), "save the version") as { id: string };

  // R22 (spec 9): the linked person's own request approves the new version; anyone else's sends it back to waiting.
  const byPerson = !!requestedBy && requestedBy === person.user_id;
  const approval: Record<string, unknown> = fresh.status === "approved" || fresh.status === "waiting_approval"
    ? (byPerson ? { status: "approved", approved_version_id: version.id, approved_by: requestedBy, approved_at: at } : { status: "waiting_approval" })
    : {};
  let q = db.from("tl_pieces").update({ current_version_id: version.id, image_path: path, image_source: "generated", ...approval, updated_at: at })
    .eq("id", pieceId).eq("image_source", "pending").eq("status", fresh.status);
  q = fresh.current_version_id ? q.eq("current_version_id", fresh.current_version_id) : q.is("current_version_id", null);
  const rows = must(await q.select("id"), "save the image") as unknown[] | null;
  if (!(rows ?? []).length) {
    await removeImage(db, path);
    return end("skipped", "changed");
  }
  return end("done", `Made the ${piece.kind}'s image.`, { result: { image_path: path, version_id: version.id, status: (approval.status as string | undefined) ?? fresh.status } });
}
