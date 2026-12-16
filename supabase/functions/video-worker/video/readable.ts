// Whether the headline and the logo can be read on the footage behind them
// (16 Dec 2026), measured on frames cut out of the footage at their places
// (logoGround.ts readGrounds), and what is added when they cannot: a backing
// panel behind the headline, a plate behind the logo. Decided before the
// video is put together, so a video is never made again for this.
//
// Free of Deno and network imports.
import type { Rgb } from "../../_shared/picture/contract.ts";
import type { Raster } from "../../_shared/design/logoTone.ts";
import { SHOWS } from "../../_shared/design/logoTone.ts";
import { NEUTRAL_DARK, weakestContrast } from "../../_shared/lifecycle/designSettings.ts";
import type { Spec } from "../../_shared/render/layers.ts";
import type { GroundRead, VideoLogoPick } from "../../_shared/video/logoGround.ts";

/** White type reads on a pixel whose contrast with white is at least this (WCAG large text). */
export const READ_CONTRAST = 3;
/** A headline is backed when more than this share of the footage behind it, on any frame read, is too bright for white type. */
export const BRIGHT_LIMIT = 0.15;
/** A plate's padding around the logo, as a share of the logo's width, and its corner radius as a share of its height. */
export const PLATE = { pad: 0.12, radius: 0.2 };

const WHITE: Rgb = [255, 255, 255];
const LINEAR = Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
/** A pixel's contrast with white is under READ_CONTRAST when its luminance is over this. */
const BRIGHT_LUMINANCE = 1.05 / READ_CONTRAST - 0.05;

/** The share of a frame's opaque pixels white type would not read on (contrast with white under 3:1). */
export function brightShare(r: Raster): number {
  let bright = 0, seen = 0;
  for (let i = 0; i + 3 < r.data.length; i += 4) {
    if (r.data[i + 3] < 128) continue;
    seen++;
    const l = 0.2126 * LINEAR[r.data[i]] + 0.7152 * LINEAR[r.data[i + 1]] + 0.0722 * LINEAR[r.data[i + 2]];
    if (l > BRIGHT_LUMINANCE) bright++;
  }
  return seen ? bright / seen : 0;
}

/** Whether the headline needs its backing: footage too bright behind it on any frame, or footage not read. */
export function headlineNeedsBacking(read: GroundRead): boolean {
  if ("unread" in read || !read.rasters.length) return true;
  return read.rasters.some((r) => brightShare(r) > BRIGHT_LIMIT);
}

/**
 * Whether the logo needs a plate: no file showed on the footage, the footage
 * was not read, or the file carried shows weaker than 3:1 on its weakest
 * frame. A one-file client whose file could not be read is left as it is.
 */
export function logoNeedsPlate(pick: VideoLogoPick): boolean {
  if (pick.by === "none" || pick.by === "unread" || pick.by === "timeout") return true;
  const shows = pick.shows?.[pick.file ?? "stored"];
  return typeof shows === "number" && shows < SHOWS;
}

const DARK_PLATE: Rgb = [0x0b, 0x0e, 0x1a];

/** The plate's color: white or the dark neutral, whichever the logo's weakest part shows on more strongly (white when equal). */
export function plateColor(inks: Rgb[]): string {
  return weakestContrast(inks, WHITE) >= weakestContrast(inks, DARK_PLATE) ? "#ffffff" : NEUTRAL_DARK.toLowerCase();
}

/**
 * The logo on its plate, as a layered spec at the size it is shown, and how
 * far the plate reaches past the logo on each side (its place moves out by
 * that much). `href` is the logo file as a data URL.
 */
export function plateSpec(logo: { href: string; width: number; height: number }, color: string): { spec: Spec; pad: number } {
  const pad = Math.max(4, Math.round(logo.width * PLATE.pad));
  const w = logo.width + 2 * pad, h = logo.height + 2 * pad;
  return {
    pad,
    spec: {
      width: w,
      height: h,
      layers: [
        { type: "panel", x: 0, y: 0, w, h, radius: Math.round(h * PLATE.radius), fill: color, fillOpacity: 1 },
        { type: "image", href: logo.href, x: pad, y: pad, w: logo.width, h: logo.height, fit: "contain" },
      ],
    },
  };
}
