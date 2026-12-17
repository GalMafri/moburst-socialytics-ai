// What a video needs, by its format and the shape of its frame (16 Dec 2026): whether
// Socialytics makes it, how long it is, the part of the frame kept clear of the
// platform's own buttons and captions, and the sizes of its headline and
// captions. One table, read by the planner, the headline, the captions, the
// design press and the post's design button. The frame's pixel size is not
// here: it is the platform's upload size (platform_sizes, videoSize.ts).
//
// Free of Deno and network imports: the site imports it too.

export type Orientation = "vertical" | "square" | "landscape";

export interface VideoFormatSpec {
  /** Whether Socialytics makes this video; when not, `why` says so to staff. */
  made: boolean;
  why: string | null;
  /** The length it is made at: one clip (clip.ts CLIP). */
  seconds: number;
  /** The share of the frame kept clear on each side for the platform's own buttons and captions. */
  safe: { top: number; bottom: number; left: number; right: number };
  /** The headline's font size and its smallest size, as shares of the frame's height, and its most rows. */
  title: { size: number; floor: number; rows: number };
  /** The captions' font size for lines and for words, as shares of the frame's shorter side. */
  captions: { lines: number; words: number };
}

/** What staff see when a long video cannot be made. */
export const LONG_VIDEO_NOT_YET = "Not made yet: this post asks for a long video, and Socialytics makes 8-second videos. Make it a Short or a Reel, or film it and add the footage.";

/** A format that asks for a long video: longer than the one 8-second clip every generated video is. */
const LONG_FORMAT = /\blong\b|\blong[\s_-]*(form|video)|explainer|\bstandard[\s_-]*video|tutorial|webinar|podcast|episode|full[\s_-]*length/i;

/** Whether a post's format asks for a long video. */
export function isLongVideoFormat(post: { platform?: string | null; format?: string | null }): boolean {
  return LONG_FORMAT.test(String(post.format ?? "").replace(/_/g, " "));
}

/** The seconds every generated video is made at (clip.ts CLIP.seconds). */
export const VIDEO_SECONDS = 8;

/**
 * The part kept clear. A vertical video is shown full screen under the
 * platform's own buttons (right) and caption and handle (bottom), on every
 * platform that shows vertical video; the most cautious of their published
 * safe zones is used for all. A square or landscape video sits in the feed
 * with a small margin.
 */
const SAFE: Record<Orientation, VideoFormatSpec["safe"]> = {
  // The same margin both sides (17 Dec 2026): a centred headline sits on the frame's centre line, still clear of the buttons on the right.
  vertical: { top: 0.12, bottom: 0.22, left: 0.14, right: 0.14 },
  square: { top: 0.06, bottom: 0.06, left: 0.06, right: 0.06 },
  landscape: { top: 0.06, bottom: 0.06, left: 0.06, right: 0.06 },
};

/** The headline's sizes: large enough to read on a phone; a long copy wraps before it shrinks to the floor. */
const TITLE: Record<Orientation, VideoFormatSpec["title"]> = {
  vertical: { size: 0.055, floor: 0.042, rows: 4 },
  square: { size: 0.06, floor: 0.045, rows: 4 },
  landscape: { size: 0.075, floor: 0.06, rows: 3 },
};

/** Captions: 80 px for lines and 100 px for words on a 1080 px shorter side (16 Dec 2026). */
const CAPTIONS: VideoFormatSpec["captions"] = { lines: 80 / 1080, words: 100 / 1080 };

/** The shape of a frame: square within 5%, else taller or wider. */
export function orientationOf(frame: { width: number; height: number }): Orientation {
  const r = frame.width / frame.height;
  if (Math.abs(r - 1) <= 0.05) return "square";
  return r < 1 ? "vertical" : "landscape";
}

/** What a video post needs, made in a frame of this shape. */
export function videoFormat(post: { platform?: string | null; format?: string | null }, orientation: Orientation): VideoFormatSpec {
  const long = isLongVideoFormat(post);
  return {
    made: !long,
    why: long ? LONG_VIDEO_NOT_YET : null,
    seconds: VIDEO_SECONDS,
    safe: SAFE[orientation],
    title: TITLE[orientation],
    captions: CAPTIONS,
  };
}
