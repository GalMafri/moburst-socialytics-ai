// 8 Dec 2026: 3 of Jonathan Wolf's 7 AI photos came back framed: a white surround, white bars down both sides, and a
// lighter panel set into the picture. The prompt already said the scene fills the picture; the model drew a frame anyway.
// An AI photo of a person is now looked at once after it is made, and a framed one is made once more with the fill restated.
import { describe, expect, it, vi } from "vitest";
import { FRAME_QUESTION, FRAME_RETRY_BEFORE_MS, REFILL, parseFrameVerdict, refillFramed } from "../../../supabase/functions/generate-post-image/frameCheck";

const BAND_WORDS = /\bmargins?\b|\bborders?\b|\bposter\b|\bpage\b|passe-?partout|\bmat(te)?\b|\bwhite edge/i;
const FRAME_WORDS = /\bframe[sd]?\b/i;

describe("parseFrameVerdict", () => {
  it("reads the answer, with or without words around the JSON", () => {
    expect(parseFrameVerdict('{"framed": true, "reason": "White surround on all sides"}')).toEqual({ framed: true, reason: "White surround on all sides" });
    expect(parseFrameVerdict('Here you go: {"framed": false, "reason": "Scene reaches every edge"} ok')).toEqual({ framed: false, reason: "Scene reaches every edge" });
  });

  it("counts anything unreadable as not framed, so a bad answer never costs a second image", () => {
    for (const text of ["", "yes", "{not json}", '{"framed": "yes"}', "null"]) expect(parseFrameVerdict(text).framed).toBe(false);
  });
});

describe("what the image model is told the second time", () => {
  it("names no band, border, mat or frame: models draw the nouns they are given", () => {
    expect(REFILL).not.toMatch(BAND_WORDS);
    expect(REFILL).not.toMatch(FRAME_WORDS);
    expect(REFILL).toMatch(/all four sides/);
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
    expect(out).toEqual({ image: first, framed: false, retried: false, reason: "fine" });
    expect(rerender).not.toHaveBeenCalled();
  });

  it("makes a framed image once more and keeps the new one", async () => {
    const rerender = vi.fn(async () => second);
    const out = await refillFramed({ image: first, elapsedMs: 20_000, check: async () => ({ framed: true, reason: "white bars" }), rerender });
    expect(out).toEqual({ image: second, framed: true, retried: true, reason: "white bars" });
    expect(rerender).toHaveBeenCalledTimes(1);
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

  it("a check that fails keeps the image", async () => {
    const rerender = vi.fn();
    const out = await refillFramed({ image: first, elapsedMs: 1_000, check: async () => { throw new Error("Anthropic 529"); }, rerender });
    expect(out).toMatchObject({ image: first, framed: false, retried: false });
    expect(rerender).not.toHaveBeenCalled();
  });
});
