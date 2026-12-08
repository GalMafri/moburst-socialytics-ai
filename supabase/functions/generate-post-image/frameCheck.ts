// An AI photo of a person that came back framed is made once more (8 Dec 2026).
//
// 3 of Jonathan Wolf's 7 AI photos came back with a white surround, white bars down both sides, or a lighter panel set
// into the picture, though the prompt said the scene fills the picture. Each AI photo of a person is looked at once after
// it is made (Claude Haiku, about $0.002, cost feature post.image_check). A framed one is made again with the fill
// restated, once, when there is still time before the caller stops waiting; otherwise, or if that attempt fails, the first
// stays. Designed cards are not checked: a card's flat ground is its design, and would read as a surround.
//
// Kept free of Deno imports so the decision is tested in vitest; index.ts passes in the two calls.

/** What the vision check is asked. It may name frames: it reads an image and draws nothing. */
export const FRAME_QUESTION =
  "Does the photograph or scene in this image reach all four edges of the image? Answer framed=true if ANY of these is there: " +
  "a plain surround or mat on any side (white, black or a flat colour), solid bars down the sides or across the top or bottom, " +
  "the scene shown as a print, card or inset panel set inside a larger background, or a drawn frame or rule around the picture. " +
  "A wall, sky, floor or other real part of the scene touching an edge is not a frame.\n\n" +
  'Output exactly this JSON, nothing else:\n{"framed": true | false, "reason": "one short sentence"}';

/**
 * Said to the image model on the second try. Positive only, with no word for a band, border, mat or frame: image models
 * draw the nouns they are given, negated or not (noInterfaceWords.test.ts).
 */
export const REFILL =
  "## Fill the whole picture\nThe scene itself runs off all four sides of the picture: its own floor, wall, sky or surface touches the top, " +
  "bottom, left and right edges. The photograph is the entire image, edge to edge, with nothing around it.";

/**
 * The latest a second image may start. The tl_image job waits 120 s for the whole request (thought-leadership-jobs/
 * imageJob.ts, IMAGE_TIMEOUT_MS) and a person image takes about 20 s, so a retry started after 60 s could outlive it.
 */
export const FRAME_RETRY_BEFORE_MS = 60_000;

export interface FrameVerdict {
  framed: boolean;
  reason: string;
}

export function parseFrameVerdict(text: string): FrameVerdict {
  const match = String(text ?? "").match(/\{[\s\S]*\}/);
  if (!match) return { framed: false, reason: "no answer" };
  try {
    const v = JSON.parse(match[0]) as { framed?: unknown; reason?: unknown };
    return { framed: v.framed === true, reason: typeof v.reason === "string" ? v.reason : "" };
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
  retried: boolean;
  reason: string;
}

/** Checks the image and, when it is framed and there is time, makes it once more. Never throws. */
export async function refillFramed(a: {
  image: Rendered;
  elapsedMs: number;
  check: (image: Rendered) => Promise<FrameVerdict>;
  rerender: () => Promise<Rendered | null>;
}): Promise<RefillResult> {
  let verdict: FrameVerdict;
  try {
    verdict = await a.check(a.image);
  } catch (e) {
    return { image: a.image, framed: false, retried: false, reason: `check failed: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (!verdict.framed || a.elapsedMs > FRAME_RETRY_BEFORE_MS) return { image: a.image, framed: verdict.framed, retried: false, reason: verdict.reason };
  try {
    const again = await a.rerender();
    if (again?.b64 && again.mime) return { image: again, framed: true, retried: true, reason: verdict.reason };
  } catch (e) {
    console.warn("[generate-post-image] framed image: second attempt failed, keeping the first:", e instanceof Error ? e.message : String(e));
  }
  return { image: a.image, framed: true, retried: false, reason: verdict.reason };
}
