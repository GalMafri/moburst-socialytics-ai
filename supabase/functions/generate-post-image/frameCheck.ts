// An AI photo of a person that came back framed is made once more (8 Dec 2026).
//
// 3 of Jonathan Wolf's 7 AI photos came back with a white surround, white bars down both sides, or a lighter panel set
// into the picture, though the prompt said the scene fills the picture. Each AI photo of a person is looked at once after
// it is made (Claude Haiku, about $0.002, cost feature post.image_check). A framed one is made again with the fill
// restated, once, when there is still time before the caller stops waiting; otherwise, or if that attempt fails, the first
// stays. Designed cards are not checked for a surround: a card's flat ground is its design. Their words and objects are
// read back by cardCheck.ts (14 Dec 2026).
//
// 13 Dec 2026: the same look also asks whether the picture carries any writing. The prompt bans words and, since 8 Dec,
// picks a subject without writing, yet 2 of Wendover's 10 AI photos still had invented lettering (juice cartons and a
// book; a lanyard on a photo made after that rule). A photo with writing is made once more, as a framed one is.
//
// Kept free of Deno imports so the decision is tested in vitest; index.ts passes in the two calls.

/** What the vision check is asked. It may name frames and writing: it reads an image and draws nothing. */
export const FRAME_QUESTION =
  "Answer two questions about this image.\n\n" +
  "1. Does the photograph or scene reach all four edges of the image? Answer framed=true if ANY of these is there: " +
  "a plain surround or mat on any side (white, black or a flat colour), solid bars down the sides or across the top or bottom, " +
  "the scene shown as a print, card or inset panel set inside a larger background, or a drawn frame or rule around the picture. " +
  "A wall, sky, floor or other real part of the scene touching an edge is not a frame.\n\n" +
  "2. Is there any writing anywhere in the picture? Answer writing=true for ANY letters, words, numbers or brand names, readable or garbled: " +
  "on packaging, a book cover or spine, paper, a sign, a strap or tag, clothing, a screen or a label. " +
  "Answer writing=false only when no surface carries any lettering at all.\n\n" +
  'Output exactly this JSON, nothing else:\n{"framed": true | false, "writing": true | false, "reason": "one short sentence"}';

/**
 * Said to the image model on the second try. Positive only, with no word for a band, border, mat or frame: image models
 * draw the nouns they are given, negated or not (noInterfaceWords.test.ts).
 */
export const REFILL =
  "## Fill the whole picture\nThe scene itself runs off all four sides of the picture: its own floor, wall, sky or surface touches the top, " +
  "bottom, left and right edges. The photograph is the entire image, edge to edge, with nothing around it.";

/**
 * Said to the image model when the first photo carried writing (13 Dec 2026: a Wendover photo made after the no-words
 * rule still had garbled lettering on a lanyard, and an earlier one on juice cartons and a book). Positive only, with no
 * word for text, letters, labels or signs: image models draw the nouns they are given.
 */
export const PLAIN_SURFACES =
  "## Plain surfaces\nEvery object and surface in the photograph is plain and unmarked: bare wood, fabric, metal, glass, " +
  "paint and natural textures in solid colours, as they are before anything is printed on them.";

/**
 * The latest a second image may start. The tl_image job waits 120 s for the whole request (thought-leadership-jobs/
 * imageJob.ts, IMAGE_TIMEOUT_MS) and a person image takes about 20 s, so a retry started after 60 s could outlive it.
 */
export const FRAME_RETRY_BEFORE_MS = 60_000;

/**
 * The request answers by this time from its start. The tl_image job gives up at 120 s and asks again 5 minutes later, so
 * a render still going then is paid for twice. An image already paid for is returned rather than lost.
 */
export const ANSWER_BY_MS = 100_000;

/** The result of `work`, or null when it has not finished within `ms` (what it makes after that is left to finish unused). */
export async function withinTime<T>(work: () => Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), Math.max(0, ms)); });
  try {
    return await Promise.race([work().catch((e) => { throw e; }), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Anthropic refuses an image over 5 MB; the base64 body counts. Kept under it with room for the request. */
export const FRAME_CHECK_MAX_B64 = 4_800_000;

/**
 * The copy of the image the check looks at. A full-size photo (about 260 of 600 recent ones are over the limit once
 * encoded) is sent as a smaller copy made by `shrink` (the storage service's resizer, no decode in the function).
 * If that fails, the image goes as it is, as before, and the reason is logged.
 */
export async function copyForCheck(image: Rendered, shrink: (image: Rendered) => Promise<Rendered>): Promise<Rendered> {
  if (image.b64.length <= FRAME_CHECK_MAX_B64) return image;
  try {
    const small = await shrink(image);
    if (small?.b64 && small.b64.length <= FRAME_CHECK_MAX_B64) return small;
    console.warn("[generate-post-image] frame check: the smaller copy is still over the limit");
  } catch (e) {
    console.warn("[generate-post-image] frame check: no smaller copy:", e instanceof Error ? e.message : String(e));
  }
  return image;
}

export interface FrameVerdict {
  framed: boolean;
  /** Letters, words or numbers anywhere in the picture (13 Dec 2026). Absent counts as none. */
  writing?: boolean;
  reason: string;
}

export function parseFrameVerdict(text: string): FrameVerdict {
  const match = String(text ?? "").match(/\{[\s\S]*\}/);
  if (!match) return { framed: false, reason: "no answer" };
  try {
    const v = JSON.parse(match[0]) as { framed?: unknown; writing?: unknown; reason?: unknown };
    return { framed: v.framed === true, writing: v.writing === true, reason: typeof v.reason === "string" ? v.reason : "" };
  } catch {
    return { framed: false, reason: "unreadable answer" };
  }
}

export interface Rendered {
  b64: string;
  mime: string;
}

export interface RefillResult {
  image: Rendered;
  framed: boolean;
  writing: boolean;
  retried: boolean;
  reason: string;
}

/** Checks the image and, when it is framed or carries writing and there is time, makes it once more. Never throws. */
export async function refillFramed(a: {
  image: Rendered;
  /** Time spent on the request so far. A function is read after the check, which takes seconds of its own. */
  elapsedMs: number | (() => number);
  check: (image: Rendered) => Promise<FrameVerdict>;
  /** Makes the image again, told what the first one got wrong. */
  rerender: (verdict: FrameVerdict) => Promise<Rendered | null>;
}): Promise<RefillResult> {
  let verdict: FrameVerdict;
  try {
    verdict = await a.check(a.image);
  } catch (e) {
    return { image: a.image, framed: false, writing: false, retried: false, reason: `check failed: ${e instanceof Error ? e.message : String(e)}` };
  }
  const framed = verdict.framed, writing = verdict.writing === true;
  const kept = { image: a.image, framed, writing, retried: false, reason: verdict.reason };
  if ((!framed && !writing) || (typeof a.elapsedMs === "function" ? a.elapsedMs() : a.elapsedMs) > FRAME_RETRY_BEFORE_MS) return kept;
  try {
    const again = await a.rerender(verdict);
    if (again?.b64 && again.mime) return { ...kept, image: again, retried: true };
  } catch (e) {
    console.warn("[generate-post-image] second attempt failed, keeping the first:", e instanceof Error ? e.message : String(e));
  }
  return kept;
}

/** What the second attempt is told: the fill when the first was framed, plain surfaces when it carried writing. */
export function retryNotes(verdict: FrameVerdict): string {
  return [verdict.framed ? REFILL : "", verdict.writing ? PLAIN_SURFACES : ""].filter(Boolean).join("\n\n");
}

// ── A flat surround, found in the pixels (8 Dec 2026, root cause) ──
//
// Two of the three framed photos (31 Dec and 5 Jan) were a full-bleed photo with a flat white surround on all four
// sides. That kind needs no paid look and no second image: it is found here and cut off, and the photo is cropped back to
// its own shape. The paid look stays for what pixels cannot find (a drawn panel set inside the scene).

export interface Pixels {
  width: number;
  height: number;
  /** RGBA, 4 bytes a pixel, rows top to bottom. */
  data: Uint8Array | Uint8ClampedArray;
}

export interface Surround {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** How far a pixel may be from the surround's colour (summed over R, G and B). JPEG-like noise stays well under it. */
const SURROUND_TOLERANCE = 36;
/** The share of a line's pixels that must be the surround's colour. */
const SURROUND_SHARE = 0.98;
/** A surround is at most this share of a side; more than that is the picture. */
const SURROUND_MAX = 0.2;

function colourAt(p: Pixels, x: number, y: number): [number, number, number] {
  const i = (y * p.width + x) * 4;
  return [p.data[i], p.data[i + 1], p.data[i + 2]];
}

const near = (a: [number, number, number], b: [number, number, number]) =>
  Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) <= SURROUND_TOLERANCE;

/** How many lines in from one side are the colour `c`, up to `max`. */
function bandDepth(p: Pixels, c: [number, number, number], side: keyof Surround, max: number): number {
  const across = side === "top" || side === "bottom" ? p.width : p.height;
  const step = Math.max(1, Math.floor(across / 400));
  for (let d = 0; d < max; d++) {
    let hit = 0;
    let seen = 0;
    for (let k = 0; k < across; k += step) {
      const [x, y] = side === "top" ? [k, d] : side === "bottom" ? [k, p.height - 1 - d] : side === "left" ? [d, k] : [p.width - 1 - d, k];
      seen++;
      if (near(colourAt(p, x, y), c)) hit++;
    }
    if (hit / seen < SURROUND_SHARE) return d;
  }
  return max;
}

/** The flat surround on all four sides of a picture, or null when any side reaches the edge. */
export function surroundOf(p: Pixels): Surround | null {
  if (p.width < 16 || p.height < 16) return null;
  const c = colourAt(p, 0, 0);
  const corners = [colourAt(p, p.width - 1, 0), colourAt(p, 0, p.height - 1), colourAt(p, p.width - 1, p.height - 1)];
  if (!corners.every((k) => near(k, c))) return null;
  const maxV = Math.floor(p.height * SURROUND_MAX);
  const maxH = Math.floor(p.width * SURROUND_MAX);
  const s: Surround = {
    top: bandDepth(p, c, "top", maxV + 1),
    right: bandDepth(p, c, "right", maxH + 1),
    bottom: bandDepth(p, c, "bottom", maxV + 1),
    left: bandDepth(p, c, "left", maxH + 1),
  };
  const minV = Math.max(2, Math.round(p.height * 0.005));
  const minH = Math.max(2, Math.round(p.width * 0.005));
  if (s.top < minV || s.bottom < minV || s.left < minH || s.right < minH) return null;
  if (s.top > maxV || s.bottom > maxV || s.left > maxH || s.right > maxH) return null;
  return s;
}

/** The largest centred part inside the surround with the picture's own shape: what is kept and scaled back to full size. */
export function fillCrop(width: number, height: number, s: Surround): { x: number; y: number; width: number; height: number } {
  const innerW = width - s.left - s.right;
  const innerH = height - s.top - s.bottom;
  const ratio = width / height;
  let w = innerW;
  let h = Math.floor(w / ratio);
  if (h > innerH) {
    h = innerH;
    w = Math.floor(h * ratio);
  }
  return { x: s.left + Math.floor((innerW - w) / 2), y: s.top + Math.floor((innerH - h) / 2), width: w, height: h };
}
