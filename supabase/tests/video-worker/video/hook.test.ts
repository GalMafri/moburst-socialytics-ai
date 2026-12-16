import { describe, expect, it } from "vitest";
import { hookBoxOf } from "../../../functions/video-worker/video/hook";

describe("hookBoxOf", () => {
  it("returns the lettering's box and the layer's size from the service's answer", () => {
    expect(hookBoxOf({ layer: { width: 1088, height: 1936 }, box: { x: 100, y: 800, width: 888, height: 300 }, read: { width: 544, height: 968 } }))
      .toEqual({ box: { x: 100, y: 800, width: 888, height: 300 }, layer: { width: 1088, height: 1936 } });
  });

  it("throws the empty-title error when the layer had no visible pixels", () => {
    expect(() => hookBoxOf({ layer: { width: 1088, height: 1936 }, box: null, read: null })).toThrow("The title came back empty.");
  });
});

// 16 Dec 2026: Moburst's 29 Nov LinkedIn titles came out about 2.6% of the frame's height, too small to read on a phone.
import { hookPrompt } from "../../../functions/video-worker/video/hook";
describe("hookPrompt", () => {
  it("asks for letters large enough to read on a phone, wrapping a long line rather than shrinking it", () => {
    const p = hookPrompt("Moburst", ["Every AI budget line needs one metric.", "No metric, no scale."], "Bold white sans");
    expect(p).toContain("capital letters at least a twentieth of the frame's height");
    expect(p).toContain("wraps onto another row");
  });
});
