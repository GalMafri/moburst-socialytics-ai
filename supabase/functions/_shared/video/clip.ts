// supabase/functions/_shared/video/clip.ts
//
// The one clip every video post is made with, its live price, and the rule
// that a post's clip is ordered once. The clip's settings are fixed here, so
// the price Higgsfield quotes for the week is the price of the clip that is
// later ordered. Free of Deno and network imports so it can be tested.

import { directedMedium } from "./creativeBrief.ts";
import { quoteVideo, VIDEO_MODEL, type ToolCaller, type VideoRequest } from "../higgsfield/generate.ts";
import { CLIP_CREDIT_FLOOR } from "./credits.ts";
import { CLIP_LOST_MS } from "./clipWindow.ts";
import { VERTICAL, type VideoFrame } from "./videoSize.ts";

/**
 * The settings of every clip: 8 seconds, 1080p, with sound, and vertical
 * unless the post's platform is uploaded in another shape (18 Nov 2026,
 * videoSize.ts): the aspect is then the frame's, given to clipRequest.
 */
export const CLIP = { aspect: "9:16", seconds: 8, resolution: "1080p", withAudio: true } as const;

/** The clip's request: the fixed settings in the frame's aspect (vertical when not given), an optional opening frame, and the brand's references (never videos). */
export function clipRequest(prompt: string, startImageId: string | null, referenceIds: string[], aspect: string = CLIP.aspect): VideoRequest {
  return {
    prompt,
    aspect,
    seconds: CLIP.seconds,
    resolution: CLIP.resolution,
    withAudio: CLIP.withAudio,
    model: VIDEO_MODEL,
    ...(startImageId ? { startImageId } : {}),
    referenceIds,
  };
}

/** The prompt a price is read with; the clip's settings are what set the price. */
export const QUOTE_PROMPT = "A short brand clip.";

/**
 * Higgsfield's live price for one clip in the aspect it will be made in
 * (vertical when not given), or null when it could not be read. The quote is
 * read with every setting the clip is ordered with, its aspect included, so
 * the price a person approves is the price of the clip that is ordered.
 */
export function quoteClip(mcp: ToolCaller, aspect: string = CLIP.aspect): Promise<number | null> {
  return quoteVideo(mcp, clipRequest(QUOTE_PROMPT, null, [], aspect));
}

/**
 * Whether a request's price is read at its own click: a generated video
 * (a filmed clip orders no paid clip) that was not handed a price already.
 * A price handed in as null (the press could not read it) is not read again.
 */
export function needsClipPrice(kind: string | null | undefined, footagePath: string | null | undefined, approvedCredits: number | null | undefined): boolean {
  return kind === "video" && !footagePath && approvedCredits === undefined;
}

/**
 * A video job's one paid clip, in its own column (canva_finish_jobs.clip_order,
 * written only by the fenced statements of 20261111130300_video_clip_order.sql):
 * placed before Higgsfield is called; job_id and credits once it answers.
 */
export interface ClipOrder {
  price: number | null;
  at: string;
  job_id?: string;
  credits?: number | null;
}

/** The column's value as an order, or null when it holds none (SQL null, JSON null, anything not an object). */
export function clipOrderOf(raw: unknown): ClipOrder | null {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw as ClipOrder : null;
}

export type ClipDecision = { action: "order" } | { action: "wait" } | { action: "stop"; reason: string };

/** What the post's staff see when the clip step stops. */
export const REASONS = {
  price: "The video's price went up since it was quoted. Press again to make it at the new price.",
  lostOrder: "The clip's order was lost before it was confirmed. Press again to make it.",
  balance: "The video account is out of credits.",
  provider: "The video service could not make the clip.",
  lost: "The video service did not finish the clip.",
  silent: "The clip came back without sound.",
  writing: "The clip shows writing of its own, so it was not used.",
  frame: "The video's opening shot could not be drawn to the brand's rules.",
  quote: "The video's price could not be read, so the clip was not ordered. Press again later.",
  unquoted: "This video was not priced when it was queued. Press again to make it.",
  outdated: "This video was started before the video update. Press again to make it.",
} as const;

/** The steps of a video job from before the one-clip video (11 Nov); a job found at one ends with REASONS.outdated. */
export const OLD_STEPS = ["references", "references_wait", "footage", "footage_wait", "hook", "hook_check", "compose", "compose_wait", "clean", "clean_wait"] as const;

/** How long the clip step keeps waiting for a readable price before it stops with REASONS.quote. */
export const QUOTE_WAIT_MS = 30 * 60_000;

/** An order recorded without the video service's job id is still being submitted by its pass for this long; after it, the order was lost. */
export const ORDER_GRACE_MS = 10 * 60_000;

/**
 * Whether to order the clip now. An order already recorded is never repeated:
 * with a job id the step waits for it; without one it waits ORDER_GRACE_MS
 * (its pass may still be submitting), after which the order was lost.
 * A video with no approved price stops at once (it was never quoted); a
 * price that cannot be read yet means wait; a price above the approved one
 * stops; so does a balance below the floor.
 */
export function clipOrderDecision(
  order: ClipOrder | null,
  approved: number | null,
  live: number | null,
  balance: number | null,
  now: number,
): ClipDecision {
  if (order) {
    if (order.job_id) return { action: "wait" };
    const at = Date.parse(order.at);
    return Number.isFinite(at) && now - at < ORDER_GRACE_MS ? { action: "wait" } : { action: "stop", reason: REASONS.lostOrder };
  }
  if (approved === null) return { action: "stop", reason: REASONS.unquoted };
  if (live === null) return { action: "wait" };
  // The balance must cover the clip at its live price, and never less than the floor.
  if (balance !== null && balance < Math.max(CLIP_CREDIT_FLOOR, live)) return { action: "stop", reason: REASONS.balance };
  if (live > approved) return { action: "stop", reason: REASONS.price };
  return { action: "order" };
}

/** A clip not back this long after its order is taken as lost: see clipWindow.ts. */
export { CLIP_LOST_MS };

/** A clip's end other than ready. "completed" is not one: completed without its file is asked about again. */
const ENDED = new Set(["failed", "nsfw", "canceled", "timed_out"]);

/**
 * Where an ordered clip stands, from the video service's answer about it:
 * ready with its file; failed when it ended any other way; lost when it has
 * not ended CLIP_LOST_MS after the order; else running. A clip completed
 * before its file is given is still running (QA 22 Nov 2026, P53-07: it was
 * taken as failed, giving up a paid clip whose file was on its way).
 */
export function clipOutcome(
  o: { status?: string; error?: string | null; result_url?: string | null } | undefined,
  startedAt: number,
  now: number,
): "running" | "ready" | "failed" | "lost" {
  if (o?.status === "completed" && o.result_url) return "ready";
  if (o && (o.error || (o.status && ENDED.has(o.status)))) return "failed";
  return now - startedAt > CLIP_LOST_MS ? "lost" : "running";
}

/**
 * The image edit that draws a video's opening frame: the first moment of its
 * brief as one still, in the look of the kit's stills when they are given,
 * kept to the footage's rules (no writing, no marks, people as the client's
 * videos have them). The clip starts from this frame.
 */
export function framePrompt(brief: string, rules: string, frame: VideoFrame = VERTICAL, rejected: string[] = []): string {
  const style = directedMedium(brief);
  const opening = style && style !== "live action" ? "a still in " + style : "one photograph";
  return [
    `Draw the opening frame of a ${frame.word} ${frame.label} social video: the very first moment of this video, as ${opening}.`,
    `The video: ${brief.trim()}`,
    "When reference images are given, they are stills from the brand's own videos (no people in them): match their places, products, materials, light, color and grade, without copying any one of them.",
    "The frame is a whole scene that fills the picture edge to edge, with no border, band, panel or empty area.",
    // 16 Dec 2026: a frame drawn again was asked for exactly as before, so it failed the same way.
    ...(rejected.length ? [`Earlier opening frames were rejected: ${rejected.join("; ")}. Choose a setting and framing where that cannot appear.`] : []),
    rules.trim(),
  ].join(" ");
}

/**
 * Where a check saw something, for the next opening frame's prompt, without
 * the words it read: quoted text and what follows "reading" or "saying" are
 * left out, so the image model is never shown them.
 */
export function placeOnly(where: string | undefined): string {
  const place = String(where ?? "")
    .replace(/["“][^"“”]*["”]/g, "")
    .replace(/\b(that\s+)?(reads?|reading|says?|saying|spelling|with the words?|labell?ed)\b.*$/i, "")
    .replace(/\s+/g, " ").replace(/[\s,:;(]+$/, "").trim();
  return place ? ` (${place})` : "";
}

/** The reasons kept for the next drawing of the opening frame: the last few, each said once. */
export const FRAME_REJECTIONS_KEPT = 3;

/** What all footage keeps to, the opening frame and the clip alike; people as the client's own videos show them (made-up characters, or nobody). */
export function footageRules(people: string | undefined, frame: VideoFrame = VERTICAL): string {
  const word = frame.word[0].toUpperCase() + frame.word.slice(1);
  // No allow-list of words: naming words in a prompt gets them painted (11 Nov 2026). The title layer is the only text.
  return ` ${word} ${frame.label}, every part in sharp focus. No text, letters, numbers, captions, subtitles, logos or watermarks anywhere in frame; nothing that carries writing (no signs, labels, scoreboards, banners, packaging text, pills or buttons, however small or far in the background); and no screens, dashboards, charts, documents or interfaces. ` +
    // Sportswear marks are what the video model adds most often, and the hardest to clean off moving feet.
    "Boots, shoes, socks and balls are plain; shirts, jerseys and kits are plain, with no numbers, names or crests; and no clothing carries a maker's mark: no swooshes, stripes or makers' logos. " +
    (people === "fictional" ? "Any people are made-up characters, never real or famous people." : "No real or identifiable people.");
}
