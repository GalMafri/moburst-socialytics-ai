// supabase/functions/_shared/design/logoTone.ts
//
// The logo in the tone its picture needs (16 Nov 2026). A client's logo is a
// set of up to three files: the stored file, a second file for the ground the
// stored file was not made for, and the logo in white. This file holds
// everything that decides about that set: how a logo file is read (its parts,
// the figure it has on a light and on a dark ground), whether two files are
// the same logo, how far a picture's pixels are from a file's, the ground
// around a found logo, the search over one or two templates, which files a
// client's set holds from what its own posts show, which file the canvas
// carries and on what color, and what a design job reads from the set.
//
// Nothing here passes or fails a design: the one test stays logoFound
// (logoMatch.ts). The numbers below make and compare files. The making rule
// itself (the recolored copies) is in logoCopies.ts.
//
// Since 17 Nov 2026 (rule 2, spec section 11) a file is always laid on a
// ground it was made for. A ground is held to the file's weakest whole part
// and never to the average of its ink: the settings background, the canvas
// ground and so the first template. A found post counts for a file's ground
// when that file's own search found the logo there, whatever a contrast bar
// says. Every ground a file of the set serves has a template, and a file is
// stamped only on a ground it serves. One line holds everywhere a file
// meets a ground (hidesPart): a whole part under 1.5:1 there does not show
// (designSettings.ts, UNSEEN), so no canvas, template or rest ground is such
// a ground while another exists, and locate names no file for a picture
// whose ground around the found logo is such a ground for it.
//
// Free of Deno and network imports: the picture service, the lifecycle step,
// the design worker and the tests all import it.

import { canvasLogoRect, resampleRGBA } from "../canva/brief.ts";
import { personOther, bestNeutral, contrast, groundRank, hidesInk, LOGO_TONE_READ_RULES, LOGO_TONE_RULE, NEUTRAL_DARK, NEUTRAL_LIGHT, weakestContrast } from "../lifecycle/designSettings.ts";
import type { Ground, Ink, LogoFileName, LogoSetResult, Placement, PostLogo, Rect, Rgb } from "../picture/contract.ts";
import { findLogoSteps, logoFound, shrunkOf, toEnd, type Candidate, type SearchAt } from "./logoMatch.ts";

/** RGBA, straight alpha, row by row, 4 bytes a pixel. */
export type Raster = { width: number; height: number; data: Uint8ClampedArray };

/** The version of the rule a set is made with. */
export const TONE_RULE = LOGO_TONE_RULE;
/** The versions of the rule whose stored sets are read (designSettings.ts, LOGO_TONE_READ_RULES). */
export const READ_RULES = LOGO_TONE_READ_RULES;

function hexRgb(hex: string): Rgb {
  const n = parseInt(hex.replace("#", "").slice(0, 6), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const HEX = /^#[0-9a-f]{6}$/i;

/** The light and the dark ground, and the two flat inks a made copy may take: the product's own neutrals. */
export const LIGHT: Rgb = hexRgb(NEUTRAL_LIGHT);
export const DARK: Rgb = hexRgb(NEUTRAL_DARK);

/** A pixel with this alpha or more is ink. */
export const INK_ALPHA = 16;
/** A pixel with this alpha or more is solid ink: the pixels two files, or a file and a picture, are compared over. */
export const SOLID_ALPHA = 128;
/** Two pixels that share an edge are one part when no channel differs by more than this. */
export const PART_STEP = 16;
/** A part with less than this share of the file's ink is a small part. */
export const SMALL_PART = 0.01;
/** The share of a file's exposed ink that reaches its figure on a ground. */
export const FIGURE_SHARE = 0.9;
/** A color shows on another at this contrast or more. */
export const SHOWS = 3;

export const groundRgb = (g: Ground): Rgb => (g === "light" ? LIGHT : DARK);
export const otherGround = (g: Ground): Ground => (g === "light" ? "dark" : "light");
/** The ground a color sits on: the neutral it has the lower contrast with, light when equal. */
export const sideOf = (color: Rgb): Ground => (contrast(color, LIGHT) <= contrast(color, DARK) ? "light" : "dark");

/**
 * One part of a logo file: ink pixels joined edge to edge, each within
 * PART_STEP per channel of the pixel it was reached from. `ink` is the sum of
 * its pixels' alpha over 255, `color` their average weighted by alpha,
 * `exposed` whether one of its pixels is beside a pixel without ink or on the
 * file's edge, and `touches` the pixel edges it shares with each other part.
 */
export interface Part { id: number; ink: number; color: Rgb; exposed: boolean; touches: Map<number, number>; edges?: number }
/** A file's parts, numbered in the order their first pixel is met row by row; `label` gives each pixel's part, or -1. */
export interface Parts { label: Int32Array; parts: Part[]; ink: number }

export function partsOf(file: Raster): Parts {
  const { width: w, height: h, data: d } = file;
  const n = w * h;
  const label = new Int32Array(n).fill(-1);
  const parts: Part[] = [];
  const stack = new Int32Array(n);
  for (let start = 0; start < n; start++) {
    if (label[start] !== -1 || d[start * 4 + 3] < INK_ALPHA) continue;
    const id = parts.length;
    let top = 0, r = 0, g = 0, b = 0, ink = 0;
    stack[top++] = start;
    label[start] = id;
    while (top) {
      const p = stack[--top], i = p * 4, a = d[i + 3] / 255;
      r += d[i] * a; g += d[i + 1] * a; b += d[i + 2] * a; ink += a;
      const x = p % w, y = (p - x) / w;
      for (let side = 0; side < 4; side++) {
        const q = side === 0 ? (x > 0 ? p - 1 : -1) : side === 1 ? (x < w - 1 ? p + 1 : -1) : side === 2 ? (y > 0 ? p - w : -1) : (y < h - 1 ? p + w : -1);
        if (q < 0 || label[q] !== -1) continue;
        const j = q * 4;
        if (d[j + 3] < INK_ALPHA) continue;
        if (Math.abs(d[j] - d[i]) > PART_STEP || Math.abs(d[j + 1] - d[i + 1]) > PART_STEP || Math.abs(d[j + 2] - d[i + 2]) > PART_STEP) continue;
        label[q] = id;
        stack[top++] = q;
      }
    }
    parts.push({ id, ink, color: [Math.round(r / ink), Math.round(g / ink), Math.round(b / ink)], exposed: false, touches: new Map() });
  }
  for (let p = 0; p < n; p++) {
    const id = label[p];
    if (id < 0) continue;
    const x = p % w, y = (p - x) / w;
    for (let side = 0; side < 4; side++) {
      const q = side === 0 ? (x > 0 ? p - 1 : -1) : side === 1 ? (x < w - 1 ? p + 1 : -1) : side === 2 ? (y > 0 ? p - w : -1) : (y < h - 1 ? p + w : -1);
      if (q < 0) parts[id].edges = (parts[id].edges ?? 0) | (1 << side);
      if (q < 0 || label[q] < 0) { parts[id].exposed = true; continue; }
      const other = label[q];
      if (other !== id) parts[id].touches.set(other, (parts[id].touches.get(other) ?? 0) + 1);
    }
  }
  let ink = 0;
  for (const p of parts) ink += p.ink;
  return { label, parts, ink };
}

/** A part with under 1% of the file's ink: the blended pixels where two colors meet, or a letter of a small tagline. */
export const isSmall = (parts: Parts, p: Part): boolean => p.ink < SMALL_PART * parts.ink;

/**
 * A file's figure on a ground: its exposed parts sorted by their contrast
 * with the ground, lowest first, and the contrast of the part at which more
 * than 10% of the exposed ink has been passed. So 90% of the exposed ink
 * reaches the figure. 0 for a file with no exposed part.
 */
export function figure(parts: Parts, ground: Rgb): number {
  const exposed = parts.parts.filter((p) => p.exposed).map((p) => ({ c: contrast(p.color, ground), ink: p.ink, id: p.id })).sort((a, b) => a.c - b.c || a.id - b.id);
  let total = 0;
  for (const p of exposed) total += p.ink;
  let passed = 0;
  for (const p of exposed) {
    passed += p.ink;
    if (passed > total * (1 - FIGURE_SHARE)) return p.c;
  }
  return exposed.length ? exposed[exposed.length - 1].c : 0;
}

/**
 * The ground a file was made for. When every whole exposed part of it has
 * 3:1 or more on one of the two neutrals and not on the other, that one:
 * the figure lets a tenth of the ink fall short, so by the figure alone a
 * mid-tone logo with a small near-black part would count as made for dark
 * pictures, where that part does not show (17 Nov 2026). When the file shows
 * whole on both or on neither, the one with the higher figure, light when
 * they are equal.
 */
export function ownGround(parts: Parts): Ground {
  const inks = wholeExposedInks(parts).map((ink) => ink.color);
  if (inks.length) {
    const light = showsWhole(inks, LIGHT), dark = showsWhole(inks, DARK);
    if (light !== dark) return light ? "light" : "dark";
  }
  return figure(parts, LIGHT) >= figure(parts, DARK) ? "light" : "dark";
}

/**
 * Whether a file shows on a ground: its figure there is 3 or more, and every
 * whole exposed part of it has 3:1 there. A file that shows on the ground it
 * was not made for serves both grounds, so a template lays it on that
 * neutral too; no whole part of it may fall short there.
 */
export function showsOn(parts: Parts, ground: Ground): boolean {
  const g = groundRgb(ground);
  return figure(parts, g) >= SHOWS && showsWhole(wholeExposedInks(parts).map((ink) => ink.color), g);
}

/**
 * The part of a file that is its own backdrop: an opaque box that reaches
 * all four edges of the frame with the logo's other parts inside it, never
 * beside a pixel without ink. QA 22 Nov 2026: a logo stored as its own white
 * square had only that box as its whole exposed part, so it was refused on
 * every light ground (its mark showing at 15:1 there) and taken for a logo
 * made for dark pictures. The box carries the mark on whatever ground it
 * sits on, so it is no part that must show on the picture. Null for any
 * other file.
 */
export function backdropOf(parts: Parts): Part | null {
  for (const p of parts.parts) {
    if (p.edges !== 15 || isSmall(parts, p)) continue;
    const inside = [...p.touches.keys()].some((id) => !parts.parts[id].exposed && !isSmall(parts, parts.parts[id]));
    if (inside) return p;
  }
  return null;
}

/** The whole exposed parts of a file, in part order, each with its color and its share of the file's ink; a box that is the file's own backdrop is none of them (backdropOf). `colors` stands in for the parts' own colors (a recolored copy of the file). */
export function wholeExposedInks(parts: Parts, colors?: Rgb[]): Ink[] {
  const inks: Ink[] = [];
  const box = backdropOf(parts);
  for (const p of parts.parts) {
    if (!p.exposed || isSmall(parts, p) || p === box) continue;
    const c = colors?.[p.id] ?? p.color;
    inks.push({ color: [c[0], c[1], c[2]], share: parts.ink ? p.ink / parts.ink : 0 });
  }
  return inks;
}

/**
 * Whether a file shows whole on a color: every one of its whole exposed
 * parts (`inks`, their colors) has 3:1 or more there. The figure above lets
 * a tenth of the ink fall short, so a letter of three with under a tenth of
 * the ink would be allowed to vanish: a ground a file is laid on is held to
 * every whole part instead. A file with no whole part has nothing to test.
 */
export function showsWhole(inks: Rgb[], ground: Rgb): boolean {
  return weakestContrast(inks, ground) >= SHOWS;
}

/**
 * Whether a whole part of a file does not show on a ground: its contrast
 * there is under 1.5:1 (designSettings.ts, UNSEEN, hidesInk), whatever its
 * hue and whatever the brand's posts show there. Weaker than 3:1 is not
 * this: a part at 2.4:1 shows, and the brand's own posts say so.
 */
export function hidesPart(inks: Rgb[], ground: Rgb): boolean {
  return hidesInk(inks, ground);
}

/**
 * What a ground is chosen against for a logo file: the colors of its whole
 * exposed parts, each once, in part order, and the ground it was made for.
 * The lifecycle reads this from the file it stores, to choose the settings
 * background (designSettings.ts, pickBackground).
 */
export function wholeInks(file: Raster): { inks: Rgb[]; own: Ground } {
  const parts = partsOf(file);
  const inks = distinctInks(wholeExposedInks(parts));
  // A small wordmark can consist entirely of disconnected letters below
  // the per-part threshold. Count repeated light/dark neutral strokes as
  // a group. A stray highlight or a single dust pixel cannot qualify.
  for (const light of [true, false]) {
    let total = 0, count = 0;
    for (const p of parts.parts) {
      if (!p.exposed || !isSmall(parts, p) || p.ink < 2) continue;
      if (light ? Math.min(...p.color) < 240 : Math.max(...p.color) > 24) continue;
      total += p.ink;
      count++;
    }
    if (count >= 3 && total >= SMALL_PART * parts.ink) {
      const ink: Rgb = light ? [255, 255, 255] : [0, 0, 0];
      if (!inks.some(c => c.every((v,i) => v === ink[i]))) inks.push(ink);
    }
  }
  return { inks, own: ownGround(parts) };
}

/** Only team uploads bound to the current primary can supplement it. */
export function teamAlternate(logoPath: string, set: Partial<LogoSet>, clientId = logoPath.split("/")[0]): string | null {
  const path = personOther({ logo_path: logoPath, logo_set: set })?.path;
  const folder = clientId + "/design-settings/";
  return set.of === logoPath && path?.startsWith(folder) && /^logo-other-[^/]+\.png$/.test(path.slice(folder.length)) ? path : null;
}

function distinctInks(inks: Ink[]): Rgb[] {
  const seen = new Set<string>();
  const out: Rgb[] = [];
  for (const { color } of inks) {
    const key = color.join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push([color[0], color[1], color[2]]);
  }
  return out;
}

/**
 * Where the stored file rests when no post of the client's says: on the
 * settings background, or on the neutral its weakest whole part shows best
 * on (bestNeutral: the neutral of its own ground for every file that shows
 * whole there). Read when the set is settled and again when a design
 * starts, so a design never starts from a file on a ground where one of its
 * whole parts does not show while another ground is free of that.
 *
 * A row the lifecycle wrote rests on its background when the file shows
 * whole there, or when the background shows the weakest part better than
 * the neutral does (groundRank): the lifecycle chooses the background by
 * the same measure, and a background from before that choice gives way.
 * A row a person set rests on their background unless a whole part of
 * their file does not show there: what a person chose is believed as a
 * post of the client's is, under 3:1 too.
 */
export function restGround(inks: Rgb[], background: string, own: Ground, person = false): { ground: string; from: "settings" | "pole" } {
  const hex = String(background ?? "").trim();
  const neutral = bestNeutral(inks, own);
  if (HEX.test(hex)) {
    const bg = hexRgb(hex);
    const rank = groundRank(inks, bg);
    const stays = person ? !hidesInk(inks, bg) || hidesInk(inks, hexRgb(neutral)) : rank >= SHOWS || rank > groundRank(inks, hexRgb(neutral));
    if (stays) return { ground: hex.toUpperCase(), from: "settings" };
  }
  return { ground: neutral, from: "pole" };
}

// ── Two files of one logo ───────────────────────────────────────────────────

/** Two files are compared at this width. */
const SAME_WIDTH = 256;
/** The shared ink over the ink in either, at or above which two files are the same logo. */
export const SAME_OVERLAP = 0.9;
/** The smaller width-to-height ratio over the larger, at or above which two files have the same shape. */
export const SAME_SHAPE = 0.95;

/**
 * Whether `file` is the stored logo for the ground the stored file was not
 * made for (a brand's own second file, from its website). Both files are
 * already trimmed to their ink. All four must hold:
 *   1. the shapes agree: the smaller width-to-height ratio is at least 0.95
 *      of the larger;
 *   2. brought to the same box (256 wide, the stored file's height at that
 *      width), the shared solid ink over the solid ink in either is at
 *      least 0.9;
 *   3. the file's own ground is the other ground of the stored file's;
 *   4. the file is at least as wide as the stored file, so it is never
 *      stamped more enlarged than the stored file would be.
 * `overlap` is the number of test 2. This compares two known files and
 * gates no design.
 */
export function sameLogo(stored: Raster, storedParts: Parts, file: Raster): { same: boolean; overlap: number } {
  const a = stored.width / stored.height, b = file.width / file.height;
  const shape = Math.min(a, b) / Math.max(a, b) >= SAME_SHAPE;
  const w = SAME_WIDTH, h = Math.max(1, Math.round((stored.height * SAME_WIDTH) / stored.width));
  const x = resampleRGBA(stored.data, stored.width, stored.height, w, h), y = resampleRGBA(file.data, file.width, file.height, w, h);
  let shared = 0, either = 0;
  for (let i = 3; i < x.length; i += 4) {
    const p = x[i] >= SOLID_ALPHA, q = y[i] >= SOLID_ALPHA;
    if (p || q) either++;
    if (p && q) shared++;
  }
  const overlap = either ? shared / either : 0;
  const ground = ownGround(partsOf(file)) === otherGround(ownGround(storedParts));
  return { same: shape && overlap >= SAME_OVERLAP && ground && file.width >= stored.width, overlap };
}

// ── A file against a picture ────────────────────────────────────────────────

/**
 * How far a picture's pixels are from a file's at a rectangle: the file is
 * brought to the rectangle's size, and over its solid ink (alpha of 128 or
 * more) that falls inside the picture, the average distance between the two
 * pixels, each distance the square root of the summed squares of the red,
 * green and blue differences. Infinity when no such pixel exists.
 */
export function colorGap(picture: Raster, file: Raster, rect: Rect): number {
  if (rect.width < 1 || rect.height < 1) return Infinity;
  const f = resampleRGBA(file.data, file.width, file.height, rect.width, rect.height);
  let sum = 0, n = 0;
  for (let y = 0; y < rect.height; y++) {
    const ty = rect.y + y;
    if (ty < 0 || ty >= picture.height) continue;
    for (let x = 0; x < rect.width; x++) {
      const tx = rect.x + x;
      if (tx < 0 || tx >= picture.width) continue;
      const j = (y * rect.width + x) * 4;
      if (f[j + 3] < SOLID_ALPHA) continue;
      const i = (ty * picture.width + tx) * 4;
      sum += Math.hypot(picture.data[i] - f[j], picture.data[i + 1] - f[j + 1], picture.data[i + 2] - f[j + 2]);
      n++;
    }
  }
  return n ? sum / n : Infinity;
}

/**
 * The ground around a found logo. The rectangle is widened by a quarter of
 * its width on each side and half its height above and below; from the
 * widened rectangle's top left corner every second pixel on every second row
 * is taken, inside the picture and outside the rectangle itself. Sorted by
 * brightness (equal ones by position), the one in the middle is the ground:
 * a real pixel of the picture. `flat` is the share of the sampled pixels
 * within 16 per channel of it. Null when nothing was sampled.
 */
export function groundAround(picture: Raster, rect: Rect): { ground: Rgb; flat: number } | null {
  const mx = Math.round(rect.width * 0.25), my = Math.round(rect.height * 0.5);
  const x0 = rect.x - mx, y0 = rect.y - my, x1 = rect.x + rect.width + mx, y1 = rect.y + rect.height + my;
  const d = picture.data;
  const sampled: Array<[number, number]> = [];
  for (let y = y0; y < y1; y += 2) {
    if (y < 0 || y >= picture.height) continue;
    for (let x = x0; x < x1; x += 2) {
      if (x < 0 || x >= picture.width) continue;
      if (x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height) continue;
      const p = (y * picture.width + x) * 4;
      sampled.push([0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2], p]);
    }
  }
  if (!sampled.length) return null;
  sampled.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const m = sampled[sampled.length >> 1][1];
  const ground: Rgb = [d[m], d[m + 1], d[m + 2]];
  let near = 0;
  for (const [, p] of sampled) {
    if (Math.abs(d[p] - ground[0]) <= PART_STEP && Math.abs(d[p + 1] - ground[1]) <= PART_STEP && Math.abs(d[p + 2] - ground[2]) <= PART_STEP) near++;
  }
  return { ground, flat: near / sampled.length };
}

// ── The search ──────────────────────────────────────────────────────────────

/**
 * One file to look for, decoded: its name in the set, its pixels, the color
 * it is laid over, whether it is a person's file, and the other files that
 * may be named when this template is the match (the files that serve the
 * ground it covers). With no list every file may be named, as a job from
 * before the list existed expects.
 */
export interface TemplateIn { file: LogoFileName; raster: Raster; ground: Rgb; fixed?: boolean; names?: LogoFileName[] }
/** One more file to compare by color, decoded. */
export interface CompareIn { file: LogoFileName; raster: Raster }
/** The better match: which template, its file, where, its score, that file's usual rectangle, and each template's score in the order sent. */
export interface Found { index: number; matched: LogoFileName; rect: Rect; score: number; usual: Rect; scores: number[] }

/**
 * How far the searches of one picture got: `done` holds the match of each
 * finished template, in the order sent, and `at` how far the first pass of
 * the next one got (logoMatch.ts, SearchAt). Only numbers, so it can be kept
 * as JSON and given back.
 */
export interface Searched { done: Candidate[]; at?: SearchAt }

/**
 * True when point `a` of a picture's searches is further along than point
 * `b`: more templates finished, or more of the next one's first pass. Any
 * point is further than no point. A search says the same point more than
 * once while it runs the short levels after a first pass, so a caller that
 * stops only at a point further than the one it began from always leaves
 * the search further than it found it, or ends it.
 */
export function further(a: Searched, b: Searched | undefined): boolean {
  if (!b) return true;
  if (a.done.length !== b.done.length) return a.done.length > b.done.length;
  if (!a.at) return false;
  if (!b.at) return true;
  return a.at.size > b.at.size || (a.at.size === b.at.size && a.at.row > b.at.row);
}

/**
 * Each template is searched for near its file's usual rectangle with the
 * product's own search (findLogoSteps, logoMatch.ts), laid over its ground. Of
 * the matches that are the logo by the one test (logoFound: the score and a
 * size the client uses), the better score wins, the first template's when
 * equal. When none is, the better score of all is answered, so the caller's
 * test fails it as before. A second template can therefore never turn a
 * design that passes with the first into one that is made again. Whether
 * the answered match is the logo stays the one test, made by the caller.
 * `either` reads each match in either tone (logoMatch.ts, findLogoSteps): the
 * search for a design's slot asks for it, a post's search does not.
 *
 * Stepwise work (17 Nov 2026): after every step of a search it says how far
 * the searches got, the caller may stop there, and a later run given that
 * point (`from`) skips the finished templates and carries on in the next
 * one. The answer is the same however the work is cut up. The picture's
 * luminance and its shrunk copies are made once for all the templates of a
 * run (shrunkOf).
 */
export function* searchTemplatesSteps(picture: Raster, templates: TemplateIn[], placement: Placement, scales: [number, number], opts: { either?: boolean; from?: Searched } = {}): Generator<Searched, Found, void> {
  const from = opts.from;
  const done: Candidate[] = from ? from.done.slice(0, templates.length) : [];
  const usuals = templates.map((t) => canvasLogoRect(placement, t.raster.width, t.raster.height, picture.width, picture.height));
  const of = shrunkOf(picture.data, picture.width, picture.height);
  for (let index = done.length; index < templates.length; index++) {
    const t = templates[index];
    const search = findLogoSteps(picture.data, picture.width, picture.height, t.raster.data, t.raster.width, t.raster.height, usuals[index], t.ground,
      { scales, either: opts.either, of, from: from && index === from.done.length ? from.at : undefined });
    for (;;) {
      const step = search.next();
      // The app's own compiler setting does not narrow a generator's result by `done`, so each side says its type.
      if (step.done) { done.push(step.value as Candidate); break; }
      yield { done: done.slice(), at: step.value as SearchAt };
    }
  }
  let best: Found | null = null;
  let bestPasses = false;
  const scores: number[] = [];
  templates.forEach((t, index) => {
    const usual = usuals[index], f = done[index];
    scores.push(f.score);
    const passes = logoFound({ width: f.width, score: f.score }, usual.width);
    if (!best || (passes && !bestPasses) || (passes === bestPasses && f.score > best.score)) {
      best = { index, matched: t.file, rect: { x: f.x, y: f.y, width: f.width, height: f.height }, score: f.score, usual, scores };
      bestPasses = passes;
    }
  });
  if (!best) throw new Error("A search needs at least one template.");
  return best;
}

/** The search over one or two templates run to its end in one go (searchTemplatesSteps). */
export function searchTemplates(picture: Raster, templates: TemplateIn[], placement: Placement, scales: [number, number], opts: { either?: boolean } = {}): Found {
  return toEnd(searchTemplatesSteps(picture, templates, placement, scales, opts));
}

/**
 * The file closest in color to what the picture shows at the found
 * rectangle. When the matched template is a person's file, that file is
 * named and nothing is measured. Otherwise the candidates are the matched
 * template's file, the other template's file unless it is a person's, and
 * the compare files, each name once. The smallest distance wins; equal ones
 * go to the file named earliest in `order`. A file with no solid ink on the
 * picture is left out of `gaps` and cannot win.
 *
 * When the matched template lists the files that may be named with it
 * (`names`), only the matched file and those can win: a file is stamped
 * only on a ground it serves, whatever a color distance says. Every
 * candidate's distance is still measured and answered, for review.
 *
 * `ground` is the picture's own ground around the found logo (groundAround).
 * With it, a file one of whose whole parts does not show on that ground cannot
 * be named (hidesPart): stamped there, that part would not show. When no
 * file is left, none is named (null), and the design is made again as one
 * with no found logo is. This holds for a person's file too.
 */
export function nameFile(picture: Raster, found: Found, templates: TemplateIn[], compare: CompareIn[], order: LogoFileName[], ground?: Rgb | null): { file: LogoFileName | null; gaps: Partial<Record<LogoFileName, number>> } {
  const matched = templates[found.index];
  const shows = (raster: Raster) => !ground || !hidesPart(wholeInksOf(raster), ground);
  if (matched.fixed) return { file: shows(matched.raster) ? matched.file : null, gaps: {} };
  const candidates = new Map<LogoFileName, Raster>([[matched.file, matched.raster]]);
  for (const t of templates) if (!t.fixed && !candidates.has(t.file)) candidates.set(t.file, t.raster);
  for (const c of compare) if (!candidates.has(c.file)) candidates.set(c.file, c.raster);
  const gaps: Partial<Record<LogoFileName, number>> = {};
  for (const [file, raster] of candidates) {
    const gap = colorGap(picture, raster, found.rect);
    if (Number.isFinite(gap)) gaps[file] = gap;
  }
  const rank = (f: LogoFileName) => { const at = order.indexOf(f); return at < 0 ? order.length : at; };
  const may = (f: LogoFileName) => (f === matched.file || !matched.names || matched.names.includes(f)) && shows(candidates.get(f)!);
  const allowed = [...candidates.keys()].filter(may).sort((a, b) => rank(a) - rank(b));
  if (!allowed.length) return { file: null, gaps };
  // The matched file when nothing could be measured, as before, unless it may not be named here.
  let file: LogoFileName = allowed.includes(matched.file) ? matched.file : allowed[0], least = Infinity;
  for (const f of allowed) {
    const gap = gaps[f];
    if (gap !== undefined && gap < least) { file = f; least = gap; }
  }
  return { file, gaps };
}

/** The colors of a file's whole exposed parts, read once for each raster a call holds. */
const WHOLE = new WeakMap<Raster, Rgb[]>();
export function wholeInksOf(file: Raster): Rgb[] {
  let inks = WHOLE.get(file);
  if (!inks) {
    inks = wholeInks(file).inks;
    WHOLE.set(file, inks);
  }
  return inks;
}

/**
 * Whether a design whose logo was found may not be finished with this one
 * file: one of the file's whole parts does not show on the picture's ground
 * around the found rectangle (hidesPart). False when
 * the picture has no pixel to sample around the rectangle.
 */
export function lostOn(picture: Raster, file: Raster, rect: Rect): { ground: Rgb | null; lost: boolean } {
  const around = groundAround(picture, rect);
  return around ? { ground: around.ground, lost: hidesPart(wholeInksOf(file), around.ground) } : { ground: null, lost: false };
}

/**
 * Where a named file of another shape than the matched file is stamped: the
 * same width and center, its height from its own proportions. Null when the
 * two files have the same width and height (every made copy has the stored
 * file's), so the found rectangle is used as it is.
 */
export function stampRect(rect: Rect, matched: Raster, named: Raster): Rect | null {
  if (matched.width === named.width && matched.height === named.height) return null;
  const height = Math.round((rect.width * named.height) / named.width);
  return { x: rect.x, y: Math.round(rect.y + rect.height / 2 - height / 2), width: rect.width, height };
}

// ── The choice ──────────────────────────────────────────────────────────────

const FILE_ORDER: LogoFileName[] = ["stored", "other", "white"];

function hexOf(c: Rgb): string {
  return `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`.toUpperCase();
}

/**
 * Where a set's other files are stored: `other` and `white` are the made
 * copies (null when the rule dropped them), `site` the website file that
 * passed the same-logo test, `person` a person's second file in use.
 */
export interface SetPaths { other: string | null; white: string | null; site: string | null; person: string | null }

/** The searches one of the client's posts gets, and the files compared by color with a found logo, by storage path. */
export interface SearchPlan {
  searches: Array<{ file: LogoFileName; path: string; ground: Rgb; fixed?: true }>;
  compare: Array<{ file: LogoFileName; path: string }>;
}

/**
 * How a client's posts are searched. The stored file is searched over its
 * own ground. Over the other ground, the first of: a person's file (never
 * compared by color), the website file that passed, the made copy for that
 * ground, the stored file when it shows there too. With none of those there
 * is one search. The made white copy is compared by color.
 */
export function postSearchPlan(of: string, facts: LogoSetResult, paths: SetPaths): SearchPlan {
  const other = groundRgb(otherGround(facts.own));
  const searches: SearchPlan["searches"] = [{ file: "stored", path: of, ground: groundRgb(facts.own) }];
  if (paths.person) searches.push({ file: "other", path: paths.person, ground: other, fixed: true });
  else if (paths.site) searches.push({ file: "other", path: paths.site, ground: other });
  else if (paths.other) searches.push({ file: "other", path: paths.other, ground: other });
  else if (facts.both) searches.push({ file: "stored", path: of, ground: other });
  return { searches, compare: paths.white ? [{ file: "white", path: paths.white }] : [] };
}

/**
 * A client's logo set, as design_brand_settings.logo_set holds it. `of` is
 * the logo_path it belongs to; `other` serves the ground the stored file was
 * not made for; `made` and `site` record what exists, used or not; `inks`
 * are the colors of the stored file's whole exposed parts, which a design's
 * start tests the row's background against; `posts` says what the client's
 * own posts showed; `canvas` is what a design starts from. The `person` key
 * is kept by the database (set_design_logo_other) and is never written from
 * here.
 */
export interface LogoSet {
  of: string; rule: number; own: Ground; both: boolean;
  inks: Rgb[];
  other: { path: string; from: "made" | "site" | "person"; size: [number, number] } | null;
  white: { path: string } | null;
  made: { other: string | null; white: string | null };
  site: string | null;
  person?: { path: string; of: string; at: string };
  posts: { read: number; found: number; shown: { stored: number; other: number; white: number } };
  canvas: { file: LogoFileName; ground: string; from: "client_posts" | "settings" | "pole" };
  at: string;
}

/**
 * The set, from what the service answered about the files (`facts`), where
 * the files are (`paths`) and what each of the client's posts gave, in the
 * order of the row's reference posts (null for a post that could not be
 * read).
 *
 * The files. The second file is a person's file, else the website file that
 * passed, else the made copy for the other ground when at least one post
 * shows it. The white file is the made white copy when at least one post
 * shows it. A brand's own file needs no post to show it; a made copy is
 * never used without one.
 *
 * The canvas of a row the lifecycle wrote. The file of the set that the most
 * found posts show; equal counts go to the stored file, then the second,
 * then the white; with no found post, the stored file.
 *
 * Its ground. A found post counts for the canvas file's ground when that
 * file's own search is the one that found the logo there (the white file
 * has no search of its own and counts when it is the closest in color). A
 * post where another file's search found the logo, and this file was only
 * the closest in color, shows the brand's logo in a color the app has no
 * file for and says nothing about where this file sits. A ground on which a
 * whole part of the file does not show (hidesPart) never
 * counts, whatever a post shows. Of the grounds that count, those on which
 * the file shows whole come first; when the client's posts show the file
 * only on grounds under 3:1, those are used, because a contrast bar does
 * not overrule the brand's own posts. Among them the ground closest to the
 * others wins (the smallest sum of distances), then the flatter one, then
 * the earlier post. With no ground that counts: where the stored file rests
 * (restGround), and for another file the neutral its weakest whole part
 * shows best on, starting from the neutral of the ground it serves
 * (bestNeutral). This sets a starting color for the image model and passes
 * or fails nothing.
 *
 * The canvas of a row a person set: their file, where it rests (their
 * background unless a whole part of their file has that background's own
 * color). Nothing of theirs is written.
 */
export function chooseSet(input: {
  of: string; source: "lifecycle" | "person"; background: string;
  facts: LogoSetResult; paths: SetPaths; posts: Array<PostLogo | null>; at: string;
}): LogoSet {
  const { of, facts, paths } = input;
  const found = input.posts.filter((p): p is Extract<PostLogo, { found: true }> => !!p && p.found);
  const shown = { stored: 0, other: 0, white: 0 };
  for (const p of found) shown[p.shows]++;

  let other: LogoSet["other"] = null;
  if (paths.person && facts.person) other = { path: paths.person, from: "person", size: [facts.person.size.width, facts.person.size.height] };
  else if (paths.site && facts.site) other = { path: paths.site, from: "site", size: [facts.site.size.width, facts.site.size.height] };
  else if (paths.other && facts.made.other && shown.other > 0) other = { path: paths.other, from: "made", size: [facts.size.width, facts.size.height] };
  const white: LogoSet["white"] = paths.white && facts.made.white && shown.white > 0 ? { path: paths.white } : null;

  const storedInks = distinctInks(facts.inks.stored ?? []);
  const rest = restGround(storedInks, input.background, facts.own, input.source === "person");
  let canvas: LogoSet["canvas"] = { file: "stored", ...rest };
  if (input.source !== "person") {
    const has: Record<LogoFileName, boolean> = { stored: true, other: !!other, white: !!white };
    let file: LogoFileName = "stored";
    for (const f of FILE_ORDER) if (has[f] && shown[f] > shown[file]) file = f;
    const inks = (facts.inks[file] ?? []).map((ink) => ink.color);
    const counts = found.map((p, at) => ({ p, at })).filter(({ p }) => p.shows === file && (file === "white" || p.matched === file));
    // Three tiers, the first with a post wins: grounds the file shows whole on, grounds where every whole part shows (none under 1.5:1), none.
    const whole = counts.filter(({ p }) => showsWhole(inks, p.ground));
    const grounds = whole.length ? whole : counts.filter(({ p }) => !hidesPart(inks, p.ground));
    const ranked = grounds
      .map((g) => ({ ...g, sum: grounds.reduce((s, o) => s + Math.hypot(g.p.ground[0] - o.p.ground[0], g.p.ground[1] - o.p.ground[1], g.p.ground[2] - o.p.ground[2]), 0) }))
      .sort((a, b) => a.sum - b.sum || b.p.flat - a.p.flat || a.at - b.at);
    if (ranked.length) canvas = { file, ground: hexOf(ranked[0].p.ground), from: "client_posts" };
    else if (file === "stored") canvas = { file, ...rest };
    else canvas = { file, ground: bestNeutral(distinctInks(facts.inks[file] ?? []), file === "white" ? "dark" : otherGround(facts.own)), from: "pole" };
  }

  return {
    of, rule: TONE_RULE, own: facts.own, both: facts.both, inks: storedInks, other, white,
    made: { other: facts.made.other ? paths.other : null, white: facts.made.white ? paths.white : null },
    site: facts.site ? paths.site : null,
    posts: { read: input.posts.filter((p) => p !== null).length, found: found.length, shown },
    canvas, at: input.at,
  };
}

/**
 * What a still design job carries from its client's set (input.logos): the
 * files by storage path, which one is on the canvas, the template for the
 * ground the canvas file does not cover, which file is a person's, and for
 * each template the other files that may be stamped when it is the match
 * (the files that serve the ground it covers). A job from before 17 Nov
 * 2026 has no `names` and is answered as it was.
 */
export interface JobLogos {
  files: { stored: string; other?: string; white?: string };
  canvas: LogoFileName;
  second: { file: LogoFileName; ground: string } | null;
  fixed: LogoFileName[];
  names?: { canvas: LogoFileName[]; second: LogoFileName[] };
}

/** One file a design may be stamped with, by storage path. `last`: a made copy the client's own posts do not show. */
export type StampEntry = { file: LogoFileName; path: string; last?: true };

/**
 * The files a design may be stamped with, in order, from a settings row's
 * set (17 Nov 2026): the stored file, the second file, the white copy. A
 * still job carries the list beside its logos (input.stamp, jobs.ts), for a
 * set jobLogos reads; a job from before has none, and its list is then its
 * `files` (logoChoice.ts, stampPlan). It changes no canvas and no template. The
 * second file is the set's own (a person's, the website's, or the made copy
 * the client's posts show), else the copy the service made for the other
 * ground; the white file is the set's own, else the white copy the service
 * made. Every stored set records what the service made (`made`), so a set
 * of either rule is read as it is and no set is made again for this.
 *
 * The posts no longer decide whether a copy may be used: the ground under
 * the slot does (logoSlot.ts). They keep one say, on the order. A made copy
 * is marked `last` when logos were found on the client's posts and none of
 * them shows that copy: the brand has been seen and does not reach for it,
 * so it is tried after the files the brand does show. With no found post
 * the posts say nothing and no copy is marked. A brand's own file is never
 * marked.
 */
export function stampList(logoPath: string, set: Partial<LogoSet>): StampEntry[] {
  const path = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
  const posts = set.posts;
  const found = typeof posts?.found === "number" && posts.found > 0;
  const unseen = (file: "other" | "white") => found && posts?.shown?.[file] === 0;
  const list: StampEntry[] = [{ file: "stored", path: logoPath }];
  const own = set.other && path(set.other.path) ? set.other : null;
  const other = own ? own.path : path(set.made?.other);
  if (other) list.push({ file: "other", path: other, ...((!own || own.from === "made") && unseen("other") ? { last: true as const } : {}) });
  const white = path(set.white?.path) ?? path(set.made?.white);
  if (white) list.push({ file: "white", path: white, ...(unseen("white") ? { last: true as const } : {}) });
  return list;
}

/**
 * What a design job reads from a settings row's set: the canvas file's path,
 * the canvas ground, and the job's logos. Null when the row has no set to
 * read, and the job then runs with the one file (jobs.ts): the set must
 * belong to the row's logo_path and to a version of the rule that is read
 * (READ_RULES), name a canvas file it holds and a six digit ground, and,
 * when its second file is a person's, the row's person key must still name
 * that file for that logo (a removed file stays in the set until it is
 * settled again).
 *
 * A row a person set always starts from their own file, whatever their
 * posts show; its set only adds the files a design may be recognized and
 * stamped with.
 *
 * The ground. A ground the client's posts gave is the set's own. Wherever
 * the stored file is the canvas file with no such ground (a person's row, a
 * ground from the settings, or the file resting on its neutral), the ground
 * is read here, from the row's background as it is now and the colors of
 * the file's whole parts (restGround). Those colors are the set's `inks`;
 * a set of rule 1 has none, and `whole` then gives them, read by the caller
 * from the stored file's own pixels. With neither, null. So the canvas, and
 * with it the first template, never carries the stored file on a ground
 * where one of its whole parts does not show, whatever the
 * row's background is at this moment and whichever rule made the set.
 *
 * `second` is the template for the ground the canvas file does not cover.
 * The canvas file covers the dark ground when it is the white file and the
 * other ground when it is the second file. The stored file covers its own
 * ground, with one exception: a stored file that shows on both grounds has
 * no one ground it covers, so it covers the ground its canvas color sits on
 * (sideOf). Its second template is then never the first one again: the
 * neutral it is laid over is the one its canvas color does not sit on. The
 * file for the ground still needed is the stored file when that is its own
 * ground, else the second file, else the stored file when it shows on both
 * grounds, else the white file when that ground is the dark one, else none.
 * So every ground a file of the set serves has a template. The second
 * template lies on that ground's neutral; the stored file for its own
 * ground, when it serves that ground alone, lies on the neutral it rests on
 * (bestNeutral), which is the same color for every file that shows whole
 * there.
 *
 * `names` lists, for each template, the other files that serve the ground
 * it covers and are no person's: the stored file its own ground (both when
 * it shows on both), the second file the other ground, the white file the
 * dark ground. Locate names only the matched file or one of these.
 */
export function jobLogos(
  row: { logo_path: string; background: string; source?: string | null; logo_set?: unknown },
  whole?: { inks: Rgb[]; own: Ground } | null,
): { logo_path: string; background: string; logos: JobLogos } | null {
  const set = row.logo_set as Partial<LogoSet> | null | undefined;
  if (!set || typeof set !== "object" || set.of !== row.logo_path || !READ_RULES.includes(set.rule as number)) return null;
  if (set.own !== "light" && set.own !== "dark") return null;
  const own: Ground = set.own;
  const other = set.other && typeof set.other.path === "string" && set.other.path ? set.other : null;
  const white = set.white && typeof set.white.path === "string" && set.white.path ? set.white : null;
  if (other?.from === "person" && !(set.person && set.person.path === other.path && set.person.of === row.logo_path)) return null;
  const files: JobLogos["files"] = { stored: row.logo_path, ...(other ? { other: other.path } : {}), ...(white ? { white: white.path } : {}) };
  const stored = set.canvas;
  if (!stored || !FILE_ORDER.includes(stored.file) || !files[stored.file] || typeof stored.ground !== "string" || !HEX.test(stored.ground)) return null;
  // The colors of the stored file's whole parts: the set's own, or for a set of rule 1 the ones read from the file.
  const inks: Rgb[] | null = Array.isArray(set.inks) ? (set.inks as Rgb[]) : whole?.inks ?? null;
  // Where the stored file rests is read from the row, never from the copy of it in the set, so a background changed
  // since the set was settled is used at once: always for a row a person set (their own file), and for the stored
  // file whenever the client's posts gave it no ground.
  const person = row.source === "person";
  const rests = person || (stored.file === "stored" && stored.from !== "client_posts");
  if (rests && !inks) return null;
  const canvas = rests ? { file: "stored" as LogoFileName, ground: restGround(inks!, row.background, own, person).ground } : stored;

  const both = set.both === true;
  const fixed: LogoFileName[] = other?.from === "person" ? ["other"] : [];
  const covered: Ground = canvas.file === "white" ? "dark" : canvas.file === "other" ? otherGround(own) : both ? sideOf(hexRgb(canvas.ground)) : own;
  const needed = otherGround(covered);
  const file: LogoFileName | null = needed === own ? "stored" : other ? "other" : both ? "stored" : needed === "dark" && white ? "white" : null;
  const neutral = needed === "light" ? NEUTRAL_LIGHT : NEUTRAL_DARK;
  // The files that may be stamped with a template: the ones that serve the ground it covers.
  const serves = (f: LogoFileName, ground: Ground) => (f === "stored" ? ground === own || both : f === "other" ? ground === otherGround(own) : ground === "dark");
  const namesFor = (template: LogoFileName, ground: Ground) => FILE_ORDER.filter((f) => f !== template && !!files[f] && !fixed.includes(f) && serves(f, ground));
  return {
    logo_path: files[canvas.file]!,
    background: canvas.ground.toUpperCase(),
    logos: {
      files,
      canvas: canvas.file,
      // The stored file for its own ground, behind another file on the canvas: on the neutral it rests on.
      second: file ? { file, ground: file === "stored" && needed === own && !both && inks ? bestNeutral(inks, own) : neutral } : null,
      fixed,
      names: { canvas: namesFor(canvas.file, covered), second: file ? namesFor(file, needed) : [] },
    },
  };
}
