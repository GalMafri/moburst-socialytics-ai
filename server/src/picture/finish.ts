// server/src/picture/finish.ts
//
// The finished picture (12 Nov 2026): the design worker's finish step
// (design-worker/index.ts:348-375). The logo file is blended in exactly
// where and at the size the model drew it, inside its own rectangle only
// (a full-size layer per design ran the worker out of memory on 13 Oct),
// and the picture is then resampled to the delivered size with a Lanczos filter
// (17 Dec 2026: the box average it used before smeared every edge).

import { resampleRGBA } from "../../../supabase/functions/_shared/canva/brief.ts";
import type { Rect, Size } from "../../../supabase/functions/_shared/picture/contract.ts";
import { groundUnder } from "../../../supabase/functions/_shared/design/logoSlot.ts";
import { featherGround, pictureRect, readableGround, stampInks } from "./logoProtection.ts";
import { UnusableLogo } from "./tone.ts";
import type { Raster } from "./raster.ts";

/**
 * Blends the logo into picture.data in place, as the worker did, and returns
 * a new raster at the output size. rect is in frame pixels and is scaled by
 * the picture's width over the frame's; logo pixels off the picture are skipped.
 */
export function finishPicture(picture: Raster, logo: Raster, rect: Rect, frame: [number, number], output: Size): Raster {
  const W = picture.width, H = picture.height;
  const r = pictureRect(rect, W / frame[0]);
  const under = groundUnder(picture, r);
  const inks = stampInks(logo);
  const choice = under && inks && readableGround(inks, under.ground);
  if (!choice) throw new UnusableLogo("The logo cannot be shown at this position.");
  if (choice.adjusted) featherGround(picture, r, choice.ground);
  const lp = resampleRGBA(logo.data, logo.width, logo.height, r.width, r.height);
  const px = picture.data;
  for (let y = 0; y < r.height; y++) {
    const ty = r.y + y;
    if (ty < 0 || ty >= H) continue;
    for (let x = 0; x < r.width; x++) {
      const tx = r.x + x;
      if (tx < 0 || tx >= W) continue;
      const j = (y * r.width + x) * 4, a = lp[j + 3];
      if (a === 0) continue;
      const i = (ty * W + tx) * 4, f = a / 255;
      px[i] = Math.round(lp[j] * f + px[i] * (1 - f));
      px[i + 1] = Math.round(lp[j + 1] * f + px[i + 1] * (1 - f));
      px[i + 2] = Math.round(lp[j + 2] * f + px[i + 2] * (1 - f));
      px[i + 3] = 255;
    }
  }
  const out = resizeLanczos(px, W, H, output.width, output.height);
  // A finished design is never see-through: the image model can answer with a picture that is partly transparent
  // (30 Nov 2026: Moburst slides at 94 to 99% opacity, a Bader Law design with holes), which a feed shows washed out
  // or with gaps. Every pixel keeps the colour it was drawn in, at full opacity.
  for (let i = 3; i < out.length; i += 4) out[i] = 255;
  return { width: output.width, height: output.height, data: out };
}

const LOBES = 3;
const sinc = (x: number) => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));
const lanczos = (x: number) => (Math.abs(x) < LOBES ? sinc(x) * sinc(x / LOBES) : 0);

/** For each output index, the first source index and the normalised weights of the source pixels it takes. */
function taps(from: number, to: number): { start: number; weights: Float32Array }[] {
  const scale = from / to, support = Math.max(1, scale) * LOBES, stretch = Math.max(1, scale);
  const out: { start: number; weights: Float32Array }[] = [];
  for (let o = 0; o < to; o++) {
    const centre = (o + 0.5) * scale;
    const start = Math.max(0, Math.floor(centre - support)), end = Math.min(from - 1, Math.ceil(centre + support));
    const w = new Float32Array(end - start + 1);
    let sum = 0;
    for (let i = start; i <= end; i++) { const v = lanczos((i + 0.5 - centre) / stretch); w[i - start] = v; sum += v; }
    for (let i = 0; i < w.length; i++) w[i] /= sum;
    out.push({ start, weights: w });
  }
  return out;
}

/**
 * RGBA resized with a separable Lanczos filter (three lobes, widened when the picture is brought down so every source pixel counts).
 * A box average over 1.5 source pixels, which brought the model's 2176x2720 picture to its 1440x1800 delivery, smeared the edges of
 * glass and small lettering; this keeps them. Channels are filtered alone and clamped to 0..255; the same size gives the same pixels.
 */
export function resizeLanczos(src: ArrayLike<number>, sw: number, sh: number, dw: number, dh: number): Uint8ClampedArray {
  if (sw === dw && sh === dh) return Uint8ClampedArray.from(src as ArrayLike<number>);
  const tx = taps(sw, dw), ty = taps(sh, dh);
  const mid = new Float32Array(dw * sh * 4);
  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < dw; x++) {
      const { start, weights } = tx[x];
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = 0; k < weights.length; k++) {
        const i = (y * sw + start + k) * 4, w = weights[k];
        r += src[i] * w; g += src[i + 1] * w; b += src[i + 2] * w; a += src[i + 3] * w;
      }
      const o = (y * dw + x) * 4;
      mid[o] = r; mid[o + 1] = g; mid[o + 2] = b; mid[o + 3] = a;
    }
  }
  const out = new Uint8ClampedArray(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const { start, weights } = ty[y];
    for (let x = 0; x < dw; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = 0; k < weights.length; k++) {
        const i = ((start + k) * dw + x) * 4, w = weights[k];
        r += mid[i] * w; g += mid[i + 1] * w; b += mid[i + 2] * w; a += mid[i + 3] * w;
      }
      const o = (y * dw + x) * 4;
      out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a;
    }
  }
  return out;
}
