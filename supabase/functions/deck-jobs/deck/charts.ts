// supabase/functions/deck-jobs/deck/charts.ts
//
// A deck's charts as SVG, rendered to PNG at 2x by the job (_shared/render/resvg.ts). They sit on the template's white
// card: Deep Space text, the department's color for the brand or for this period, Moon Mist for the others or the
// period before, every bar with its figure beside it so no reading rests on color. Each fills the card's 496 x 176
// points, so no text is ever scaled below the template's 8pt.

import type { Frame } from "./layout.ts";
import type { Chart, Measure } from "./builder.ts";

/** The template's department colors and neutrals. */
export const ACCENT: Record<Frame, string> = { strategy: "#FFE43D", organic: "#3BD4FF" };
export const OTHERS = "#99BFC7";
const INK = "#12121B";
const EDGE = 'stroke="#12121B" stroke-opacity="0.35" stroke-width="1"';
const S = 2, W = 496, H = 176;

const esc = (s: string) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** "1.2K", "34", "5.4": a deck's figures, short. */
export function short(v: number): string {
  if (!Number.isFinite(v)) return "0";
  if (Math.abs(v) >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (Math.abs(v) >= 10_000) return `${(v / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return (Math.round(v * 10) / 10).toLocaleString("en-US", { maximumFractionDigits: Math.abs(v) < 100 ? 1 : 0 });
}

const word = (x: number, y: number, text: string, o: { size?: number; weight?: number; anchor?: string } = {}) =>
  `<text x="${(x * S).toFixed(1)}" y="${(y * S).toFixed(1)}"${o.anchor ? ` text-anchor="${o.anchor}"` : ""} font-family="Geist" font-weight="${o.weight ?? 400}" font-size="${(o.size ?? 9) * S}" fill="${INK}">${esc(text)}</text>`;
const bar = (x: number, y: number, w: number, h: number, fill: string) =>
  (w > 0 && h > 0 ? `<rect x="${(x * S).toFixed(1)}" y="${(y * S).toFixed(1)}" width="${(w * S).toFixed(1)}" height="${(h * S).toFixed(1)}" rx="${2 * S}" fill="${fill}" ${EDGE}/>` : "");
const done = (parts: string[]): Chart => ({ svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${W * S}" height="${H * S}" viewBox="0 0 ${W * S} ${H * S}">${parts.join("")}</svg>`, width: W * S });
const cut = (measure: Measure, text: string, size: number, width: number): string => {
  if (measure(text, size, "Medium") <= width) return text;
  let t = text;
  while (t.length > 1 && measure(`${t}…`, size, "Medium") > width) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
};
const key = (x: number, items: Array<[string, string]>) => {
  let at = x;
  return items.map(([name, fill]) => { const s = `${bar(at, 1, 8, 8, fill)}${word(at + 12, 8.5, name, { size: 8 })}`; at += 22 + name.length * 4.6; return s; }).join("");
};

export interface RankedRow { name: string; value: number; brand: boolean }
export interface Ranked { title: string; rows: RankedRow[]; show?: (v: number) => string }
/** The rows a panel has room for. */
export const RANKED_ROWS = 7;

/** The rows shown: high to low, and the brand always among them. */
export function rankedRows(rows: RankedRow[]): RankedRow[] {
  const sorted = [...rows].sort((a, b) => b.value - a.value);
  const top = sorted.slice(0, RANKED_ROWS);
  const brand = sorted.find((r) => r.brand);
  return brand && !top.includes(brand) ? [...top.slice(0, RANKED_ROWS - 1), brand] : top;
}

/** One or two measures side by side, the brand in the department's color. Null when there is nothing to draw. */
export function rankedChart(frame: Frame, panels: Ranked[], measure: Measure): Chart | null {
  const shown = panels.filter((p) => p.rows.some((r) => r.value > 0)).slice(0, 2);
  if (!shown.length) return null;
  const gap = 24, w = (W - gap * (shown.length - 1)) / shown.length;
  const valueW = 40;
  // Room for the longest name shown, so a brand's name is cut only when it would leave no room for the bars.
  const longest = Math.max(...shown.flatMap((p) => rankedRows(p.rows).map((r) => measure(r.name, 9, "Medium"))));
  const nameW = Math.min(Math.max(longest + 8, 60), shown.length > 1 ? 124 : 220);
  const parts: string[] = [];
  shown.forEach((p, k) => {
    const x = k * (w + gap), list = rankedRows(p.rows), max = Math.max(...list.map((r) => r.value));
    const show = p.show ?? short;
    parts.push(word(x, 12, p.title, { size: 10, weight: 500 }));
    list.forEach((r, i) => {
      const y = 24 + i * 21.5, bw = Math.max((r.value / max) * (w - nameW - valueW), r.value > 0 ? 2 : 0);
      parts.push(word(x, y + 9.5, cut(measure, r.name, 9, nameW - 6), { weight: r.brand ? 500 : 400 }), bar(x + nameW, y, bw, 12, r.brand ? ACCENT[frame] : OTHERS), word(x + nameW + bw + 5, y + 9.5, show(r.value), { weight: r.brand ? 500 : 400 }));
    });
  });
  return done(parts);
}

export interface PeriodRow { name: string; current: number; previous: number | null }
/** This period against the one before, each measure on its own scale. */
export function periodChart(frame: Frame, all: PeriodRow[]): Chart | null {
  const rows = all.filter((r) => r.current > 0 || (r.previous ?? 0) > 0).slice(0, RANKED_ROWS);
  if (!rows.length) return null;
  const nameW = 96, valueW = 48;
  const parts = [key(nameW, [["This period", ACCENT[frame]], ["Previous period", OTHERS]])];
  rows.forEach((r, i) => {
    const y = 18 + i * 22.5, max = Math.max(r.current, r.previous ?? 0), len = (v: number) => Math.max((v / max) * (W - nameW - valueW), v > 0 ? 2 : 0);
    parts.push(word(0, y + 11.5, r.name, { weight: 500 }), bar(nameW, y, len(r.current), 8, ACCENT[frame]), word(nameW + len(r.current) + 5, y + 7, short(r.current), { size: 8, weight: 500 }));
    if (r.previous !== null) parts.push(bar(nameW, y + 9.5, len(r.previous), 8, OTHERS), word(nameW + len(r.previous) + 5, y + 16.5, short(r.previous), { size: 8 }));
  });
  return done(parts);
}

/** A name in lines that fit a width, broken between words, never cut. */
function wrap(measure: Measure, text: string, size: number, width: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (const w of String(text).split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${w}` : w;
    if (!cur || measure(next, size, "Medium") <= width) cur = next;
    else { out.push(cur); cur = w; }
  }
  return cur ? [...out, cur] : out;
}

/** The pillar mix: each pillar's share of posts over the last 8 weeks against its planned share, scaled to the largest. */
export function mixChart(frame: Frame, pillars: Array<{ name: string; current: number | null; planned: number }>, measure: Measure): Chart | null {
  if (!pillars.length) return null;
  const col = W / pillars.length, barW = Math.min(30, col / 3);
  const labels = pillars.map((p) => wrap(measure, p.name, 9, col - 10));
  const names = Math.max(1, ...labels.map((l) => l.length)) * 11.5;
  const before = pillars.some((p) => p.current !== null);
  const top = before ? 32 : 16, base = H - names - 6;
  const max = Math.max(1, ...pillars.map((p) => Math.max(p.planned, p.current ?? 0)));
  const parts = before ? [key(0, [["Last 8 weeks", OTHERS], ["Planned", ACCENT[frame]]])] : [];
  pillars.forEach((p, i) => {
    const cx = i * col + col / 2;
    const one = (v: number, x: number, fill: string) => { const h = ((base - top) * v) / max; parts.push(bar(x, base - h, barW, h, fill), word(x + barW / 2, base - h - 4, `${v}%`, { anchor: "middle" })); };
    if (p.current !== null) one(p.current, cx - barW - 2, OTHERS);
    one(p.planned, p.current !== null ? cx + 2 : cx - barW / 2, ACCENT[frame]);
    labels[i].forEach((l, k) => parts.push(word(cx, base + 12 + k * 11.5, l, { anchor: "middle", weight: 500 })));
  });
  return done(parts);
}
