// The finished video checked before it reaches a post (16 Dec 2026). Until
// then nothing looked at the file the join made: a video could leave at the
// wrong size or length, or without the headline and logo repairs it was
// decided to need. Each check here is on facts the join reports (its COMPOSED
// line, compose.ts) or the job kept while it was put together.
// A failed check ends the video with its reason; the clip is never ordered
// again for it.
//
// Not checked here: footage that is blank or washed out, which needs a look
// at the picture.
//
// Free of Deno and network imports.
import { REASONS } from "../../_shared/video/clip.ts";
import { hasTitleSequence } from "./titleStep.ts";
import { logoNeedsPlate } from "./readable.ts";
import type { VideoLogoPick } from "../../_shared/video/logoGround.ts";

/** What the join reports about the file it made (compose.ts parseComposed). `width` and `height` are missing from a join started before 16 Dec 2026. */
export interface Made { seconds: number; audio: number; width?: number; height?: number }
/** What the video was made to be: its frame, and its length (null for a filmed clip, whose length is the client's). */
export interface Want { width: number; height: number; seconds: number | null }

/** How far a generated video's length may be from the length it was made at. */
export const SECONDS_SLACK = 0.5;

export const REVIEW_REASONS = {
  size: "The finished video is not the platform's size.",
  length: "The finished video is not the length it was made to be.",
  type: "The headline was not set as type.",
  letters: "The headline's letters could not be drawn in any font.",
  backing: "The headline needed a backing it did not get.",
  plate: "The logo needed a plate it did not get.",
} as const;

/**
 * Whether the finished video may go to its post. `state` is the job's: its
 * headline (hook_kind, hook_path, title_needs_backing, title_backing), its
 * logo (logo_pick, logo_plate, and `repairs` once the plate was decided) and
 * the stills' writing check (footage_writing).
 */
export function reviewVideo(
  m: Made,
  want: Want,
  state: Record<string, any>,
  input: { title_sequence?: boolean; copy?: string[] | null; show_logo?: boolean | null; footage_upload?: unknown },
): { ok: true } | { ok: false; reason: string } {
  const no = (reason: string) => ({ ok: false as const, reason });
  if (typeof m.width === "number" && typeof m.height === "number" && (m.width !== want.width || m.height !== want.height)) return no(REVIEW_REASONS.size);
  if (want.seconds !== null && Math.abs(m.seconds - want.seconds) > SECONDS_SLACK) return no(REVIEW_REASONS.length);
  if (!input.footage_upload) {
    // A video post is never silent, and its clip carries no writing of its own: the only words are the headline's.
    if (m.audio < 1) return no(REASONS.silent);
    if (state.footage_writing?.writing) return no(REASONS.writing);
  }
  if (hasTitleSequence(input) && (state.hook_kind !== "type" || !state.payoff_path || !state.payoff_box || state.payoff_path === state.hook_path)) return no(REVIEW_REASONS.type);
  if (input.copy?.length && state.hook_kind === "type") {
    if (!state.hook_path || !state.hook_box) return no(REVIEW_REASONS.type);
    if (state.title_missing_letters) return no(REVIEW_REASONS.letters);
    if (state.title_needs_backing && !state.title_backing) return no(REVIEW_REASONS.backing);
  }
  // The plate is checked only for a video put together since it existed (`repairs`): one already joined keeps its logo as it was.
  const pick = state.logo_pick as VideoLogoPick | undefined;
  if (state.repairs && input.show_logo !== false && pick && logoNeedsPlate(pick) && !state.logo_plate) return no(REVIEW_REASONS.plate);
  return { ok: true };
}
