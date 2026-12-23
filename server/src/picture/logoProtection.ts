// Slot selection and finish receive the same base picture and original logo.
// Use identical geometry and contrast rules without altering the picture
// examined by the worker's drawing, marks and text checks.
import { resampleRGBA } from "../../../supabase/functions/_shared/canva/brief.ts";
import { INK_ALPHA, wholeInksOf } from "../../../supabase/functions/_shared/design/logoTone.ts";
import type { Rect, Rgb } from "../../../supabase/functions/_shared/picture/contract.ts";
import type { Raster } from "./raster.ts";

export function pictureRect(rect: Rect, scale: number): Rect {
  return { x: Math.round(rect.x * scale), y: Math.round(rect.y * scale), width: Math.round(rect.width * scale), height: Math.round(rect.height * scale) };
}

/** Check the pixels finish will actually blend. A clipped rectangle may contain only clear padding. */
export function visibleStamp(logo: Raster, picture: Raster, rect: Rect): Uint8ClampedArray | null {
  const x0 = Math.max(0, -rect.x), x1 = Math.min(rect.width, picture.width - rect.x);
  const y0 = Math.max(0, -rect.y), y1 = Math.min(rect.height, picture.height - rect.y);
  if (x0 >= x1 || y0 >= y1) return null;
  const pixels = resampleRGBA(logo.data, logo.width, logo.height, rect.width, rect.height);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) if (pixels[(y * rect.width + x) * 4 + 3] >= INK_ALPHA) return pixels;
  }
  return null;
}

/** A mark with an opaque backdrop can have no exposed inks. A clear file cannot be stamped. */
export function stampInks(logo: Raster): Rgb[] | null {
  const inks = wholeInksOf(logo);
  if (inks.length) return inks;
  for (let i = 3; i < logo.data.length; i += 4) if (logo.data[i] >= INK_ALPHA) return inks;
  return null;
}
