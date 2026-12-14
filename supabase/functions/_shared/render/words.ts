// Styled text cut into words and wrapped into lines. One place for the rule, used by the renderer (layers.ts) and
// the Satellite cards (satellite/cards/layout.ts).
//
// A line of styled text arrives as spans: "Grow your ", "brand" (bold), ", today". Where one span ends and the next
// begins, the text may have a space ("your brand") or not ("brand,"). That is read from the text as written and kept
// on each word as `glued`, so a space is drawn only where the text has one (P46-01 "Grow yourbrandtoday", the Satellite
// pilot's "one story , not five"), and a glued word is never parted from the word before it at a line break.
import type { Span, Weight } from './layers.ts';

/** A word of a styled line. glued: the text has no space before it (the comma after a highlighted word). */
export type Word = Span & { glued?: boolean };

/** What wrapping needs from the fonts: the width of a text and the text with what a face cannot draw taken out. */
export interface WordMeasure {
  advance(text: string, size: number, weight: number, family?: string): number;
  drawable(text: string, weight: number, family?: string): string;
}

/** The words of the spans, each marked glued when the text has no space between it and the word before. */
export function spanWords(m: WordMeasure, spans: Span[], base: Weight, family?: string): Word[] {
  const words: Word[] = [];
  // Whether the text so far ends in a space. Read from the text as written: drawable() trims when it drops an emoji.
  let spaced = true;
  for (const s of spans) {
    const parts = m.drawable(s.text, s.weight ?? base, s.face || family).split(/\s+/).filter(Boolean);
    const glued = words.length > 0 && !spaced && !/^\s/.test(s.text);
    parts.forEach((text, i) => words.push(i === 0 && glued ? { ...s, text, glued: true } : { ...s, text }));
    // A span with nothing drawable (an emoji the face lacks) stands where a space would: never glue across it.
    spaced = parts.length ? /\s$/.test(s.text) : spaced || s.text.length > 0;
  }
  return words;
}

/** The width of words set on one line: a space before each word that is not glued. */
export function wordsWidth(m: WordMeasure, words: Word[], size: number, base: Weight, family?: string): number {
  const space = m.advance(' ', size, base, family);
  return words.reduce((sum, w, i) => sum + (i && !w.glued ? space : 0) + m.advance(w.text, size, w.weight ?? base, w.face || family), 0);
}

/** Words wrapped into lines no wider than width; a glued word moves to the next line with the word before it. */
export function wrapWords(m: WordMeasure, words: Word[], size: number, width: number, base: Weight, family?: string): Word[][] {
  const units: Word[][] = [];
  for (const w of words) if (w.glued && units.length) units[units.length - 1].push(w); else units.push([w]);
  const space = m.advance(' ', size, base, family);
  const lines: Word[][] = []; let line: Word[] = []; let used = 0;
  for (const unit of units) {
    const adv = wordsWidth(m, unit, size, base, family);
    if (line.length && used + space + adv > width) { lines.push(line); line = []; used = 0; }
    used += (line.length ? space : 0) + adv;
    line.push(...unit);
  }
  if (line.length) lines.push(line);
  return lines;
}

/**
 * One line's words as spans: words of one style joined, with a space unless glued. Where the style changes the next
 * span carries gap when the text has a space there, and the renderer draws it (layers.ts composeLayers).
 */
export function joinWords(words: Word[]): Span[] {
  return words.reduce<Span[]>((acc, { glued, gap: _gap, ...w }) => {
    const last = acc[acc.length - 1];
    if (last && last.weight === w.weight && last.color === w.color && last.face === w.face) last.text += (glued ? '' : ' ') + w.text;
    else acc.push(last && !glued ? { ...w, gap: true } : { ...w });
    return acc;
  }, []);
}
