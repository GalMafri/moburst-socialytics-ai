// supabase/functions/deck-jobs/deck/layout.ts
//
// The geometry of "Moburst Decks - Master Template | 2026" (Hagar, 23 Dec 2026), in points on its 720 x 405 page,
// as measured from the master's own slides. template.ts draws the archetype slides from these numbers and builder.ts
// measures every text against them, so a text is chosen to fit the box it lands in and never set in a smaller font.
//
// The template's rules: only the type sizes below; white Geist, centered on inner slides and left on the cover; a card
// row keeps its margins and gaps and fewer cards are wider; no bullet characters, one item per line; charts on a white
// card inside the rounded container; nothing below a row.

/** A department of the template: its section cover and the color of the frame around its slides. */
export type Frame = "strategy" | "organic";
export type Weight = "Light" | "Regular" | "Medium" | "Bold";

export const PAGE = { w: 720, h: 405 } as const;
/** A Google Slides text box keeps this much clear inside each edge. */
export const INSET = { x: 7.2, y: 3.6 } as const;
/** Geist's line at 100% spacing, as a share of the type size: 13.5 points for 10pt at 115%, measured on a finished deck (29 Dec 2026), with a little kept. */
export const LINE = 1.18;
/** The template's type sizes; no other size may be used. */
export const TYPE_SIZES = [30, 22, 18, 12, 11, 10, 9.5, 8] as const;

export interface Box { x: number; y: number; w: number; h: number }
export interface TextBox extends Box { size: number; weight: Weight; align: "START" | "CENTER"; middle?: boolean; spacing?: number }

export const COVER = {
  logo: { x: 50.4, y: 88.9, w: 86.1, h: 42.4 },
  title: { x: 39.9, y: 154.5, w: 404.7, h: 48.9, size: 30, weight: "Bold", align: "START", middle: true, spacing: 80 } as TextBox,
  /** A name over one line: the box grows up toward the logo, so the glow line keeps its place. */
  title2: { x: 39.9, y: 133.4, w: 404.7, h: 70, size: 30, weight: "Bold", align: "START", middle: true, spacing: 80 } as TextBox,
  glow: { x: 25.7, y: 177.3, w: 355.8, h: 61.9 },
  line: { x: 39.9, y: 222.8, w: 312.5, h: 57.4, size: 11, weight: "Light", align: "START", middle: true } as TextBox,
} as const;

/** A department cover's one line, over the artwork. */
export const SECTION_LINE: TextBox = { x: 87.4, y: 261.5, w: 545.3, h: 29.1, size: 12, weight: "Light", align: "CENTER" };
/** The closing slide's one line. */
export const CLOSE_LINE: TextBox = { x: 69.9, y: 119.7, w: 580.3, h: 40, size: 22, weight: "Bold", align: "CENTER" };

export const HEADER = {
  title: { x: 125.5, y: 19.8, w: 468.9, h: 38.6, size: 18, weight: "Regular", align: "CENTER" } as TextBox,
  glow: { x: 283.8, y: 18.5, w: 152.4, h: 79 },
  intro: { x: 155.1, y: 65.4, w: 409.6, h: 48, size: 10, weight: "Light", align: "CENTER" } as TextBox,
} as const;

export const MAX_CARDS = 5;
const ROW = { x: 36.7, w: 645.2, gap: 10.4 } as const;
/** A card alone is not stretched over the whole row. */
const ALONE = 480;
export const CARD = { y: 122.5, h: 180.8, glow: { w: 83.6, h: 25.1, y: 280.8 }, rule: { dx: 12.6, y: 167.2 } } as const;

export const cardWidth = (n: number) => (n === 1 ? ALONE : (ROW.w - (n - 1) * ROW.gap) / n);
export const cardX = (n: number, i: number) => (n === 1 ? (PAGE.w - ALONE) / 2 : ROW.x + i * (cardWidth(n) + ROW.gap));

/** The text boxes inside card i of a row of n. A title may take two lines between the card's edge and its hairline. */
export function cardBoxes(n: number, i: number): { label: TextBox; body: TextBox; value: TextBox; note: TextBox } {
  const x = cardX(n, i), w = cardWidth(n);
  return {
    label: { x: x + 4, y: 126, w: w - 8, h: 40.2, size: 11, weight: "Medium", align: "CENTER", middle: true },
    body: { x, y: 173.6, w, h: 116.5, size: 10, weight: "Light", align: "CENTER" },
    value: { x, y: 176, w, h: 40.2, size: 22, weight: "Bold", align: "CENTER", middle: true },
    note: { x, y: 218, w, h: 66, size: 10, weight: "Light", align: "CENTER" },
  };
}

export const CHART = {
  container: { x: 76.2, y: 114, w: 567.7, h: 232.7 },
  card: { x: 101.8, y: 134.6, w: 516.4, h: 190.1 },
  image: { x: 111.8, y: 141.6, w: 496.4, h: 176.1 },
  glow: { x: 223.6, y: 319, w: 272.9, h: 31 },
} as const;

/** The width and the lines a text has in its box. */
export const textWidth = (b: Box) => b.w - 2 * INSET.x;
export const textLines = (b: TextBox) => Math.floor((b.h - 2 * INSET.y + 0.5) / (b.size * LINE * ((b.spacing ?? 115) / 100)));
