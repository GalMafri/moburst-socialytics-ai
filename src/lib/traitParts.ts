// A learned trait ("Opening", "Length", "Structure", a graphic style field) as
// parts a tile can show at a glance instead of one paragraph (6 Dec 2026, owner:
// "this page is just a wall of text"): the examples it quotes as chips, a range
// it gives ("60 to 150 words") as one figure, and the rest as short points.
// Nothing is dropped: every word not shown as a chip or the figure stays in a point.
import { splitSentences } from "@/lib/prose";

export interface TraitParts {
  /** The quoted examples, in order, without their quote marks. */
  examples: string[];
  /** A range the trait gives, as "60–150 words"; null when it gives none. */
  figure: string | null;
  /** What is left, one sentence each. */
  points: string[];
}

// A quote opens after the start, a space, "(" or ","; closes before a space, ",", ")", "." or ";". So "person's" is no quote.
const QUOTED = /(?<=^|[\s(,])['‘"“]([^'’"”\n]{2,80}?)['’"”](?=[\s,).;]|$)/g;
const RANGE = /(\d+(?:\.\d+)?)\s*(?:to|-|–)\s*(\d+(?:\.\d+)?)\s+(words|sentences|characters|paragraphs|lines|hashtags|posts|emojis)\b/gi;
const UNIT_ORDER = ["words", "characters", "sentences", "paragraphs", "lines", "hashtags", "emojis", "posts"];

export function traitParts(text: string): TraitParts {
  let rest = String(text ?? "").replace(/\s+/g, " ").trim();
  const examples = [...rest.matchAll(QUOTED)].map((m) => m[1].trim()).filter(Boolean);
  if (examples.length) {
    rest = rest.replace(QUOTED, "");
    // A bracket left holding only the commas between the quotes goes; one with words keeps them.
    rest = rest.replace(/\s*\((?:[\s,;]|or|and)*\)/g, "").replace(/\(\s*[,;]\s*/g, "(").replace(/\s*[,;]\s*\)/g, ")");
  }

  const ranges = [...rest.matchAll(RANGE)];
  let figure: string | null = null;
  if (ranges.length) {
    const pick = [...ranges].sort((a, b) => UNIT_ORDER.indexOf(a[3].toLowerCase()) - UNIT_ORDER.indexOf(b[3].toLowerCase()))[0];
    figure = `${pick[1]}–${pick[2]} ${pick[3].toLowerCase()}`;
    // The figure's own words go when they sat in brackets ("(roughly 60 to 150 words)"); in a sentence they stay.
    const bracket = new RegExp(`\\s*\\((?:about|roughly|around|approximately)?\\s*${pick[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\)`, "i");
    rest = rest.replace(bracket, "");
  }

  rest = rest.replace(/\s+([.,;)])/g, "$1").replace(/\s{2,}/g, " ").trim();
  const points = rest ? splitSentences(rest).map((s) => s.trim()).filter((s) => s && !/^[.,;]+$/.test(s)) : [];
  return { examples, figure, points };
}
