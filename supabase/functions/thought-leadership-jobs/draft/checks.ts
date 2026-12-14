// Word 5-gram overlap and unbacked figures in a draft; no model call.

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

export function overlap(a: string, b: string, n = GRAM): number {
  const ga = grams(a, n);
  if (!ga.size) return 0;
  const gb = grams(b, n);
  let hit = 0;
  for (const g of ga) if (gb.has(g)) hit++;
  return hit / ga.size;
}

export function maxOverlap(draft: string, docs: string[]): number {
  return maxOverlapOf(draft, docs).score;
}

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

// A bare number right after an acronym (ISO 27001, NIST 800-53) or hyphened to a word (COVID-19), and the
// numbers chained to it, is part of a name, not a figure. QA 2 Dec 2026, T2-03: they were sent back for a paid rewrite.
const NAME_BEFORE = /(?:\p{Lu}{2,}[ -]|\p{L}-)(?:\d+[-.])*$/u;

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
      if (NAME_BEFORE.test(s.slice(Math.max(0, (m.index ?? 0) - 40), m.index ?? 0))) continue;
    }
    const figure = `${cur}${String(Number(intPart))}${dec ? `.${dec}` : ""}${mult}${pct}`;
    if (seen.has(figure)) continue;
    seen.add(figure);
    out.push(figure);
  }
  return out;
}

export function unbackedFigures(draft: string, quotes: string[]): string[] {
  const backed = new Set(figuresOf(quotes.join("\n")));
  return figuresOf(draft).filter((f) => !backed.has(f));
}

/** A shared run of this many words or more is a lifted line, however small a part of the draft it is. */
export const LIFT_WORDS = 6;

/**
 * The runs of LIFT_WORDS or more words a draft shares with a document, each the longest run, in the draft's order.
 * Hashtags and link addresses are left out: a person's own hashtags may come back. 3 Dec 2026: every Jonathan Wolf
 * draft closed on his own line, under the overlap limit.
 */
export function liftedRuns(draft: string, doc: string, n = LIFT_WORDS): string[] {
  const a = words(withoutAddresses(draft));
  const b = words(withoutAddresses(doc));
  if (a.length < n || b.length < n) return [];
  const theirs = new Set<string>();
  for (let i = 0; i + n <= b.length; i++) theirs.add(b.slice(i, i + n).join(" "));
  const hit = (i: number) => i + n <= a.length && theirs.has(a.slice(i, i + n).join(" "));
  const out: string[] = [];
  for (let i = 0; i + n <= a.length; i++) {
    if (!hit(i)) continue;
    let j = i;
    while (hit(j + 1)) j++;
    const run = a.slice(i, j + n).join(" ");
    if (!out.includes(run)) out.push(run);
    i = j + n - 1;
  }
  return out;
}

/** Short forms that end in a full stop and may be followed by a small letter. */
const SHORT_FORMS = new Set([
  "e.g", "i.e", "vs", "etc", "approx", "incl", "cf", "al", "no", "nos", "st", "mr", "mrs", "ms", "dr", "jr", "sr", "inc", "co", "ltd", "corp",
  "dept", "est", "fig", "figs", "p", "pp", "vol", "ca", "op", "ed", "eds", "min", "max", "avg", "jan", "feb", "mar", "apr", "jun", "jul", "aug",
  "sep", "sept", "oct", "nov", "dec", "mon", "tue", "wed", "thu", "fri", "sat", "sun",
]);

/**
 * Full stops followed by a word in small letters ("which is. kind of the whole point"), each shown with the word on
 * either side. A short form ("e.g. this", "U.S. homes"), an ellipsis and a mixed-case name ("iPhone") are left alone.
 * 14 Dec 2026: a Moburst draft for Neria passed every check with "which is. kind of the whole point??"; none of her
 * 14 posts starts a sentence in small letters, so the model's slip read as hers.
 */
export function strayPeriods(text: string): string[] {
  const out: string[] = [];
  const re = /(\S+)\.[ \t]+([^\s]+)/g;
  for (const line of text.split("\n")) {
    re.lastIndex = 0;
    for (let m = re.exec(line); m; m = re.exec(line)) {
      const [, before, after] = m;
      re.lastIndex = m.index + m[0].length - after.length;
      if (before.endsWith(".") || before.includes(".")) continue;
      const short = before.replace(/^[("'“‘]+/, "").toLowerCase();
      if (SHORT_FORMS.has(short)) continue;
      if (!/^[a-z][a-z'’-]*[,;:!?.)"”’]*$/.test(after)) continue;
      const shown = `${before}. ${after.replace(/[,;:!?.)"”’]+$/, "")}`;
      if (!out.includes(shown)) out.push(shown);
    }
  }
  return out;
}
