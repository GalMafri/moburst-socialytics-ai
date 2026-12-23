// supabase/functions/_shared/canva/brief.ts
//
// The instruction the image model gets when it designs a post. Free of Deno
// and network imports so it can be tested.
//
// What the model is given (proven on Bader, LegaBot and Moburst, 13 Oct 2026):
//   - a canvas: the client's background colour with the client's logo file
//     already placed at the client's habitual spot, locked by a mask shaped
//     like the logo's letters;
//   - three of the client's own posts as its visual language;
//   - the picture as a positive description in the client's own visual
//     vocabulary (naming what to avoid invites it);
//   - the post's copy, to be spelled exactly.
// The worker replaces the drawn mark with the real file. Type remains
// part of the picture, so the worker checks it before delivery.

import { typeDirection } from "../design/postLayout.ts";
import { STORY_SAFE, STORY_SURFACE } from "../design/story.ts";
import { shapeLabel } from "../design/shape.ts";
import { cleanLogoSpot, spotWords } from "../design/logoSpot.ts";

export interface GenerateInput {
  brand_name: string;
  platform: string;
  /** The picture, described positively in the client's own visual vocabulary. */
  concept: string;
  /** Background colour of the canvas behind the locked logo, e.g. "#0B0E1A". */
  background: string;
  /** Paths in the design-references bucket: the client's own posts. */
  refs: string[];
  /**
   * The canvas size in pixels; 4:5 (1088x1360) when absent. Video cards and Stories are 9:16.
   * Since 17 Nov 2026 a still carries the page of its platform's shape (_shared/design/platformSize.ts).
   */
  size?: { width: number; height: number };
  /**
   * The platform_sizes row the design was requested with: the shape it is delivered in and the size its delivery
   * never goes below (canva/finish.ts, deliveredSize). Absent on a job from before 17 Nov 2026, delivered 1440 wide.
   */
  deliver?: { width: number; height: number; platform?: string; format?: string };
  /** A video's opening or closing card, rather than a post or a carousel slide. */
  video_card?: "cover" | "end";
  /** "story": a Facebook or Instagram Story, seen full screen (_shared/design/story.ts). */
  surface?: typeof STORY_SURFACE;
  /** The note the person who asked for the design left on Regenerate (design_requests.note). */
  note?: string | null;
  /**
   * The logo spot chosen for this design on Regenerate (design_requests.logo_spot, _shared/design/logoSpot.ts):
   * the canvas carries the logo there in place of the client's own spot. Absent for the client's own spot.
   */
  logo_spot?: string | null;
}

export interface SlideContext {
  /** 0 for the cover. */
  index: number;
  count: number;
  /** Whether the cover is passed as the second image (every slide after the first). */
  withCover: boolean;
}

export function designPrompt(g: Pick<GenerateInput, "brand_name" | "platform" | "concept" | "video_card" | "surface" | "note" | "size" | "logo_spot"> & { background?: string }, copy: string[], refCount: number, slide?: SlideContext, words: string[] = [], history?: unknown): string {
  // The shape of the page a post or a carousel slide is drawn on: 4:5 unless the job carries another. A Story and a video card name their own.
  const shape = g.size ? shapeLabel(g.size) : "4:5";
  // The text the design's cards carry beyond the headline (17 Dec 2026, Slide.words); a design without any reads as it always did.
  const pieces = words.length ? ` The cards, panels, screens or list in the design carry this text, each piece once and spelled exactly: ${words.map((w) => `"${w}"`).join(", ")}.` : "";
  const lines = [`Headline, spelled exactly: "${copy[0]}"`, ...copy.slice(1).map((t) => `Second line, spelled exactly: "${t}"`)].join(" ") + pieces;
  // The person's note, after the picture; the logo stays the brand's own file in its spot. When a spot was chosen
  // for this design the canvas already carries the logo there (team sync, 2 Dec 2026): the note may ask for the
  // move, so it is no longer read against the logo, and the picture leaves room for the logo at its new spot.
  const note = String(g.note ?? "").trim();
  const spot = cleanLogoSpot(g.logo_spot);
  const noted = (note ? (spot ? `Follow this note from the person who asked for the design: "${note}". ` : `Follow this note from the person who asked for the design, keeping the logo exactly as it is: "${note}". `) : "") +
    (spot ? `This design has the logo at the ${spotWords(spot)}, where the canvas carries it: keep clear space around it there and put nothing over it. ` : "");
  const refsWord = refCount === 1 ? "the other image, which is" : `the other ${numberWord(refCount)} images, which are`;
  const group = !g.video_card && (slide || words.length || copy.length > 1)
    ? "Set the headline and any second line together once. Use only the supplied labels for additional lettering and omit unused panels. "
    : "";
  const type = typeDirection(g.background, history) + group;
  if (g.video_card) {
    // The cards open and close a vertical video; the end card follows the cover's look.
    const which = g.video_card === "cover" ? "the opening card" : "the closing card";
    const cover = slide?.withCover ? "The second image is this video's opening card: keep its background, palette, type and layout so the two cards read as a pair. " : "";
    const refs = slide?.withCover
      ? (refCount === 1 ? "the last image, which is" : `the last ${numberWord(refCount)} images, which are`)
      : refsWord;
    return `The first image is the canvas for ${which} of a new ${g.brand_name} ${g.platform} vertical video (9:16). Its logo is final: keep it exactly as it is, where it is, with clear space around it and nothing over it or touching it. ` +
      cover +
      `Design the card around the logo in the visual language of ${refs} ${g.brand_name}'s own posts, filling the tall frame. The picture shows ${g.concept}. ${noted}` +
      `${type}${lines} Add no other text and no other logo. ${SHARP}`;
  }
  if (g.surface === STORY_SURFACE) {
    // Seen full screen for a few seconds: the picture fills the tall frame, the words stay in Meta's band.
    const pct = (n: number) => `${Math.round(n * 100)}%`;
    return `The first image is the canvas for a new ${g.brand_name} ${g.platform} Story (9:16), seen full screen on a phone. Its logo is final: keep it exactly as it is, where it is, with clear space around it and nothing over it or touching it. ` +
      `Design the whole Story around it in the visual language of ${refsWord} ${g.brand_name}'s own posts, the picture filling the tall frame from edge to edge. The picture shows ${g.concept}. ${noted}` +
      `${type}${lines} Every word sits inside the band that leaves out the top ${pct(STORY_SAFE.top)}, the bottom ${pct(STORY_SAFE.bottom)} and ${pct(STORY_SAFE.left)} at each side of the frame. Add no other text and no other logo. ${SHARP}`;
  }
  if (!slide) {
    return `The first image is the canvas for a new ${g.brand_name} ${g.platform} post (${shape}). Its logo is final: keep it exactly as it is, where it is, with clear space around it and nothing over it or touching it. ` +
      `Design the whole post around it in the visual language of ${refsWord} ${g.brand_name}'s own posts. The picture shows ${g.concept}. ${noted}` +
      `${type}${lines} Add no other text and no other logo. ${SHARP}`;
  }
  const which = slide.index === 0 ? `the cover, slide 1 of ${slide.count}` : `slide ${slide.index + 1} of ${slide.count}`;
  const cover = slide.withCover
    ? `The second image is slide 1 of this same carousel: keep its background, palette, type and where the words sit so the slides read as one series. Its picture is not repeated: this slide has a picture of its own. `
    : "";
  const refs = slide.withCover
    ? (refCount === 1 ? "the last image, which is" : `the last ${numberWord(refCount)} images, which are`)
    : refsWord;
  return `The first image is the canvas for ${which} of a new ${g.brand_name} ${g.platform} carousel (${shape}). Its logo is final: keep it exactly as it is, where it is, with clear space around it and nothing over it or touching it. ` +
    cover +
    `Design the slide around the logo in the visual language of ${refs} ${g.brand_name}'s own posts. The picture shows ${g.concept}. ${noted}` +
    `${type}${lines} Add no other text, no slide numbers and no other logo. ${SHARP}`;
}

/**
 * Every part of the picture in focus. Out-of-focus foreground objects, copied
 * from the depth of field in a client's photos, read as blur on a phone
 * (Lital, 13 Oct: "no blurry images").
 */
const SHARP = "Every part of the picture is in sharp focus, with no blurred or out-of-focus objects.";

function numberWord(n: number): string {
  return ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight"][n] ?? String(n);
}

/** Where the logo file sits on the canvas, in pixels. */
export function canvasLogoRect(placement: { anchor: "left" | "center" | "right"; width: number; top: number; left?: number }, logoW: number, logoH: number, pageW: number, pageH: number) {
  const width = Math.round(placement.width * pageW);
  const height = Math.round((logoH * width) / logoW);
  const x = placement.anchor === "center" ? Math.floor((pageW - width) / 2)
    : placement.anchor === "left" ? Math.round((placement.left ?? 0) * pageW)
    : pageW - Math.round((placement.left ?? 0) * pageW) - width;
  return { x, y: Math.round(placement.top * pageH), width, height };
}

/**
 * Downscale RGBA pixels by area averaging, with alpha premultiplied so a
 * logo's anti-aliased edges stay clean. (The image library only offers
 * nearest-neighbour, which leaves a downscaled logo's edges jagged.)
 */
export function resampleRGBA(src: ArrayLike<number>, sw: number, sh: number, dw: number, dh: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(dw * dh * 4);
  const fx = sw / dw, fy = sh / dh;
  for (let y = 0; y < dh; y++) {
    const y0 = y * fy, y1 = y0 + fy;
    for (let x = 0; x < dw; x++) {
      const x0 = x * fx, x1 = x0 + fx;
      let r = 0, g = 0, b = 0, a = 0, area = 0;
      for (let sy = Math.floor(y0); sy < Math.ceil(y1) && sy < sh; sy++) {
        const wy = Math.min(sy + 1, y1) - Math.max(sy, y0);
        for (let sx = Math.floor(x0); sx < Math.ceil(x1) && sx < sw; sx++) {
          const w = (Math.min(sx + 1, x1) - Math.max(sx, x0)) * wy;
          const i = (sy * sw + sx) * 4;
          const al = src[i + 3] * w;
          r += src[i] * al; g += src[i + 1] * al; b += src[i + 2] * al; a += al; area += w;
        }
      }
      const o = (y * dw + x) * 4;
      if (a > 0) { out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a; }
      out[o + 3] = area > 0 ? a / area : 0;
    }
  }
  return out;
}
