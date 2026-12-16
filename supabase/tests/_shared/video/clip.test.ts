// @vitest-environment node
import { describe, it, expect } from "vitest";
import { CLIP_LOST_MS, OLD_STEPS, ORDER_GRACE_MS, clipOrderOf, clipOutcome, clipRequest, clipOrderDecision, footageRules, framePrompt, needsClipPrice, REASONS } from "../../../functions/_shared/video/clip";
import { VIDEO_MODEL } from "../../../functions/_shared/higgsfield/generate";

describe("clipRequest", () => {
  it("fixes every clip's settings and never passes video references", () => {
    const r = clipRequest("prompt", "frame-1", ["k1", "k2"]);
    expect(r).toMatchObject({ prompt: "prompt", aspect: "9:16", seconds: 8, resolution: "1080p", withAudio: true, model: VIDEO_MODEL, startImageId: "frame-1", referenceIds: ["k1", "k2"] });
    expect(r).not.toHaveProperty("videoReferenceIds");
    expect(r.referenceIds).toEqual(["k1", "k2"]);
  });
});

const NOW = Date.parse("2026-11-11T12:00:00.000Z");

describe("clipOrderDecision", () => {
  it("orders once, at or under the approved price", () => {
    expect(clipOrderDecision(null, 128, 128, 1000, NOW)).toEqual({ action: "order" });
    expect(clipOrderDecision(null, 128, 120, 1000, NOW)).toEqual({ action: "order" });
    expect(clipOrderDecision(null, 128, 144, 1000, NOW)).toEqual({ action: "stop", reason: REASONS.price });
    expect(clipOrderDecision(null, null, 128, 1000, NOW)).toEqual({ action: "stop", reason: REASONS.unquoted });
    // A video never priced stops at once, without waiting for a price to read.
    expect(clipOrderDecision(null, null, null, 1000, NOW)).toEqual({ action: "stop", reason: REASONS.unquoted });
    expect(clipOrderDecision(null, 128, null, 1000, NOW)).toEqual({ action: "wait" });
    expect(clipOrderDecision(null, 128, 128, 100, NOW)).toEqual({ action: "stop", reason: REASONS.balance });
    expect(clipOrderDecision(null, 128, 128, null, NOW)).toEqual({ action: "order" });
  });
  it("needs a balance that covers the live price, not only the floor", () => {
    expect(clipOrderDecision(null, 144, 144, 135, NOW)).toEqual({ action: "stop", reason: REASONS.balance });
    expect(clipOrderDecision(null, 144, 128, 135, NOW)).toEqual({ action: "order" });
    expect(clipOrderDecision(null, 144, 144, 144, NOW)).toEqual({ action: "order" });
  });
  it("never orders again once an order is recorded", () => {
    expect(clipOrderDecision({ price: 128, at: "x", job_id: "j" }, 128, 100, 1000, NOW)).toEqual({ action: "wait" });
    // Without a job id, the order's pass may still be submitting: it is waited for, then taken as lost.
    const at = (ms: number) => new Date(NOW - ms).toISOString();
    expect(clipOrderDecision({ price: 128, at: at(60_000) }, 128, 100, 1000, NOW)).toEqual({ action: "wait" });
    expect(clipOrderDecision({ price: 128, at: at(ORDER_GRACE_MS + 1) }, 128, 100, 1000, NOW)).toEqual({ action: "stop", reason: REASONS.lostOrder });
    expect(clipOrderDecision({ price: 128, at: "x" }, 128, 100, 1000, NOW)).toEqual({ action: "stop", reason: REASONS.lostOrder });
    expect(ORDER_GRACE_MS).toBe(10 * 60_000);
  });
});

describe("needsClipPrice", () => {
  it("prices a generated video at its own click, unless a price was approved already", () => {
    expect(needsClipPrice("video", null, undefined)).toBe(true);
    expect(needsClipPrice("video", "", undefined)).toBe(true);
    // The week's press approved it (or could not read it): no second read.
    expect(needsClipPrice("video", null, 128)).toBe(false);
    expect(needsClipPrice("video", null, null)).toBe(false);
  });

  it("reads no price for a still or for a filmed clip, which orders no paid clip", () => {
    expect(needsClipPrice("single", null, undefined)).toBe(false);
    expect(needsClipPrice("carousel", null, undefined)).toBe(false);
    expect(needsClipPrice("video", "c1/footage.mp4", undefined)).toBe(false);
  });
});

describe("clipOrderOf", () => {
  it("reads the column as an order only when it holds an object", () => {
    expect(clipOrderOf({ price: 1, at: "x" })).toEqual({ price: 1, at: "x" });
    for (const v of [null, undefined, "x", 3, []]) expect(clipOrderOf(v)).toBeNull();
  });
});

describe("clipOutcome", () => {
  const HOUR = 60 * 60_000;
  it("is ready only with a finished clip's file", () => {
    expect(clipOutcome({ status: "completed", result_url: "u" }, 0, 1)).toBe("ready");
  });
  it("asks again about a completed clip whose file is not given yet, until CLIP_LOST_MS", () => {
    // QA 22 Nov 2026 (P53-07): it was taken as a failure, giving up a paid clip.
    expect(clipOutcome({ status: "completed", result_url: null }, 0, 1)).toBe("running");
    expect(clipOutcome({ status: "completed" }, 0, 4 * HOUR)).toBe("lost");
    expect(clipOutcome({ status: "completed", error: "no file" }, 0, 1)).toBe("failed");
  });
  it("is failed when the video service ends the clip any other way", () => {
    expect(clipOutcome({ status: "failed" }, 0, 1)).toBe("failed");
    for (const status of ["nsfw", "canceled", "timed_out"]) expect(clipOutcome({ status }, 0, 1)).toBe("failed");
    expect(clipOutcome({ status: "running", error: "boom" }, 0, 1)).toBe("failed");
  });
  it("keeps waiting for a running clip until CLIP_LOST_MS, then takes it as lost", () => {
    expect(CLIP_LOST_MS).toBe(3 * HOUR);
    expect(clipOutcome({ status: "running" }, 0, HOUR)).toBe("running");
    expect(clipOutcome({ status: "running" }, 0, 4 * HOUR)).toBe("lost");
    expect(clipOutcome(undefined, 0, HOUR)).toBe("running");
    expect(clipOutcome(undefined, 0, 4 * HOUR)).toBe("lost");
  });
});

describe("framePrompt", () => {
  it("draws the video's opening frame at 9:16 from its brief, to the footage's rules", () => {
    const p = framePrompt("a shrimp frying", "RULES");
    expect(p).toContain("a shrimp frying");
    expect(p).toContain("RULES");
    expect(p).toContain("opening frame");
    expect(p).toContain("9:16");
  });
  // 16 Dec 2026: a frame drawn again is told why the earlier ones were turned down, before the rules.
  it("a frame drawn again names why the earlier ones were rejected; a first frame is asked for as before", () => {
    expect(framePrompt("a shrimp frying", "RULES", undefined, [])).toBe(framePrompt("a shrimp frying", "RULES"));
    const p = framePrompt("a shrimp frying", "RULES", undefined, ["it showed writing (a menu board behind the cook)", "it showed another brand's mark (a sauce bottle)"]);
    expect(p).toContain("Earlier opening frames were rejected: it showed writing (a menu board behind the cook); it showed another brand's mark (a sauce bottle). Choose a setting and framing where that cannot appear.");
    expect(p.indexOf("Earlier opening frames")).toBeLessThan(p.indexOf("RULES"));
  });
});

describe("REASONS", () => {
  it("are plain sentences with no dashes", () => {
    for (const r of Object.values(REASONS)) {
      expect(r).not.toMatch(/[\u2013\u2014]| - /);
      expect(r).toMatch(/\.$/);
    }
    expect(REASONS.unquoted).toBe("This video was not priced when it was queued. Press again to make it.");
  });
});

describe("OLD_STEPS", () => {
  it("names every step from before the video update", () => {
    expect([...OLD_STEPS]).toEqual(["references", "references_wait", "footage", "footage_wait", "hook", "hook_check", "compose", "compose_wait", "clean", "clean_wait"]);
  });
});

describe("footageRules", () => {
  it("allows no text and nothing that carries writing, and names no words", () => {
    for (const r of [footageRules("fictional"), footageRules("none"), footageRules(undefined)]) {
      expect(r).toContain("No text, letters, numbers, captions, subtitles, logos or watermarks anywhere in frame");
      expect(r).toContain("nothing that carries writing (no signs, labels, scoreboards, banners, packaging text, pills or buttons");
      expect(r).toContain("shirts, jerseys and kits are plain, with no numbers, names or crests");
      expect(r).toContain("no screens, dashboards, charts, documents or interfaces");
      expect(r).not.toMatch(/spelled exactly|Lettering only/);
      expect(r).not.toMatch(/[\u2013\u2014]/);
    }
    expect(footageRules("fictional")).toContain("made-up characters");
    expect(footageRules("none")).toContain("No real or identifiable people");
    expect(footageRules.length).toBe(1);
  });
});

// 16 Dec 2026: a redrawn frame is told where the writing was, never the words read there.
import { placeOnly } from "../../../functions/_shared/video/clip";
describe("placeOnly", () => {
  it("keeps the place and leaves out the words read", () => {
    expect(placeOnly('a sign reading "SALE" on the wall')).toBe(" (a sign)");
    expect(placeOnly("a menu board behind the cook")).toBe(" (a menu board behind the cook)");
    expect(placeOnly("a bottle labelled Heinz")).toBe(" (a bottle)");
    expect(placeOnly("")).toBe("");
  });
});
