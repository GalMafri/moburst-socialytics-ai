// supabase/functions/deck-jobs/decks/words.ts
//
// Words the report decks share.

import { dayWords } from "../../_shared/strategy/sections.ts";
import type { Card } from "../deck/builder.ts";

const day = (v: string | null | undefined) => String(v ?? "").slice(0, 10);

/** "Nov 1 to 30, 2026", "Nov 16 to Dec 15, 2026", or what is known of it. */
export function periodWords(start: string | null | undefined, end: string | null | undefined): string {
  const a = day(start), b = day(end);
  const from = dayWords(a), to = dayWords(b);
  if (!from || !to) return from || to;
  if (a === b) return to;
  if (a.slice(0, 4) !== b.slice(0, 4)) return `${from} to ${to}`;
  if (a.slice(0, 7) !== b.slice(0, 7)) return `${dayWords(a, { year: false })} to ${to}`;
  return `${dayWords(a, { year: false })} to ${Number(b.slice(8))}, ${b.slice(0, 4)}`;
}

/** "Nov 2026". */
export function monthOf(d: string | null | undefined): string {
  const w = dayWords(day(d));
  return w ? `${w.slice(0, 3)} ${day(d).slice(0, 4)}` : "";
}

/** Points as cards: one written as "Cadence trails the category: We posted..." has its own title, any other its number. */
export const points = (xs: string[]): Card[] => xs.map((x) => x.trim()).filter(Boolean).map((text, i) => {
  const m = /^((?:(?![.!?]\s)[^:\n]){3,70}):\s+([\s\S]+)$/.exec(text);
  return m ? { label: m[1].trim(), body: m[2][0].toUpperCase() + m[2].slice(1) } : { label: `${i + 1}`, body: text };
});

/** The opening of a post, on one line, in quotes. */
export function quoted(text: unknown, max = 180): string {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  if (t.length <= max) return `"${t}"`;
  const cut = t.slice(0, max);
  return `"${cut.slice(0, cut.lastIndexOf(" ") > max / 2 ? cut.lastIndexOf(" ") : max).replace(/[\s,.;:]+$/, "")}..."`;
}
