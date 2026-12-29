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

/** "1 post", "2 posts", "12.4K impressions": a figure (written as `shown` when given) with its word. */
export const counted = (n: number, word: string, shown: string = n.toLocaleString("en-US")): string => `${shown} ${word}${n === 1 ? "" : "s"}`;

const plain = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Whether every sentence of a text is already one of the points beside it. */
export function repeats(text: string, among: string[]): boolean {
  const said = new Set(among.flatMap((p) => p.split(/(?<=[.!?])\s+/)).map(plain));
  const sentences = text.split(/(?<=[.!?])\s+/).map(plain).filter(Boolean);
  return sentences.length > 0 && sentences.every((s) => said.has(s));
}

/** The opening of a post, on one line, in quotes. */
export function quoted(text: unknown, max = 180): string {
  const t = String(text ?? "").replace(/\s+/g, " ").trim();
  if (!t) return "";
  if (t.length <= max) return `"${t}"`;
  const cut = t.slice(0, max);
  return `"${cut.slice(0, cut.lastIndexOf(" ") > max / 2 ? cut.lastIndexOf(" ") : max).replace(/[\s,.;:]+$/, "")}..."`;
}

/** The zone a report's posting hours were counted in, as its page names it (src/lib/display.ts timeZoneName); UTC when it stored none. */
export function zoneWords(zone: unknown): string {
  if (typeof zone !== "string" || !zone || zone === "UTC") return "UTC";
  try {
    const part = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longGeneric" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value;
    if (part && !/^GMT/.test(part)) return part;
  } catch { /* A zone this runtime does not know is named by its city. */ }
  return zone.split("/").pop()!.replace(/_/g, " ");
}
