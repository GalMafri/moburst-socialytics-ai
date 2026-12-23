// A video's headline set as real type (16 Dec 2026). The image model used to
// draw the headline as a picture, and chose its size, its spelling and what
// it left around the words: tiny headlines, a grey wash over a whole video,
// wrong words. Here the post's copy is set in the client's font, at a size
// read on a phone, inside the part of the frame the platform leaves clear,
// clear of the logo, as a layer the size of the frame laid over the footage
// where it is drawn. The size, the safe area and the rows are the format
// table's (formats.ts).
//
// Free of Deno and network imports: the layout is measured with the
// renderer's faces, or a test's stand-in.
import type { Layer, Span, Spec, Weight } from "../../_shared/render/layers.ts";
import { balancedLines, contrast, hex, type Measure } from "../../_shared/satellite/cards/layout.ts";
import type { VideoFormatSpec } from "../../_shared/video/formats.ts";

export type Box = { x: number; y: number; width: number; height: number };

export interface TitleStyle {
  place: "top" | "middle" | "lower";
  upper: boolean;
  weight: Weight;
  /** Set as a subtitle (narration or captions): smaller than a headline, down to SUBTITLE_FLOOR, so it keeps to its rows. */
  subtitle: boolean;
  sequence?: boolean;
  emphasis?: { phrase: string; color: string };
}

/** The smallest a subtitle-style headline is set, as a share of the frame's height (a headline's is the format's floor). */
export const SUBTITLE_FLOOR = 0.03;

/** The headline's line height, as a share of its size. */
export const TITLE_LINE_HEIGHT = 1.15;
/** The gap kept between the headline and the logo, as a share of the frame's height. */
export const LOGO_GAP = 0.03;
/** Extra space between two copy lines, in the type's size, so each reads as its own line (live video fd61e85b, 17 Dec 2026). */
export const PARAGRAPH_GAP = 0.5;
/** The dark outline around white type with no backing, as a share of the size. */
export const OUTLINE = 0.06;
/** A backing panel: padding and corner radius as shares of the size, and its opacity. */
export const BACKING = { pad: 0.35, radius: 0.25, opacity: 0.85 };
/** Each step down in size, as a share of the size before it. */
const STEP = 0.98;

const WHITE = "#ffffff";
const OUTLINE_COLOR = "#000000";

/**
 * How the plan's description of the headline (text_style) places and sets it:
 * the place words as hookPlacement read them ("upper" only as a place, not
 * upper case), upper case only when asked, bold unless it asks for a light weight.
 */
export function titleStyleOf(textStyle: string): TitleStyle {
  const s = String(textStyle ?? "").toLowerCase();
  // A place given as a share of the frame's height ("at about 90% frame height", 17 Dec 2026) counts as the place words do.
  const share = /(\d{1,3})\s*%\s*(?:of\s+)?(?:the\s+)?(?:frame(?:'s)?\s+|screen\s+|video\s+)?height/.exec(s);
  const pct = share ? Number(share[1]) : null;
  const place = /lower third|bottom|lower part|lower half/.test(s) || (pct !== null && pct >= 60) ? "lower"
    : /\btop\b|\bupper\b(?![- ]?case)/.test(s) || (pct !== null && pct <= 35) ? "top" : "middle";
  return { place, upper: /upper ?case|all caps|capitals/.test(s), weight: lightWeight(s) ? 400 : 700, subtitle: /\bsubtitles?\b|\bcaptions?\b/.test(s) };
}

/**
 * Whether a style asks for light type: "regular", "light" or "thin" said of
 * the type itself ("light sans-serif", "thin weight", "regular type"), never
 * of a color or an outline ("light cream", "a thin black outline"). A bold
 * word wins.
 */
function lightWeight(s: string): boolean {
  if (/\b(bold|heavy|extra ?bold|semi ?bold|chunky|thick)\b/.test(s)) return false;
  return /\b(regular|light|thin)[\s-]*(weight|type|typeface|font|sans|serif|lettering|letters|text|words)\b/.test(s);
}

/** Only accent quoted words of the copy, using a matching client color legible on the outline. */
export function sequenceStyle(textStyle: string, colors: unknown[]): TitleStyle {
  const style = titleStyleOf(textStyle);
  style.sequence = true;
  const mark = /["'“‘]([^"'”’]+)["'”’] (?:picked out|highlighted|emphasized) in ([^,.;]+)/i.exec(textStyle);
  if (mark && /\b(?:red|coral|orange)\b/i.test(mark[2])) {
    const color = colors.map(hex).find(c => {
      if (!c || contrast(c, OUTLINE_COLOR) < 3) return false;
      const [r, g, b] = [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
      return r > Math.max(g, b) + 30;
    });
    if (color) style.emphasis = { phrase: mark[1], color };
  }
  return style;
}

/** A word too wide for the width at this size, broken at characters into pieces that fit. */
function breakWide(m: Measure, word: string, size: number, width: number, weight: Weight, family: string): string[] {
  if (m.advance(word, size, weight, family) <= width) return [word];
  const pieces: string[] = [];
  let piece = "";
  for (const ch of [...word]) {
    if (piece && m.advance(piece + ch, size, weight, family) > width) { pieces.push(piece); piece = ""; }
    piece += ch;
  }
  if (piece) pieces.push(piece);
  return pieces;
}

function lineText(line: Span[]): string {
  return line.map((s, j) => (j && s.gap ? " " : "") + s.text).join("");
}

/**
 * The headline laid out on the frame: the layered spec to render (a frame-sized
 * transparent layer), the headline's box on it (outline or backing included),
 * the size it is set at, its rows, and whether it reached the floor.
 */
export function layTitle(args: {
  copy: string[];
  frame: { width: number; height: number };
  spec: VideoFormatSpec;
  style: TitleStyle;
  measure: Measure;
  family: string;
  logo: Box | null;
  backing: { color: string } | null;
}): { spec: Spec; box: Box; size: number; rows: number; atFloor: boolean } {
  const { frame, spec, style, measure: m, family } = args;
  const W = frame.width, H = frame.height;
  const left = Math.round(W * spec.safe.left), right = Math.round(W * (1 - spec.safe.right));
  const top = Math.round(H * spec.safe.top), bottom = Math.round(H * (1 - spec.safe.bottom));
  const safeWidth = right - left;
  const padding = (size: number) => args.backing ? Math.round(size * BACKING.pad) : Math.ceil(size * (style.sequence ? 0.15 : OUTLINE));
  const available = (size: number) => Math.max(1, safeWidth - 2 * padding(size));
  const paragraphs = args.copy.map((l) => String(l ?? "").trim()).filter(Boolean)
    .map((l) => (style.upper ? l.toLocaleUpperCase() : l));
  const weight = style.weight;
  const floor = Math.round(H * (style.subtitle ? Math.min(spec.title.floor, SUBTITLE_FLOOR) : spec.title.floor));

  const spans = (text: string): Span[] => {
    const mark = style.emphasis;
    if (!mark || !text.includes(mark.phrase)) return [{ text }];
    const i = text.indexOf(mark.phrase);
    return [{ text: text.slice(0, i) }, { text: mark.phrase, color: mark.color }, { text: text.slice(i + mark.phrase.length) }].filter(s => s.text);
  };

  // Prefer a sentence break when both phrases fit on their own lines.
  const wrap = (text: string, size: number, width: number) => {
    if (style.sequence) {
      const pair = text.split(/(?<=[.!?])\s+/);
      if (pair.length === 2) {
        const phrases = pair.map(p => balancedLines(m, spans(p), size, width, weight, family));
        if (phrases.every(p => p.fits && p.lines.length === 1)) {
          return { fits: true, lines: phrases.flatMap(p => p.lines) };
        }
      }
    }
    return balancedLines(m, spans(text), size, width, weight, family);
  };
  // Each copy line is its own block of rows (a paragraph).
  const setAt = (size: number, breakWords: boolean): Span[][][] => paragraphs.map((p) => {
    const width = available(size);
    const text = breakWords ? p.split(/\s+/).flatMap((w) => breakWide(m, w, size, width, weight, family)).join(" ") : p;
    return wrap(text, size, width).lines;
  });
  const fitsAt = (size: number): Span[][][] | null => {
    const width = available(size);
    const set = paragraphs.map((p) => wrap(p, size, width));
    const rows = set.reduce((n, l) => n + l.lines.length, 0);
    return set.every((l) => l.fits) && rows <= spec.title.rows ? set.map((l) => l.lines) : null;
  };

  let size = Math.round(H * spec.title.size);
  if (style.sequence) size = Math.max(floor, Math.min(size, Math.round(W * 0.076)));
  let blocks = fitsAt(size);
  while (!blocks && size > floor) {
    size = Math.max(floor, Math.floor(size * STEP));
    blocks = fitsAt(size);
  }
  const atFloor = !blocks;
  if (!blocks) blocks = setAt(floor, true);
  const lines = blocks.flat();

  const pad = padding(size);
  const width = available(size);
  const gapPx = Math.round(size * PARAGRAPH_GAP);
  const blockW = Math.min(width, Math.max(0, ...lines.map((l) => m.advance(lineText(l), size, weight, family))));
  const blockH = Math.round(size * (1 + (lines.length - 1) * TITLE_LINE_HEIGHT)) + Math.max(0, blocks.length - 1) * gapPx;
  const boxW = Math.round(blockW) + 2 * pad, boxH = blockH + 2 * pad;

  // Where the headline goes: its place in the safe area, then clear of the logo.
  const gap = Math.round(H * LOGO_GAP);
  const clamp = (y: number) => Math.min(Math.max(y, top), Math.max(top, bottom - boxH));
  let y = style.place === "lower" ? bottom - boxH : style.place === "top" ? top : Math.round((H - boxH) / 2);
  y = clamp(y);
  const logo = args.logo;
  if (logo && y < logo.y + logo.height + gap && y + boxH > logo.y - gap) {
    // A logo in the frame's upper half pushes the headline below it; one in the lower half, above it.
    y = clamp(logo.y + logo.height / 2 < H / 2 ? logo.y + logo.height + gap : logo.y - gap - boxH);
  }
  // A block taller than the safe area still stays inside the frame, so the join can always cut it out.
  y = Math.max(0, Math.min(y, H - boxH));
  const x = Math.max(0, Math.round(left + (safeWidth - boxW) / 2));
  const box: Box = { x, y, width: Math.min(boxW, W - x), height: Math.min(boxH, H - y) };

  const layers: Layer[] = [];
  if (args.backing) {
    layers.push({ type: "panel", x, y, w: boxW, h: boxH, radius: Math.round(size * BACKING.radius), fill: args.backing.color, fillOpacity: BACKING.opacity });
  }
  // One text layer per copy line, the next one a paragraph gap below the last one's rows.
  let rowsBefore = 0;
  blocks.forEach((block, i) => {
    layers.push({
      type: "text", x: left + pad, y: y + pad + Math.round(rowsBefore * size * TITLE_LINE_HEIGHT) + i * gapPx, w: width, size,
      lineHeight: TITLE_LINE_HEIGHT, align: "center", weight, face: family, color: WHITE, lines: block,
      ...(args.backing ? {} : { outline: { color: OUTLINE_COLOR, width: Math.max(1, Math.round(size * (style.sequence ? 0.022 : OUTLINE))), ...(style.sequence ? { soft: true } : {}) } }),
    });
    rowsBefore += block.length;
  });
  return { spec: { width: W, height: H, layers }, box, size, rows: lines.length, atFloor };
}
