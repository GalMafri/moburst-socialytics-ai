// @vitest-environment node
// Whether the headline and the logo can be read on the footage behind them (16 Dec 2026).
import { describe, expect, it } from "vitest";
import { BRIGHT_LIMIT, brightShare, headlineNeedsBacking, logoNeedsPlate, plateColor, plateSpec } from "../../../functions/video-worker/video/readable";

/** A frame cut whose first `share` of pixels are `a` and the rest `b`. */
function cut(a: [number, number, number], b: [number, number, number], share: number) {
  const n = 100, data = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) data.set([...(i < share * n ? a : b), 255], i * 4);
  return { width: 10, height: 10, data };
}
const SKY: [number, number, number] = [230, 236, 242];
const NIGHT: [number, number, number] = [20, 22, 30];
const GREY: [number, number, number] = [150, 150, 150]; // about 2.96:1 with white

describe("the headline's backing", () => {
  it("measures the share of the footage white type would not read on", () => {
    expect(brightShare(cut(SKY, NIGHT, 0.3))).toBeCloseTo(0.3);
    expect(brightShare(cut(NIGHT, NIGHT, 1))).toBe(0);
    expect(brightShare(cut(GREY, GREY, 1))).toBe(1);
  });
  it("dark footage behind the headline needs no backing", () => {
    expect(headlineNeedsBacking({ rasters: [cut(NIGHT, NIGHT, 1), cut(SKY, NIGHT, 0.1)] })).toBe(false);
  });
  it("bright footage on any one frame gives it a backing", () => {
    expect(headlineNeedsBacking({ rasters: [cut(NIGHT, NIGHT, 1), cut(SKY, NIGHT, BRIGHT_LIMIT + 0.05)] })).toBe(true);
  });
  it("footage that could not be read gives it a backing", () => {
    expect(headlineNeedsBacking({ unread: "unread", why: "the sandbox was down" })).toBe(true);
    expect(headlineNeedsBacking({ unread: "timeout" })).toBe(true);
  });
});

describe("the logo's plate", () => {
  const base = { path: "c/logo.png", size: [600, 200] as [number, number] };
  it("a file that shows at 3:1 or more needs none", () => {
    expect(logoNeedsPlate({ ...base, file: "other", by: "grounds", shows: { other: 4.2 } })).toBe(false);
    expect(logoNeedsPlate({ ...base, file: null, by: "one", shows: { stored: 3 } })).toBe(false);
  });
  it("a one-file logo that shows weaker than 3:1 gets one", () => {
    expect(logoNeedsPlate({ ...base, file: null, by: "one", shows: { stored: 1.96 } })).toBe(true);
  });
  it("a picked file that shows only weakly gets one", () => {
    expect(logoNeedsPlate({ ...base, file: "other", by: "grounds", shows: { other: 2.1 } })).toBe(true);
  });
  it("no file that shows, or footage not read, gets one", () => {
    for (const by of ["none", "unread", "timeout"] as const) expect(logoNeedsPlate({ ...base, file: null, by })).toBe(true);
  });
  it("a one-file logo whose pixels could not be read is left as it is", () => {
    expect(logoNeedsPlate({ ...base, file: null, by: "one" })).toBe(false);
  });
  it("a dark logo goes on white, a white logo on the dark neutral", () => {
    expect(plateColor([[22, 22, 26], [200, 30, 40]])).toBe("#ffffff");
    expect(plateColor([[255, 255, 255]])).toBe("#0b0e1a");
    // White and pale-yellow parts with a mid-grey mark: the dark plate shows its weakest part better.
    expect(plateColor([[255, 255, 255], [250, 230, 120], [128, 128, 128]])).toBe("#0b0e1a");
  });
  it("the plate holds the logo at its size, padded on every side", () => {
    const { spec, pad } = plateSpec({ href: "data:image/png;base64,AA", width: 300, height: 100 }, "#ffffff");
    expect(pad).toBe(36);
    expect(spec).toMatchObject({ width: 372, height: 172 });
    expect(spec.layers[1]).toMatchObject({ type: "image", x: 36, y: 36, w: 300, h: 100 });
  });
});
