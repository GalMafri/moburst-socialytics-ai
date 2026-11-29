// supabase/functions/thought-leadership/draft/checks.ts
//
// The checks a draft passes in code before it is shown (spec:
// docs/superpowers/specs/2026-11-29-thought-leadership-design.md, section
// 8.6). Pure: no network, no database.
//
//   overlap         the share of a text's word 5-grams found in another text,
//                   both normalised as proof pages are (proof/normalise.ts).
//                   1 for the same text, 0 for unrelated text or a text of
//                   fewer than five words.
//   maxOverlap      the highest overlap of a draft against each document.
//   OVERLAP_LIMIT   above it, a draft is rewritten once.
//   figuresOf       every percentage, amount, multiple ("3x") and number of
//                   10 or more in a text, normalised ("40 percent" is "40%",
//                   "$1.2 million" is "$1.2m", "1,200" is "1200"), in order,
//                   each once. Years (1900 to 2100) and counts under 10 are
//                   not figures; ordinals ("10th"), numbers inside words
//                   ("B2B", "#AI2026") and link addresses are left out.
//   unbackedFigures the draft's figures that no quote states.

import { normalise } from "../proof/normalise.ts";

export const OVERLAP_LIMIT = 0.2;
export const GRAM = 5;

const words = (s: string) => normalise(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

function grams(s: string, n: number): Set<string> {
  const w = words(s);
  const out = new Set<string>();
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(" "));
  return out;
}

/** The share of `a`'s word n-grams that are also in `b`. */
export function overlap(a: string, b: string, n = GRAM): number {
  const ga = grams(a, n);
  if (!ga.size) return 0;
  const gb = grams(b, n);
  let hit = 0;
  for (const g of ga) if (gb.has(g)) hit++;
  return hit / ga.size;
}

/** The highest overlap of the draft against each document; 0 with none. */
export function maxOverlap(draft: string, docs: string[]): number {
  return maxOverlapOf(draft, docs).score;
}

/** maxOverlap, with the index of the document it was found against (-1 with none). */
export function maxOverlapOf(draft: string, docs: string[]): { score: number; index: number } {
  const ga = grams(draft, GRAM);
  let best = { score: 0, index: -1 };
  if (!ga.size) return best;
  docs.forEach((d, index) => {
    const gb = grams(d, GRAM);
    let hit = 0;
    for (const g of ga) if (gb.has(g)) hit++;
    const score = hit / ga.size;
    if (score > best.score) best = { score, index };
  });
  return best;
}

// ── Figures ─────────────────────────────────────────────────────────────────

const CURRENCY: Record<string, string> = { "$": "$", usd: "$", dollar: "$", dollars: "$", "€": "€", eur: "€", euro: "€", euros: "€", "£": "£", gbp: "£", "¥": "¥", "₪": "₪", ils: "₪", nis: "₪" };
const MULTIPLIER: Record<string, string> = { k: "k", thousand: "k", m: "m", mm: "m", million: "m", b: "b", bn: "b", billion: "b", t: "t", trillion: "t", x: "x" };

const FIGURE = new RegExp(
  [
    String.raw`(?<![\p{L}\p{N}_#@/.,])`,
    String.raw`(?:(?<cur>[$€£¥₪]|(?:usd|eur|gbp|ils|nis)\s)\s?)?`,
    String.raw`(?<num>\d{1,3}(?:,\d{3})+|\d+)(?:\.(?<dec>\d+))?`,
    String.raw`(?:\s?(?<mult>thousand|million|billion|trillion|mm|bn|k|m|b|t|x)(?![\p{L}\p{N}]))?`,
    String.raw`(?:\s?(?<pct>%|percent(?![\p{L}])|per cent(?![\p{L}])|percentage points?(?![\p{L}])|pp(?![\p{L}])))?`,
    String.raw`(?:\s(?<cur2>usd|eur|gbp|dollars?|euros?)(?![\p{L}]))?`,
  ].join(""),
  "giu",
);

/** Link addresses (Markdown and bare) and hashtags, which hold numbers that are not figures. */
function withoutAddresses(text: string): string {
  return String(text ?? "")
    .replace(/\]\([^)]*\)/g, "] ")
    .replace(/\bhttps?:\/\/\S+/gi, " ")
    .replace(/(^|\s)#[\p{L}\p{N}_]+/gu, "$1 ");
}

export function figuresOf(text: string): string[] {
  const s = withoutAddresses(text);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const m of s.matchAll(FIGURE)) {
    const g = m.groups ?? {};
    const end = (m.index ?? 0) + m[0].length;
    // A number running into letters or digits ("10th", "5G") is not a figure.
    if (/[\p{L}\p{N}]/u.test(s[end] ?? "")) continue;
    const curKey = (g.cur ?? g.cur2 ?? "").trim().toLowerCase();
    const cur = curKey ? CURRENCY[curKey] ?? "" : "";
    const mult = g.mult ? MULTIPLIER[g.mult.toLowerCase()] ?? "" : "";
    const pctRaw = (g.pct ?? "").toLowerCase();
    const pct = !pctRaw ? "" : pctRaw === "pp" || pctRaw.startsWith("percentage") ? "pp" : "%";
    const intPart = g.num.replace(/,/g, "");
    const dec = (g.dec ?? "").replace(/0+$/, "");
    const value = Number(`${intPart}${dec ? `.${dec}` : ""}`);
    const bare = !cur && !mult && !pct;
    if (bare) {
      if (value < 10) continue;
      const isYear = !g.dec && !g.num.includes(",") && /^\d{4}$/.test(g.num) && value >= 1900 && value <= 2100;
      if (isYear) continue;
    }
    const figure = `${cur}${String(Number(intPart))}${dec ? `.${dec}` : ""}${mult}${pct}`;
    if (seen.has(figure)) continue;
    seen.add(figure);
    out.push(figure);
  }
  return out;
}

/** The draft's figures that none of the quotes states. */
export function unbackedFigures(draft: string, quotes: string[]): string[] {
  const backed = new Set(figuresOf(quotes.join("\n")));
  return figuresOf(draft).filter((f) => !backed.has(f));
}
