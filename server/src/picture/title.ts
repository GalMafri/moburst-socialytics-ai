// server/src/picture/title.ts
//
// The title read-back (12 Nov 2026): the video worker's title_check
// (video-worker/video/titleStep.ts). The box of the lettering's visible
// pixels places the title exactly; the read-back lays the layer over a
// mid-grey ground, so light and dark lettering both show, at half size.
// An empty layer gives neither; the worker decides what that means.
//
// 2 Dec 2026: only the lettering counts. The image model is asked for the
// words alone on a clear layer, and does not always leave it clear: Bader
// Law's TikTok title came back with a near-white wash of alpha 67 to 100
// over the whole 1088x1936 layer and a brand initial at its top left. Every
// washed pixel was "visible", so the box was the whole layer, and the video
// laid a white, see-through rectangle over most of its footage. Now a wash
// (one translucent colour over much of the box) is taken out of every pixel,
// marks far from the lettering are left out, and the box and the read-back
// are those of the cleaned layer, which is handed back for the video to use.

import { TITLE_ALPHA_MIN, TITLE_GROUND, type Rect } from "../../../supabase/functions/_shared/picture/contract.ts";
import { alphaBox, fill, overlay, raster, resizeNearest, type Raster } from "./raster.ts";

/**
 * What makes a wash: a translucent colour (alpha up to `alphaMax`) that, with
 * pixels within `alpha` and `rgb` of it, covers at least `share` of the box of
 * visible pixels. Lettering never does: its letters are opaque and its glow
 * and edges spread over every alpha.
 */
export const WASH = { share: 0.4, alphaMax: 200, alpha: 16, rgb: 32 } as const;

/** Rows or columns of lettering this far apart (a share of the layer's height or width) belong to different things. */
export const MARK_GAP = 0.08;

/** The wash over a layer's box of visible pixels, or null when there is none: its colour, and the alpha nearly all of it stays under. */
export function layerWash(layer: Raster, box: Rect): [number, number, number, number] | null {
  const d = layer.data, W = layer.width;
  // The most common translucent colour, in coarse bins (8 levels per colour, 16 of alpha).
  const bins = new Uint32Array(8 * 8 * 8 * 16);
  const binOf = (i: number) => ((((d[i] >> 5) * 8 + (d[i + 1] >> 5)) * 8 + (d[i + 2] >> 5)) * 16) + (d[i + 3] >> 4);
  for (let y = box.y; y < box.y + box.height; y++) {
    for (let i = (y * W + box.x) * 4, end = i + box.width * 4; i < end; i += 4) {
      if (d[i + 3] > TITLE_ALPHA_MIN && d[i + 3] <= WASH.alphaMax) bins[binOf(i)]++;
    }
  }
  let top = 0;
  for (let b = 1; b < bins.length; b++) if (bins[b] > bins[top]) top = b;
  if (!bins[top]) return null;
  // That bin's mean colour, then every pixel near it.
  const sum = [0, 0, 0, 0];
  for (let y = box.y; y < box.y + box.height; y++) {
    for (let i = (y * W + box.x) * 4, end = i + box.width * 4; i < end; i += 4) {
      if (d[i + 3] > TITLE_ALPHA_MIN && d[i + 3] <= WASH.alphaMax && binOf(i) === top) for (let c = 0; c < 4; c++) sum[c] += d[i + c];
    }
  }
  const mean = sum.map((v) => v / bins[top]);
  const alphas = new Uint32Array(256);
  const rgb = [0, 0, 0];
  let count = 0;
  for (let y = box.y; y < box.y + box.height; y++) {
    for (let i = (y * W + box.x) * 4, end = i + box.width * 4; i < end; i += 4) {
      if (Math.abs(d[i + 3] - mean[3]) > WASH.alpha) continue;
      if (Math.abs(d[i] - mean[0]) > WASH.rgb || Math.abs(d[i + 1] - mean[1]) > WASH.rgb || Math.abs(d[i + 2] - mean[2]) > WASH.rgb) continue;
      alphas[d[i + 3]]++;
      for (let c = 0; c < 3; c++) rgb[c] += d[i + c];
      count++;
    }
  }
  if (count < WASH.share * box.width * box.height) return null;
  // The alpha 98% of the wash stays under: taken out of every pixel, it leaves the wash's grain clear too.
  let seen = 0, alpha = 0;
  while (alpha < 255 && (seen += alphas[alpha]) < count * 0.98) alpha++;
  return [Math.round(rgb[0] / count), Math.round(rgb[1] / count), Math.round(rgb[2] / count), alpha];
}

/**
 * The layer with the wash taken out of every pixel: each pixel was the
 * lettering laid over the wash, so the lettering's own alpha and colour are
 * found again from it (straight alpha, as the layer is stored). What is left
 * at or under TITLE_ALPHA_MIN is clear.
 */
export function withoutWash(layer: Raster, wash: [number, number, number, number]): Raster {
  const out = raster(layer.width, layer.height);
  const d = layer.data, o = out.data;
  const wa = wash[3] / 255;
  for (let i = 0; i < d.length; i += 4) {
    const pa = d[i + 3] / 255;
    if (pa <= wa) continue;
    const la = (pa - wa) / (1 - wa);
    const a = Math.round(la * 255);
    if (a <= TITLE_ALPHA_MIN) continue;
    for (let c = 0; c < 3; c++) o[i + c] = Math.round((d[i + c] * pa - wash[c] * wa * (1 - la)) / la);
    o[i + 3] = a;
  }
  return out;
}

/** The runs of a profile's non-zero entries, joined across gaps of at most `gap`, as [first, last] pairs with their weight. */
function runs(profile: Float64Array, gap: number): Array<{ from: number; to: number; weight: number }> {
  const out: Array<{ from: number; to: number; weight: number }> = [];
  for (let i = 0; i < profile.length; i++) {
    if (!profile[i]) continue;
    const last = out[out.length - 1];
    if (last && i - last.to - 1 <= gap) { last.to = i; last.weight += profile[i]; } else out.push({ from: i, to: i, weight: profile[i] });
  }
  return out;
}

/** The rectangle of the lettering: the heaviest band of rows with visible pixels, and in it the heaviest band of columns; null for an empty layer. */
export function letteringRect(layer: Raster): Rect | null {
  const { width: W, height: H, data: d } = layer;
  const rows = new Float64Array(H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const a = d[(y * W + x) * 4 + 3]; if (a > TITLE_ALPHA_MIN) rows[y] += a; }
  const heaviest = (list: ReturnType<typeof runs>) => list.reduce((best, r) => (r.weight > best.weight ? r : best), list[0]);
  const rowRuns = runs(rows, Math.round(H * MARK_GAP));
  if (!rowRuns.length) return null;
  const band = heaviest(rowRuns);
  const cols = new Float64Array(W);
  for (let y = band.from; y <= band.to; y++) for (let x = 0; x < W; x++) { const a = d[(y * W + x) * 4 + 3]; if (a > TITLE_ALPHA_MIN) cols[x] += a; }
  const col = heaviest(runs(cols, Math.round(W * MARK_GAP)));
  return { x: col.from, y: band.from, width: col.to - col.from + 1, height: band.to - band.from + 1 };
}

/** Everything outside the rectangle made clear. */
function only(layer: Raster, keep: Rect): Raster {
  const out = raster(layer.width, layer.height);
  for (let y = keep.y; y < keep.y + keep.height; y++) {
    const at = (y * layer.width + keep.x) * 4;
    out.data.set(layer.data.subarray(at, at + keep.width * 4), at);
  }
  return out;
}

/**
 * The layer with its lettering alone: a wash taken out, then anything outside
 * the lettering's rectangle (a mark far from the words) left out. Null when
 * the layer was clear around its lettering already, so nothing changed.
 */
export function cleanTitle(layer: Raster): Raster | null {
  const visible = alphaBox(layer, TITLE_ALPHA_MIN);
  if (!visible) return null;
  const wash = layerWash(layer, visible);
  const unwashed = wash ? withoutWash(layer, wash) : layer;
  const rect = letteringRect(unwashed);
  if (!rect) return wash ? unwashed : null;
  const box = alphaBox(unwashed, TITLE_ALPHA_MIN)!;
  const marks = rect.x > box.x || rect.y > box.y || rect.x + rect.width < box.x + box.width || rect.y + rect.height < box.y + box.height;
  if (!wash && !marks) return null;
  return marks ? only(unwashed, rect) : unwashed;
}

/**
 * The lettering's box and the read-back. With `clean` (the default) they are
 * the cleaned layer's (cleanTitle), handed back as `clean` when cleaning
 * changed the layer; without it the layer is read as it is, as before 2 Dec 2026.
 */
export function titleRead(layer: Raster, clean = true): { box: Rect | null; read: Raster | null; clean: Raster | null } {
  const cleaned = clean ? cleanTitle(layer) : null;
  const used = cleaned ?? layer;
  const box = alphaBox(used, TITLE_ALPHA_MIN);
  if (!box) return { box: null, read: null, clean: cleaned };
  const ground = overlay(fill(raster(used.width, used.height), [...TITLE_GROUND, 255]), used, 0, 0);
  return { box, read: resizeNearest(ground, Math.round(used.width / 2), Math.round(used.height / 2)), clean: cleaned };
}
