// supabase/functions/deck-jobs/deck/builder.ts
//
// How a deck is planned, whatever it is about: a cover, a department cover, rows of cards or numbers, charts, the
// close. Every text is measured with Geist's own metrics against the box it lands in: cards that do not fit side by
// side go over more slides of wider cards, and a text no card can hold is split over cards, at a sentence where it can
// be. Nothing is cut and nothing is set in a smaller font.

import { cardBoxes, COVER, HEADER, MAX_CARDS, SECTION_LINE, textLines, textWidth, type Frame, type TextBox, type Weight } from "./layout.ts";
import type { DeckPlan, PlannedSlide } from "./fill.ts";

/** Width in points of a text at a size and Geist weight. */
export type Measure = (text: string, size: number, weight: Weight) => number;
export interface Card { label: string; body: string; link?: string | null }
export interface Stat { label: string; value: string; note: string }
export interface Chart { svg: string; width: number }

/** Lines a text takes at a width: its own line breaks and the wrap. */
export function linesOf(measure: Measure, text: string, size: number, weight: Weight, width: number): number {
  let total = 0;
  for (const para of String(text).split("\n")) {
    let n = 1, cur = "";
    for (const word of para.split(" ")) {
      const next = cur ? `${cur} ${word}` : word;
      if (!cur || measure(next, size, weight) <= width) cur = next;
      else { n++; cur = word; }
      // A word wider than the box (a long address) breaks inside itself.
      if (cur === word) n += Math.max(0, Math.ceil(measure(word, size, weight) / width) - 1);
    }
    total += n;
  }
  return total;
}
export const fitsBox = (measure: Measure, text: string, b: TextBox) => linesOf(measure, text, b.size, b.weight, textWidth(b)) <= textLines(b);

/** The widest card a row of more than one has: what a split text is made to fit. */
const HALF = cardBoxes(2, 0);

/** A text in as few parts as fit a box, broken between lines, else sentences, else words. */
export function splitText(measure: Measure, text: string, b: TextBox): string[] {
  if (fitsBox(measure, text, b)) return [text];
  const atoms = text.split("\n").flatMap((line, i) => {
    return line.split(/(?<=[.!?])\s+/).map((s, j) => ({ sep: j ? " " : i ? "\n" : "", text: s }));
  });
  const parts: string[] = [];
  let cur = "";
  const add = (sep: string, piece: string): boolean => {
    const next = cur ? `${cur}${sep || " "}${piece}` : piece;
    if (!fitsBox(measure, next, b)) return false;
    cur = next;
    return true;
  };
  const flush = () => { if (cur.trim()) parts.push(cur.trim()); cur = ""; };
  for (const a of atoms) {
    if (add(a.sep, a.text)) continue;
    flush();
    if (add("", a.text)) continue;
    for (const word of a.text.split(" ")) if (!add(" ", word)) { flush(); cur = word; }
  }
  flush();
  return parts;
}

/** A card any row of two can hold: a title over two lines moves into the text, a text too long becomes more cards. */
function heldCards(measure: Measure, c: Card): Card[] {
  let label = c.label.trim(), body = c.body.trim();
  // Room for " (2 of 3)" is kept, so a split card's title still fits.
  const roomy = (t: string) => fitsBox(measure, `${t} (0 of 0)`, HALF.label);
  if (!roomy(label)) {
    body = [label, body].filter(Boolean).join("\n\n");
    const words = label.split(" ");
    while (words.length > 1 && !roomy(`${words.join(" ")}...`)) words.pop();
    label = `${words.join(" ").replace(/[,;:.]+$/, "")}...`;
  }
  const parts = splitText(measure, body, HALF.body);
  return parts.map((p, i) => ({ label: parts.length > 1 ? `${label} (${i + 1} of ${parts.length})` : label, body: p, link: c.link ?? null }));
}

const evenly = <T>(xs: T[], per: number): T[][] => {
  const size = Math.ceil(xs.length / Math.ceil(xs.length / per));
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size));
  return out;
};

/** Cards over as few slides as fit: all on one when they fit, else evenly over more, wider cards. */
export function rows(measure: Measure, cards: Card[], max: number = MAX_CARDS): Card[][] {
  const held = cards.filter((c) => c.label.trim() || c.body.trim()).flatMap((c) => heldCards(measure, c));
  if (!held.length) return [];
  for (let per = Math.min(held.length, max); per >= 2; per--) {
    const chunks = evenly(held, per);
    if (chunks.every((row) => row.every((c, i) => { const b = cardBoxes(row.length, i); return fitsBox(measure, c.label, b.label) && fitsBox(measure, c.body, b.body); }))) return chunks;
  }
  return evenly(held, Math.min(2, max));
}

export interface DeckBuilder {
  cover(client: string, kind: string, line: string): void;
  section(line: string): void;
  cards(title: string, intro: string, cards: Card[], opts?: { max?: number }): void;
  stats(title: string, intro: string, stats: Stat[]): void;
  chart(title: string, intro: string, name: string, chart: Chart | null): void;
  close(line?: string): void;
  plan(): DeckPlan;
}

export function deckBuilder(frame: Frame, measure: Measure): DeckBuilder {
  const slides: PlannedSlide[] = [];
  const charts: DeckPlan["charts"] = {};
  const over: string[] = [];
  const check = (what: string, text: string, b: TextBox) => { if (text && !fitsBox(measure, text, b)) over.push(`${what}: ${text.slice(0, 80)}`); };
  const header = (title: string, intro: string) => { check("Title", title, HEADER.title); check("Intro", intro, HEADER.intro); return { title, intro }; };
  return {
    cover(client, kind, line) {
      const full = `${client} | ${kind}`;
      const one = (t: string) => linesOf(measure, t, COVER.title.size, "Bold", textWidth(COVER.title)) <= 1;
      const text = one(full) ? { title: full, line } : { title: client, line: `${kind} · ${line}` };
      check("Cover", text.title, COVER.title2);
      check("Cover line", text.line, COVER.line);
      slides.push({ archetype: one(text.title) ? "cover-1" : "cover-2", text, images: {} });
    },
    section(line) {
      check("Section", line, SECTION_LINE);
      slides.push({ archetype: `section-${frame}`, text: { line }, images: {} });
    },
    cards(title, intro, cards, opts = {}) {
      for (const row of rows(measure, cards, opts.max)) {
        const text: Record<string, string> = header(title, intro);
        const links: Record<string, string> = {};
        row.forEach((c, i) => {
          const b = cardBoxes(row.length, i);
          check(title, c.label, b.label); check(title, c.body, b.body);
          text[`c${i + 1}_label`] = c.label; text[`c${i + 1}_body`] = c.body;
          if (c.link) links[`c${i + 1}_label`] = c.link;
        });
        slides.push({ archetype: `${frame}-cards-${row.length}`, text, images: {}, ...(Object.keys(links).length ? { links } : {}) });
      }
    },
    stats(title, intro, stats) {
      if (!stats.length) return;
      for (const row of evenly(stats, MAX_CARDS)) {
        const text: Record<string, string> = header(title, intro);
        row.forEach((s, i) => {
          const b = cardBoxes(row.length, i);
          check(title, s.label, b.label); check(title, s.value, b.value); check(title, s.note, b.note);
          text[`c${i + 1}_label`] = s.label; text[`c${i + 1}_value`] = s.value; text[`c${i + 1}_note`] = s.note;
        });
        slides.push({ archetype: `${frame}-stats-${row.length}`, text, images: {} });
      }
    },
    chart(title, intro, name, chart) {
      if (!chart) return;
      charts[name] = chart;
      slides.push({ archetype: `${frame}-chart`, text: header(title, intro), images: { chart: name } });
    },
    close(line = "Thank you") {
      slides.push({ archetype: "close", text: { line }, images: {} });
    },
    plan: () => ({ slides, charts, over }),
  };
}

/** A list with one item on a line, as the template sets it (no bullet characters). */
export const lines = (xs: Array<string | null | undefined | false>) => xs.filter(Boolean).join("\n");
/** Paragraphs with a clear line between them. */
export const paras = (xs: Array<string | null | undefined | false>) => xs.filter(Boolean).join("\n\n");
