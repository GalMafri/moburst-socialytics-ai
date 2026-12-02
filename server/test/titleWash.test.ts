// The title layer the image model sends back is not always clear around the
// lettering (2 Dec 2026, Bader Law's TikTok video, post_iterations
// 2a1bce89): the whole 1088x1936 layer came back with a near-white wash of
// alpha 67 to 100 (82 on most of it) and a stray "B" mark at its top left.
// Every washed pixel counted as lettering, so the title's box was the whole
// layer, and the video laid a white, see-through rectangle over most of the
// footage. The read-back keeps only the lettering: the wash is taken out of
// every pixel and marks far from the lettering are left out, so the box and
// the layer the video uses are the lettering's alone.
import { describe, expect, it } from "vitest";
import { TITLE_ALPHA_MIN, type Rect } from "../../supabase/functions/_shared/picture/contract.ts";
import { alphaBox, raster, type Raster } from "../src/picture/raster.ts";
import { titleRead } from "../src/picture/title.ts";
import { titleLayer } from "./fixtures.ts";

/** A seeded wash like the image model's: near white, alpha around 82 with grain of +-12, as on Bader Law's layer. */
function washed(layer: Raster, wash: [number, number, number, number] = [254, 254, 254, 82], grain = 12): Raster {
  const out = raster(layer.width, layer.height);
  let seed = 7;
  const next = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < layer.data.length; i += 4) {
    const wa = Math.max(0, Math.min(255, wash[3] + Math.round((next() * 2 - 1) * grain))) / 255;
    const la = layer.data[i + 3] / 255;
    const a = la + wa * (1 - la);
    for (let c = 0; c < 3; c++) out.data[i + c] = Math.round((layer.data[i + c] * la + wash[c] * wa * (1 - la)) / a);
    out.data[i + 3] = Math.round(a * 255);
  }
  return out;
}

/** An opaque mark drawn on the layer, like the brand initial the model added far above the words. */
function withMark(layer: Raster, at: Rect): Raster {
  const out = { ...layer, data: new Uint8ClampedArray(layer.data) };
  for (let y = at.y; y < at.y + at.height; y++) for (let x = at.x; x < at.x + at.width; x++) out.data.set([255, 255, 255, 255], (y * layer.width + x) * 4);
  return out;
}

const near = (got: Rect | null, want: Rect, by = 3) => {
  expect(got).not.toBeNull();
  for (const k of ["x", "y", "width", "height"] as const) expect(Math.abs(got![k] - want[k])).toBeLessThanOrEqual(by);
};
const alphaAt = (r: Raster, x: number, y: number) => r.data[(y * r.width + x) * 4 + 3];

describe("titleRead on a layer that is not clear around its lettering", () => {
  const lettering = titleLayer();
  const box = alphaBox(lettering, TITLE_ALPHA_MIN)!;

  it("takes a translucent wash over the whole layer out: the box is the lettering's, not the layer's", () => {
    const got = titleRead(washed(lettering));
    near(got.box, box);
    expect(got.clean).not.toBeNull();
    // The wash is gone from the layer the video uses, and the letters are kept.
    expect(alphaAt(got.clean!, 20, 20)).toBe(0);
    expect(alphaAt(got.clean!, 1000, 1800)).toBe(0);
    expect(alphaBox(got.clean!, 0)).not.toBeNull();
    near(alphaBox(got.clean!, TITLE_ALPHA_MIN), box);
  });

  it("takes out a translucent panel drawn behind the words only", () => {
    // A panel 40 px around the words, the rest of the layer clear.
    const panel = raster(lettering.width, lettering.height);
    const p = { x: box.x - 40, y: box.y - 40, width: box.width + 80, height: box.height + 80 };
    for (let y = p.y; y < p.y + p.height; y++) for (let x = p.x; x < p.x + p.width; x++) panel.data.set([240, 240, 245, 110], (y * panel.width + x) * 4);
    const layer = raster(lettering.width, lettering.height);
    for (let i = 0; i < layer.data.length; i += 4) {
      const la = lettering.data[i + 3] / 255, pa = panel.data[i + 3] / 255, a = la + pa * (1 - la);
      if (a === 0) continue;
      for (let c = 0; c < 3; c++) layer.data[i + c] = Math.round((lettering.data[i + c] * la + panel.data[i + c] * pa * (1 - la)) / a);
      layer.data[i + 3] = Math.round(a * 255);
    }
    expect(alphaBox(layer, TITLE_ALPHA_MIN)).toEqual(p);
    const got = titleRead(layer);
    near(got.box, box);
    expect(alphaAt(got.clean!, p.x + 5, p.y + 5)).toBe(0);
  });

  it("leaves out a mark far from the lettering, as the brand initial Bader Law's layer had at its top left", () => {
    const got = titleRead(withMark(lettering, { x: 84, y: 72, width: 90, height: 95 }));
    near(got.box, box, 0);
    expect(alphaAt(got.clean!, 120, 110)).toBe(0);
  });

  it("does both on the layer as it came back for Bader Law: a wash and a mark", () => {
    const got = titleRead(washed(withMark(lettering, { x: 84, y: 72, width: 90, height: 95 })));
    near(got.box, box);
    expect(alphaAt(got.clean!, 120, 110)).toBe(0);
    expect(alphaAt(got.clean!, 20, 20)).toBe(0);
    // The read-back is made from the cleaned layer: its corner shows the grey ground alone.
    expect(Array.from(got.read!.data.slice(0, 4))).toEqual([70, 70, 76, 255]);
  });

  it("leaves a clear layer as it is: nothing to clean", () => {
    expect(titleRead(lettering).clean).toBeNull();
  });

  it("answers as it always did when asked not to clean", () => {
    const layer = washed(lettering);
    const got = titleRead(layer, false);
    expect(got.box).toEqual({ x: 0, y: 0, width: layer.width, height: layer.height });
    expect(got.clean).toBeNull();
  });
});
