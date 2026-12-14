// supabase/functions/_shared/satellite/cards/layout.ts
//
// The layout of a Satellite post's text cards: the slides (cards/text.ts) set in the site's brand colors and font
// as layered specs for the shared renderer (_shared/render/layers.ts). Square 1200 x 1200, the size every network
// takes. Each slide has the kicker at the top, its words in the middle and the site's name (and on a carousel the
// page) at the bottom. Text is set as large as fits: a block that does not fit is set smaller, and lines are
// balanced so no line ends with a single word left over.

import type { Layer, Span, Spec, Weight } from "../../render/layers.ts";
import type { CardKind, Item, Slide } from "./text.ts";

export const SIZE = 1200;
const M = 96;
const W = SIZE - 2 * M;
/** Where the words may go: below the kicker and above the footer. */
const TOP = 190, BOTTOM = 1010;
const FOOTER_LINE = 1050, FOOTER_TEXT = 1082;
const PILL_H = 92;

/** What the layout measures text with: the renderer's Faces, or a test's stand-in. */
export interface Measure {
  advance(text: string, size: number, weight: number, family?: string, letterSpacing?: number): number;
  drawable(text: string, weight: number, family?: string): string;
}

export interface Palette { background: string; text: string; soft: string; accent: string; edge: string; onAccent: string }
export interface Brand { primary_color?: unknown; secondary_color?: unknown; accent_color?: unknown; font_family?: unknown }

const DEFAULT_BACKGROUND = "#16162a";
const DEFAULT_ACCENT = "#f5a524";
const WHITE = "#ffffff";

/** A color as #rrggbb, or null when it is not one. */
export function hex(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  return null;
}

function luminance(c: string): number {
  const ch = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

/** The WCAG contrast ratio of two colors. */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

function mix(a: string, b: string, share: number): string {
  const at = (c: string, i: number) => parseInt(c.slice(i, i + 2), 16);
  return "#" + [1, 3, 5].map((i) => Math.round(at(a, i) * share + at(b, i) * (1 - share)).toString(16).padStart(2, "0")).join("");
}

/**
 * The site's colors on a card. The background is the darkest brand color that white text reads well on (7:1),
 * or a dark navy when none does; the accent is the first brand color that stands out from it (3:1), or amber.
 */
export function palette(brand: Brand | null | undefined): Palette {
  const colors = [brand?.primary_color, brand?.secondary_color, brand?.accent_color].map(hex).filter((c): c is string => !!c);
  const background = [...colors].sort((a, b) => luminance(a) - luminance(b)).find((c) => contrast(c, WHITE) >= 7) ?? DEFAULT_BACKGROUND;
  const accent = [brand?.accent_color, brand?.secondary_color, brand?.primary_color].map(hex)
    .find((c): c is string => !!c && c !== background && contrast(c, background) >= 3) ?? DEFAULT_ACCENT;
  const second = hex(brand?.secondary_color);
  const edge = second && second !== background && second !== accent && contrast(second, background) >= 1.5 ? second : accent;
  return { background, text: WHITE, soft: mix(WHITE, background, 0.78), accent, edge, onAccent: contrast(WHITE, accent) >= 3 ? WHITE : background };
}

/** The first family the brand names, or Inter. */
export function fontFamily(brand: Brand | null | undefined): string {
  const first = typeof brand?.font_family === "string" ? brand.font_family.split(",")[0].replace(/["']/g, "").trim() : "";
  return first || "Inter";
}

// ── Wrapping ────────────────────────────────────────────────────────────────

type Words = Span[];

function wordsOf(m: Measure, spans: Span[], base: Weight, family: string): Words {
  const out: Span[] = [];
  for (const s of spans) for (const w of m.drawable(s.text, s.weight ?? base, family).split(/\s+/).filter(Boolean)) out.push({ ...s, text: w });
  return out;
}

function wrapWords(m: Measure, words: Words, size: number, width: number, base: Weight, family: string): Span[][] {
  const space = m.advance(" ", size, base, family);
  const lines: Span[][] = []; let line: Span[] = []; let used = 0;
  for (const w of words) {
    const adv = m.advance(w.text, size, w.weight ?? base, family);
    if (line.length && used + space + adv > width) { lines.push(line); line = []; used = 0; }
    line.push(w); used += (line.length > 1 ? space : 0) + adv;
  }
  if (line.length) lines.push(line);
  return lines;
}

/** Adjacent words of one style joined into one span; a style change inside a line carries gap (layers.ts). */
function joinLine(words: Span[]): Span[] {
  return words.reduce<Span[]>((acc, w) => {
    const last = acc[acc.length - 1];
    if (last && last.weight === w.weight && last.color === w.color) last.text += " " + w.text;
    else { const { gap: _gap, ...rest } = w; acc.push(last ? { ...rest, gap: true } : rest); }
    return acc;
  }, []);
}

/**
 * The lines of a block, balanced: the narrowest width that keeps the same number of lines, so the lines are of
 * even length and the last one is never a single word left over when a narrower width can pull a second down.
 * One word too wide for the width on its own is reported, so the block is set smaller.
 */
export function balancedLines(m: Measure, spans: Span[], size: number, width: number, base: Weight, family: string): { lines: Span[][]; fits: boolean } {
  const words = wordsOf(m, spans, base, family);
  const fits = words.every((w) => m.advance(w.text, size, w.weight ?? base, family) <= width);
  let lines = wrapWords(m, words, size, width, base, family);
  if (lines.length > 1) {
    for (let w = width * 0.98; w >= width * 0.55; w -= width * 0.02) {
      const next = wrapWords(m, words, size, w, base, family);
      if (next.length !== lines.length) break;
      lines = next;
    }
  }
  return { lines: lines.map(joinLine), fits };
}

// ── Slides ──────────────────────────────────────────────────────────────────

/** A text block before it is placed: its words, size and the space after it. */
interface Block { spans: Span[]; size: number; weight: Weight; color: string; lineHeight: number; after: number; x?: number; width?: number; letterSpacing?: number; minSize?: number }
/** A row of an item list: a lead in its own column and the text beside it. */
interface Row { lead?: Block; text: Block; after: number }

function titleSpans(title: string, emphasis: string | undefined, accent: string): Span[] {
  const at = emphasis ? title.indexOf(emphasis) : -1;
  if (!emphasis || at < 0) return [{ text: title }];
  return [{ text: title.slice(0, at) }, { text: emphasis, color: accent }, { text: title.slice(at + emphasis.length) }].filter((s) => s.text.trim());
}

/** The width of the lead column: the widest lead (or "00" for a numbered list) and a gap, 110 to 320. */
function leadColumn(m: Measure, items: Item[], size: number, family: string): number {
  const widest = Math.max(...items.map((it) => m.advance(it.lead ?? "00", size, 700, family)));
  return Math.min(320, Math.max(110, Math.ceil(widest) + 28));
}

function itemRows(items: Item[], p: Palette, size: number, leadColumn: number): Row[] {
  return items.map((it, i) => ({
    ...(leadColumn ? { lead: { spans: [{ text: it.lead ?? String(i + 1).padStart(2, "0") }], size, weight: 700 as Weight, color: p.accent, lineHeight: 1.3, after: 0, width: leadColumn - 16 } } : {}),
    text: { spans: [{ text: it.text }], size, weight: 400 as Weight, color: p.text, lineHeight: 1.3, after: 0, x: M + leadColumn, width: W - leadColumn },
    after: 30,
  }));
}

/** The blocks of one slide, top to bottom, before fitting. */
function slideBlocks(m: Measure, s: Slide, kind: CardKind, p: Palette, family: string): Array<Block | Row[] | { stack: Array<Block> }> {
  if (s.kind === "cover") {
    const out: Array<Block | Row[] | { stack: Array<Block> }> = [{ spans: titleSpans(s.title, s.emphasis, p.accent), size: kind === "single" ? 84 : 92, weight: 700, color: p.text, lineHeight: 1.1, after: s.subtitle || s.items ? 44 : 0, minSize: 48 }];
    if (s.subtitle) out.push({ spans: [{ text: s.subtitle }], size: 40, weight: 400, color: p.soft, lineHeight: 1.3, after: s.items ? 44 : 0, minSize: 30 });
    if (s.items?.length) out.push(itemRows(s.items, p, 40, leadColumn(m, s.items, 40, family)));
    return out;
  }
  if (s.kind === "stat") {
    const out: Array<Block | Row[] | { stack: Array<Block> }> = [
      { spans: [{ text: s.figure }], size: 300, weight: 700, color: p.accent, lineHeight: 1.0, after: 36, minSize: 120 },
      { spans: [{ text: s.label }], size: 64, weight: 700, color: p.text, lineHeight: 1.15, after: s.detail ? 28 : 0, minSize: 40 },
    ];
    if (s.detail) out.push({ spans: [{ text: s.detail }], size: 40, weight: 400, color: p.soft, lineHeight: 1.35, after: 0, minSize: 30 });
    return out;
  }
  if (s.kind === "list") {
    const leads = s.items.every((i) => i.lead);
    if (!leads) return [itemRows(s.items, p, 42, leadColumn(m, s.items, 42, family))];
    // Figures first, large, with their text under them.
    return s.items.map((it, i) => ({ stack: [
      { spans: [{ text: it.lead! }], size: 88, weight: 700 as Weight, color: p.accent, lineHeight: 1.05, after: 14, minSize: 56 },
      { spans: [{ text: it.text }], size: 40, weight: 400 as Weight, color: p.text, lineHeight: 1.3, after: i < s.items.length - 1 ? 56 : 0, minSize: 30 },
    ] }));
  }
  return [
    { spans: [{ text: s.title }], size: 92, weight: 700, color: p.text, lineHeight: 1.1, after: s.subtitle ? 32 : 60, minSize: 48 },
    ...(s.subtitle ? [{ spans: [{ text: s.subtitle }], size: 44, weight: 400 as Weight, color: p.soft, lineHeight: 1.3, after: 60, minSize: 30 }] : []),
  ];
}

interface Placed { layers: Layer[]; height: number; fits: boolean }

function placeBlock(m: Measure, b: Block, scale: number, y: number, family: string): Placed {
  const size = Math.max(b.minSize ?? 24, Math.round(b.size * scale));
  const width = b.width ?? W;
  const { lines, fits } = balancedLines(m, b.spans, size, width, b.weight, family);
  const height = lines.length * size * b.lineHeight;
  return { layers: [{ type: "text", x: b.x ?? M, y, w: width, size, weight: b.weight, color: b.color, lineHeight: b.lineHeight, lines, face: family }], height: height + Math.round(b.after * scale), fits };
}

function placeAll(m: Measure, parts: ReturnType<typeof slideBlocks>, scale: number, family: string): Placed {
  const layers: Layer[] = []; let y = 0; let fits = true;
  for (const part of parts) {
    if (Array.isArray(part)) {
      for (const row of part) {
        const text = placeBlock(m, row.text, scale, y, family);
        if (row.lead) { const lead = placeBlock(m, { ...row.lead, size: row.text.size }, scale, y, family); layers.push(...lead.layers); fits &&= lead.fits; }
        layers.push(...text.layers); fits &&= text.fits;
        y += text.height + Math.round(row.after * scale);
      }
    } else if ("stack" in part) {
      for (const b of part.stack) { const p = placeBlock(m, b, scale, y, family); layers.push(...p.layers); fits &&= p.fits; y += p.height; }
    } else {
      const p = placeBlock(m, part, scale, y, family); layers.push(...p.layers); fits &&= p.fits; y += p.height;
    }
  }
  return { layers, height: y, fits };
}

/** The layers moved down by dy. */
function shift(layers: Layer[], dy: number): Layer[] {
  return layers.map((l) => (l.type === "text" ? { ...l, y: Math.round(l.y + dy) } : l));
}

export interface CardSite { name: string; domain: string | null }

/** One spec per slide, in order. */
export function cardSpecs(m: Measure, slides: Slide[], kind: CardKind, site: CardSite, brand: Brand | null | undefined): Spec[] {
  const p = palette(brand);
  const family = fontFamily(brand);
  return slides.map((s, i) => {
    const parts = slideBlocks(m, s, kind, p, family);
    // As large as fits: smaller in steps until the words fit the space and no word is wider than its line.
    // The domain pill under the last slide's words takes its share of the space first.
    const room = BOTTOM - TOP - (s.kind === "end" && site.domain ? PILL_H : 0);
    let placed = placeAll(m, parts, 1, family);
    for (let scale = 0.92; scale >= 0.5 && (placed.height > room || !placed.fits); scale -= 0.08) placed = placeAll(m, parts, scale, family);
    const free = room - placed.height;
    // Set a little above the middle of the space, where the eye lands first.
    const top = TOP + Math.max(0, free * 0.42);
    const layers: Layer[] = [
      { type: "background", color: p.background },
      { type: "panel", x: 0, y: 0, w: 14, h: SIZE, radius: 0, fill: p.edge },
      { type: "text", x: M, y: M, w: W, size: 26, weight: 600, color: p.accent, letterSpacing: 4, face: family, lines: [[{ text: s.kicker.toUpperCase() }]] },
      ...shift(placed.layers, top),
    ];
    if (s.kind === "end" && site.domain) {
      const size = 36;
      const pill = Math.min(W, Math.round(m.advance(site.domain, size, 600, family) + 120));
      const y = Math.round(top + placed.height);
      layers.push(
        { type: "panel", x: M, y, w: pill, h: PILL_H, radius: PILL_H / 2, fill: p.accent },
        { type: "text", x: M, y: y + 28, w: pill, size, weight: 600, color: p.onAccent, align: "center", face: family, lines: [[{ text: site.domain }]] },
      );
    }
    layers.push(
      { type: "line", x1: M, y1: FOOTER_LINE, x2: SIZE - M, y2: FOOTER_LINE, color: p.text, opacity: 0.15, width: 2 },
      { type: "text", x: M, y: FOOTER_TEXT, w: W * 0.7, size: 30, weight: 600, color: p.text, face: family, lines: [[{ text: site.name }]] },
    );
    if (kind === "carousel") {
      const page = `${i + 1} / ${slides.length}${i === 0 ? "  →" : ""}`;
      layers.push({ type: "text", x: M, y: FOOTER_TEXT, w: W, size: 30, weight: 400, color: p.soft, align: "right", face: family, lines: [[{ text: page }]] });
    }
    return { width: SIZE, height: SIZE, layers };
  });
}
