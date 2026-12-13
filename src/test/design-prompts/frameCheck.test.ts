// 8 Dec 2026: 3 of Jonathan Wolf's 7 AI photos came back framed: a white surround, white bars down both sides, and a
// lighter panel set into the picture. The prompt already said the scene fills the picture; the model drew a frame anyway.
// An AI photo of a person is now looked at once after it is made, and a framed one is made once more with the fill restated.
import { describe, expect, it, vi } from "vitest";
import { withinTime, copyForCheck, FRAME_CHECK_MAX_B64, FRAME_QUESTION, FRAME_RETRY_BEFORE_MS, PLAIN_SURFACES, REFILL, parseFrameVerdict, refillFramed, retryNotes } from "../../../supabase/functions/generate-post-image/frameCheck";

const BAND_WORDS = /\bmargins?\b|\bborders?\b|\bposter\b|\bpage\b|passe-?partout|\bmat(te)?\b|\bwhite edge/i;
const FRAME_WORDS = /\bframe[sd]?\b/i;

describe("parseFrameVerdict", () => {
  it("reads the answer, with or without words around the JSON", () => {
    expect(parseFrameVerdict('{"framed": true, "reason": "White surround on all sides"}')).toEqual({ framed: true, writing: false, reason: "White surround on all sides" });
    expect(parseFrameVerdict('Here you go: {"framed": false, "writing": true, "reason": "Garbled brand name on the juice cartons"} ok')).toEqual({ framed: false, writing: true, reason: "Garbled brand name on the juice cartons" });
  });

  it("counts anything unreadable as not framed, so a bad answer never costs a second image", () => {
    for (const text of ["", "yes", "{not json}", '{"framed": "yes", "writing": "yes"}', "null"]) {
      expect(parseFrameVerdict(text).framed).toBe(false);
      expect(parseFrameVerdict(text).writing ?? false).toBe(false);
    }
  });
});

describe("what the image model is told the second time", () => {
  it("names no band, border, mat or frame: models draw the nouns they are given", () => {
    expect(REFILL).not.toMatch(BAND_WORDS);
    expect(REFILL).not.toMatch(FRAME_WORDS);
    expect(REFILL).toMatch(/all four sides/);
  });

  it("asks for plain surfaces after writing, naming no text, letter, label or sign: models draw the nouns they are given", () => {
    expect(PLAIN_SURFACES).not.toMatch(/\b(text|words?|letter(s|ing)?|labels?|signs?|logos?|brand|print(ed)? text|writing|numbers?)\b/i);
    expect(PLAIN_SURFACES).toMatch(/plain and unmarked/);
  });

  it("restates only what the first image got wrong", () => {
    expect(retryNotes({ framed: true, writing: false, reason: "" })).toBe(REFILL);
    expect(retryNotes({ framed: false, writing: true, reason: "" })).toBe(PLAIN_SURFACES);
    expect(retryNotes({ framed: true, writing: true, reason: "" })).toBe(`${REFILL}\n\n${PLAIN_SURFACES}`);
  });

  it("the question asks about writing in each place it was seen on 9 and 13 Dec, garbled or readable", () => {
    for (const kind of [/packaging/i, /book/i, /strap|tag/i, /garbled/i, /writing/i]) expect(FRAME_QUESTION).toMatch(kind);
  });

  it("the question asks about each kind seen on 8 Dec", () => {
    for (const kind of [/surround/i, /bars?/i, /inset|panel/i, /four edges|all four/i]) expect(FRAME_QUESTION).toMatch(kind);
  });
});

describe("refillFramed", () => {
  const first = { b64: "FIRST", mime: "image/png" };
  const second = { b64: "SECOND", mime: "image/png" };

  it("keeps an image that fills the picture and makes nothing more", async () => {
    const rerender = vi.fn();
    const out = await refillFramed({ image: first, elapsedMs: 20_000, check: async () => ({ framed: false, reason: "fine" }), rerender });
    expect(out).toEqual({ image: first, framed: false, writing: false, retried: false, reason: "fine" });
    expect(rerender).not.toHaveBeenCalled();
  });

  it("makes a framed image once more and keeps the new one", async () => {
    const rerender = vi.fn(async () => second);
    const out = await refillFramed({ image: first, elapsedMs: 20_000, check: async () => ({ framed: true, reason: "white bars" }), rerender });
    expect(out).toEqual({ image: second, framed: true, writing: false, retried: true, reason: "white bars" });
    expect(rerender).toHaveBeenCalledTimes(1);
  });

  it("makes an image with writing on it once more, telling the model what was wrong (13 Dec 2026)", async () => {
    const rerender = vi.fn(async () => second);
    const verdict = { framed: false, writing: true, reason: "lettering on a lanyard" };
    const out = await refillFramed({ image: first, elapsedMs: 20_000, check: async () => verdict, rerender });
    expect(out).toEqual({ image: second, framed: false, writing: true, retried: true, reason: "lettering on a lanyard" });
    expect(rerender).toHaveBeenCalledWith(verdict);
  });

  it("keeps the first image when the second attempt fails or gives nothing", async () => {
    for (const rerender of [async () => null, async () => { throw new Error("Gemini 500"); }]) {
      const out = await refillFramed({ image: first, elapsedMs: 20_000, check: async () => ({ framed: true, reason: "x" }), rerender });
      expect(out.image).toBe(first);
      expect(out.retried).toBe(false);
    }
  });

  it("does not try again when the request is too far along to fit a second image before the caller stops waiting", async () => {
    const rerender = vi.fn();
    const out = await refillFramed({ image: first, elapsedMs: FRAME_RETRY_BEFORE_MS + 1, check: async () => ({ framed: true, reason: "x" }), rerender });
    expect(out.image).toBe(first);
    expect(rerender).not.toHaveBeenCalled();
  });

  it("counts the time the check itself took before deciding there is room for a second image (D8-04)", async () => {
    let clock = 55_000;
    const rerender = vi.fn(async () => second);
    const out = await refillFramed({
      image: first,
      elapsedMs: () => clock,
      check: async () => { clock += 10_000; return { framed: true, reason: "x" }; },
      rerender,
    });
    expect(out.image).toBe(first);
    expect(out.retried).toBe(false);
    expect(rerender).not.toHaveBeenCalled();
  });

  it("a check that fails keeps the image", async () => {
    const rerender = vi.fn();
    const out = await refillFramed({ image: first, elapsedMs: 1_000, check: async () => { throw new Error("Anthropic 529"); }, rerender });
    expect(out).toMatchObject({ image: first, framed: false, retried: false });
    expect(rerender).not.toHaveBeenCalled();
  });
});

// 8 Dec 2026, root cause: two of the three framed photos (31 Dec, 5 Jan) had a flat white surround on all four sides
// (86/86/92/92 px and 35/36/41/41 px on 1856x2304). That kind is found in the pixels and cut off, for free, before the
// paid look; the photo is then cropped back to its own shape.
import { fillCrop, surroundOf } from "../../../supabase/functions/generate-post-image/frameCheck";

type Px = { width: number; height: number; data: Uint8ClampedArray };

/** A busy "photo" (varied pixels), with an optional flat band of `colour` on each side. */
function picture(width: number, height: number, band: { top: number; right: number; bottom: number; left: number } | null, colour = [250, 250, 248]): Px {
  const data = new Uint8ClampedArray(width * height * 4);
  let seed = 7;
  const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 256;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    const inBand = band && (y < band.top || y >= height - band.bottom || x < band.left || x >= width - band.right);
    const [r, g, b] = inBand ? colour : [rnd(), rnd(), rnd()];
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
  }
  return { width, height, data };
}

describe("surroundOf: a flat surround on all four sides", () => {
  it("finds a white surround like the 31 Dec and 5 Jan photos", () => {
    expect(surroundOf(picture(232, 288, { top: 11, right: 11, bottom: 12, left: 12 }))).toEqual({ top: 11, right: 11, bottom: 12, left: 12 });
    expect(surroundOf(picture(232, 288, { top: 5, right: 4, bottom: 5, left: 5 }))).toEqual({ top: 5, right: 4, bottom: 5, left: 5 });
  });

  it("finds a black surround too", () => {
    expect(surroundOf(picture(200, 250, { top: 8, right: 8, bottom: 8, left: 8 }, [6, 6, 8]))).toEqual({ top: 8, right: 8, bottom: 8, left: 8 });
  });

  it("finds nothing in a photo that reaches every edge", () => {
    expect(surroundOf(picture(232, 288, null))).toBeNull();
  });

  it("finds nothing when a side has no band: a white sky or wall along one or two edges is part of the scene", () => {
    expect(surroundOf(picture(232, 288, { top: 30, right: 0, bottom: 0, left: 0 }))).toBeNull();
    expect(surroundOf(picture(232, 288, { top: 10, right: 10, bottom: 10, left: 0 }))).toBeNull();
  });

  it("finds nothing when the sides are different colours", () => {
    const px = picture(200, 250, { top: 8, right: 8, bottom: 8, left: 8 });
    for (let y = 0; y < 250; y++) for (let x = 0; x < 8; x++) { const i = (y * 200 + x) * 4; px.data[i] = 20; px.data[i + 1] = 30; px.data[i + 2] = 200; }
    expect(surroundOf(px)).toBeNull();
  });

  it("leaves a picture that is mostly flat alone: a band past a fifth of a side is the picture, not a surround", () => {
    expect(surroundOf(picture(200, 250, { top: 60, right: 50, bottom: 60, left: 50 }))).toBeNull();
  });
});

describe("fillCrop: what is kept once the surround is cut", () => {
  it("keeps the largest centred part inside the surround with the picture's own shape", () => {
    const box = fillCrop(1856, 2304, { top: 86, right: 86, bottom: 92, left: 92 });
    expect(box.x).toBeGreaterThanOrEqual(92);
    expect(box.y).toBeGreaterThanOrEqual(86);
    expect(box.x + box.width).toBeLessThanOrEqual(1856 - 86);
    expect(box.y + box.height).toBeLessThanOrEqual(2304 - 92);
    expect(Math.abs(box.width / box.height - 1856 / 2304)).toBeLessThan(0.005);
  });
});

// 8 Dec 2026: decoding the 1856x2304 photo inside generate-post-image (imagescript, about 380 MB) hit the function's
// compute limit after the image was paid for (WORKER_RESOURCE_LIMIT), so every AI person photo failed. The function
// must never open the full image.
import { readFileSync } from "node:fs";
describe("generate-post-image stays inside its limits", () => {
  it("never decodes the full image in the function", () => {
    const src = readFileSync("supabase/functions/generate-post-image/index.ts", "utf8");
    expect(src).not.toMatch(/imagescript|Image\.decode/);
  });
});

describe("copyForCheck (D8-03)", () => {
  const big = { b64: "A".repeat(FRAME_CHECK_MAX_B64 + 1), mime: "image/png" };
  it("sends a copy under the limit for an image over it", async () => {
    const out = await copyForCheck(big, async () => ({ b64: "small", mime: "image/jpeg" }));
    expect(out).toEqual({ b64: "small", mime: "image/jpeg" });
  });
  it("leaves a small image alone and asks for no copy", async () => {
    const shrink = vi.fn();
    const small = { b64: "x", mime: "image/png" };
    expect(await copyForCheck(small, shrink)).toBe(small);
    expect(shrink).not.toHaveBeenCalled();
  });
  it("sends the image as it is when no smaller copy can be made", async () => {
    expect(await copyForCheck(big, async () => { throw new Error("render 404"); })).toBe(big);
  });
});

describe("answering before the caller gives up (S-06)", () => {
  it("keeps the first image when the second render is still going at the cap", async () => {
    const first = { b64: "FIRST", mime: "image/png" };
    const started = Date.now();
    const out = await refillFramed({
      image: first,
      elapsedMs: 0,
      check: async () => ({ framed: true, reason: "x" }),
      rerender: async () => withinTime(() => new Promise<{ b64: string; mime: string }>((r) => setTimeout(() => r({ b64: "LATE", mime: "image/png" }), 2_000)), 50),
    });
    expect(Date.now() - started).toBeLessThan(500);
    expect(out.image).toBe(first);
  });
  it("returns the work when it finishes in time", async () => {
    expect(await withinTime(async () => 7, 50)).toBe(7);
  });
});
