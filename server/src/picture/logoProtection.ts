// Slot selection and finish receive the same base picture and original logo.
// Use identical geometry and contrast rules without altering the picture
// examined by the worker's drawing, marks and text checks.
import { bestNeutral } from "../../../supabase/functions/_shared/lifecycle/designSettings.ts";
import { hidesPart, INK_ALPHA, sideOf, wholeInksOf } from "../../../supabase/functions/_shared/design/logoTone.ts";
import type { Rect, Rgb } from "../../../supabase/functions/_shared/picture/contract.ts";
import type { Raster } from "./raster.ts";

export function pictureRect(rect: Rect, scale: number): Rect {
  return { x: Math.round(rect.x * scale), y: Math.round(rect.y * scale), width: Math.round(rect.width * scale), height: Math.round(rect.height * scale) };
}

/** A mark with an opaque backdrop can have no exposed inks. A clear file cannot be stamped. */
export function stampInks(logo: Raster): Rgb[] | null {
  const inks = wholeInksOf(logo);
  if (inks.length) return inks;
  for (let i = 3; i < logo.data.length; i += 4) if (logo.data[i] >= INK_ALPHA) return inks;
  return null;
}

/** Keep the actual color whenever possible. On ties prefer a neutral on the same side as the picture. */
export function readableGround(inks: Rgb[], actual: Rgb): { ground: Rgb; adjusted: boolean } | null {
  if (!hidesPart(inks, actual)) return { ground: actual, adjusted: false };
  const hex = parseInt(bestNeutral(inks, sideOf(actual)).slice(1), 16);
  const neutral: Rgb = [hex >> 16, (hex >> 8) & 255, hex & 255];
  return hidesPart(inks, neutral) ? null : { ground: neutral, adjusted: true };
}

/** Full contrast under every stroke, with a rounded, smooth fade to the artwork on all sides. */
export function featherGround(picture: Raster, rect: Rect, ground: Rgb): void {
  const cx = rect.x + rect.width / 2, cy = rect.y + rect.height / 2;
  const rx = rect.width * 1.25, ry = Math.max(rect.height * 1.25, rect.width * 0.6);
  // The inner ellipse passes through all four corners so even edge strokes
  // see the measured color. Smoothstep has zero slope at both boundaries.
  const inner = Math.hypot(rect.width / (2 * rx), rect.height / (2 * ry));
  const { width, height, data } = picture;
  for (let y = Math.max(0, Math.floor(cy - ry)); y < Math.min(height, cy + ry); y++) {
    const dy = (y + 0.5 - cy) / ry;
    for (let x = Math.max(0, Math.floor(cx - rx)); x < Math.min(width, cx + rx); x++) {
      const dx = (x + 0.5 - cx) / rx;
      const t = Math.max(0, (Math.sqrt(dx * dx + dy * dy) - inner) / (1 - inner));
      if (t >= 1) continue;
      const keep = t * t * (3 - 2 * t);
      const i = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) data[i + c] = Math.round(ground[c] + (data[i + c] - ground[c]) * keep);
    }
  }
}
