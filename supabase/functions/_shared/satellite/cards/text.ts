// supabase/functions/_shared/satellite/cards/text.ts
//
// The words on a Satellite post's text cards (cards/make.ts). One model call writes them from the post's own copy
// as JSON; the code then checks them: the right slides for the format, short enough to set large, no em dash, and
// every figure on a card written exactly as the post writes it. A card that fails is written once more with the
// problems named; a second failure is thrown, so the post is left without a design and the job tries again later.

export const CARD_TEXT_MODEL = "claude-sonnet-5-5";
export const CARD_TEXT_FEATURE = "satellite.card_text";

export type CardKind = "carousel" | "single";

/** Why a post's cards could not be made, in words for the person or the job that asked. */
export class CardError extends Error {}

export interface Item { lead?: string; text: string }
export type Slide =
  | { kind: "cover"; kicker: string; title: string; emphasis?: string; subtitle?: string; items?: Item[] }
  | { kind: "stat"; kicker: string; figure: string; label: string; detail?: string }
  | { kind: "list"; kicker: string; items: Item[] }
  | { kind: "end"; kicker: string; title: string; subtitle?: string };

/** The most characters a field may have: past them the text cannot be set large enough to read. */
export const LIMITS = { kicker: 24, title: 90, emphasis: 60, subtitle: 110, figure: 10, label: 40, detail: 130, lead: 10, item: 70 } as const;
/** Slides in a carousel, cover and end included. */
export const CAROUSEL_SLIDES = { min: 3, max: 6 } as const;
export const MAX_ITEMS = 3;

/** The post's format read as cards: a carousel or a document is slides; anything else is one card. */
export function cardKind(format: string | null | undefined): CardKind {
  return /carousel|document/i.test(format ?? "") ? "carousel" : "single";
}

export function cardTextPrompt(a: { copy: string; kind: CardKind; site: string; note?: string | null; problems?: string[] }): string {
  const shape = a.kind === "carousel"
    ? `A carousel of ${CAROUSEL_SLIDES.min} to ${CAROUSEL_SLIDES.max} slides. The first is a "cover", the last an "end". Between them use "stat" (one figure, large) and "list" (2 or 3 items) slides, one point per slide, in the order the post makes them.`
    : `One card: a single "cover" slide, with "items" holding the post's 2 or 3 main points.`;
  return [
    `You write the words for social media text cards for ${a.site}. The cards are typographic: words and figures on a plain brand-color background, with no picture.`,
    "",
    "The post the cards go with:",
    "<post>",
    a.copy,
    "</post>",
    "",
    shape,
    "",
    "Slide shapes (JSON):",
    `- {"kind":"cover","kicker":"...","title":"...","emphasis":"...","subtitle":"...","items":[{"lead":"...","text":"..."}]}: title is the hook. emphasis is a word group copied exactly from the title, set in the accent color (optional). subtitle is optional. items only on a single card.`,
    `- {"kind":"stat","kicker":"...","figure":"...","label":"...","detail":"..."}: figure is one number as the post writes it (2.8x, $12.50, 45%). label says what it is. detail is optional context.`,
    `- {"kind":"list","kicker":"...","items":[{"lead":"...","text":"..."}]}: lead is a figure from the post or is left out.`,
    `- items: give every item a lead or none. Leave the leads out when not every item has a figure of its own; the cards number the items then.`,
    `- {"kind":"end","kicker":"...","title":"...","subtitle":"..."}: what the reader finds in the full article.`,
    "",
    "Rules:",
    `- kicker: 1 to 3 words naming the slide (Case study, The result, What drove it, Read more).`,
    `- Lengths at most: kicker ${LIMITS.kicker}, title ${LIMITS.title}, subtitle ${LIMITS.subtitle}, figure ${LIMITS.figure}, label ${LIMITS.label}, detail ${LIMITS.detail}, lead ${LIMITS.lead}, item text ${LIMITS.item} characters.`,
    "- Use only facts in the post. Every number on a card is written exactly as the post writes it: never round, abbreviate ($150K for $150,000) or convert it.",
    "- Plain words, sentence case. No em dashes or en dashes, no hashtags, no emoji, no links.",
    ...(a.note ? ["", `A note from the reviewer for this version: ${a.note}`] : []),
    ...(a.problems?.length ? ["", "Your last answer had these problems. Fix every one:", ...a.problems.map((p) => `- ${p}`)] : []),
    "",
    `Answer with JSON only: {"slides":[...]}`,
  ].join("\n");
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);

function items(v: unknown): Item[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v.map((i) => (typeof i === "string" ? { text: i.trim() } : { lead: str((i as Item)?.lead), text: str((i as Item)?.text) ?? "" }))
    .filter((i) => i.text).map((i) => (i.lead ? i : { text: i.text }));
  return out.length ? out : undefined;
}

/** The slides in an answer, or null when it holds none. Unknown fields are dropped. */
export function parseCardText(text: string): Slide[] | null {
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  let raw: unknown;
  try { raw = JSON.parse(m[0]); } catch { return null; }
  const list = (raw as { slides?: unknown })?.slides;
  if (!Array.isArray(list)) return null;
  const slides: Slide[] = [];
  for (const s of list as Record<string, unknown>[]) {
    const kicker = str(s?.kicker) ?? "";
    if (s?.kind === "cover") slides.push({ kind: "cover", kicker, title: str(s.title) ?? "", ...opt("emphasis", str(s.emphasis)), ...opt("subtitle", str(s.subtitle)), ...opt("items", items(s.items)) });
    else if (s?.kind === "stat") slides.push({ kind: "stat", kicker, figure: str(s.figure) ?? "", label: str(s.label) ?? "", ...opt("detail", str(s.detail)) });
    else if (s?.kind === "list") slides.push({ kind: "list", kicker, items: items(s.items) ?? [] });
    else if (s?.kind === "end") slides.push({ kind: "end", kicker, title: str(s.title) ?? "", ...opt("subtitle", str(s.subtitle)) });
  }
  return slides.length ? slides : null;
}

function opt<K extends string, V>(key: K, v: V | undefined): Partial<Record<K, V>> {
  return v === undefined ? {} : ({ [key]: v } as Record<K, V>);
}

/** Every piece of text a slide shows. */
function texts(s: Slide): string[] {
  const its = (xs?: Item[]) => (xs ?? []).flatMap((i) => [i.lead ?? "", i.text]);
  if (s.kind === "cover") return [s.kicker, s.title, s.subtitle ?? "", ...its(s.items)];
  if (s.kind === "stat") return [s.kicker, s.figure, s.label, s.detail ?? ""];
  if (s.kind === "list") return [s.kicker, ...its(s.items)];
  return [s.kicker, s.title, s.subtitle ?? ""];
}

/** A figure as written: its sign, currency, digits and unit ("-12%", "$150,000", "2.8x", "$1.2 million" as "$1.2m"). */
export interface Figure { sign: string; currency: string; digits: string; unit: string }

const UNIT: Record<string, string> = { million: "m", billion: "b", bn: "b", thousand: "k", trillion: "t", "\u00d7": "x" };
// A sign counts only at the start of a word, so the dash of a range (2024-2025) is not one.
const FIGURE = /(?:(?<![\w.])([-+\u2212]))?([$\u20ac\u00a3\u00a5])?(\d(?:[\d,.]*\d)?)(\s?(?:million|billion|thousand|trillion)\b|%|\u00d7|x\b|bn\b|[kmbt]\b)?/gi;

/** The figures in a text, as written. A trailing point is not part of one. */
export function figuresIn(text: string): Figure[] {
  return [...text.matchAll(FIGURE)].map((m) => {
    const unit = (m[4] ?? "").trim().toLowerCase();
    return { sign: m[1] ? "-+".includes(m[1]) ? m[1] : "-" : "", currency: m[2] ?? "", digits: m[3], unit: UNIT[unit] ?? unit };
  });
}

const shown = (f: Figure) => `${f.sign}${f.currency}${f.digits}${f.unit}`;

/** Whether the post writes a card's figure: the same digits, sign and unit, and its currency unless the card leaves it out. */
function inPost(f: Figure, post: Figure[]): boolean {
  return post.some((p) => p.digits === f.digits && p.sign === f.sign && p.unit === f.unit && (!f.currency || p.currency === f.currency));
}

/** What is wrong with the slides, in words the model is given back; empty when they can be set. */
export function cardTextProblems(slides: Slide[], kind: CardKind, copy: string): string[] {
  const problems: string[] = [];
  const postFigures = figuresIn(copy);
  if (kind === "single") {
    if (slides.length !== 1 || slides[0].kind !== "cover") problems.push(`A single card is one "cover" slide; this answer has ${slides.map((s) => s.kind).join(", ")}.`);
  } else {
    if (slides.length < CAROUSEL_SLIDES.min || slides.length > CAROUSEL_SLIDES.max) problems.push(`A carousel has ${CAROUSEL_SLIDES.min} to ${CAROUSEL_SLIDES.max} slides; this answer has ${slides.length}.`);
    if (slides[0]?.kind !== "cover") problems.push(`The first slide must be a "cover".`);
    if (slides[slides.length - 1]?.kind !== "end") problems.push(`The last slide must be an "end".`);
    slides.forEach((s, i) => { if (i > 0 && i < slides.length - 1 && (s.kind === "cover" || s.kind === "end")) problems.push(`Slide ${i + 1} is a "${s.kind}"; only the first and last slides are.`); });
  }
  slides.forEach((s, i) => {
    const at = `Slide ${i + 1}`;
    const long = (field: keyof typeof LIMITS, v: string | undefined) => { if (v && v.length > LIMITS[field]) problems.push(`${at}: ${field} is ${v.length} characters, more than ${LIMITS[field]}.`); };
    long("kicker", s.kicker);
    if (!s.kicker) problems.push(`${at} has no kicker.`);
    if (s.kind === "cover" || s.kind === "end") {
      if (!s.title) problems.push(`${at} has no title.`);
      long("title", s.title); long("subtitle", s.subtitle);
    }
    if (s.kind === "cover") {
      long("emphasis", s.emphasis);
      if (s.emphasis && !s.title.includes(s.emphasis)) problems.push(`${at}: the emphasis "${s.emphasis}" is not words of the title.`);
      if (kind === "carousel" && s.items) problems.push(`${at}: a carousel cover has no items.`);
      if (kind === "single" && (s.items?.length ?? 0) > MAX_ITEMS) problems.push(`${at} has ${s.items!.length} items, more than ${MAX_ITEMS}.`);
    }
    if (s.kind === "stat") {
      if (!s.figure || !figuresIn(s.figure).length) problems.push(`${at}: a stat slide needs a figure that is a number.`);
      if (!s.label) problems.push(`${at} has no label.`);
      long("figure", s.figure); long("label", s.label); long("detail", s.detail);
    }
    if (s.kind === "list" && (s.items.length < 2 || s.items.length > MAX_ITEMS)) problems.push(`${at}: a list has 2 to ${MAX_ITEMS} items; this one has ${s.items.length}.`);
    const its = s.kind === "list" || s.kind === "cover" ? (s.items ?? []) : [];
    const leads = its.filter((it) => it.lead).length;
    if (leads && leads < its.length) problems.push(`${at}: ${leads} of ${its.length} items have a lead. Give every item a lead or none.`);
    its.forEach((it, j) => {
      if (it.lead && it.lead.length > LIMITS.lead) problems.push(`${at}, item ${j + 1}: lead is ${it.lead.length} characters, more than ${LIMITS.lead}.`);
      if (it.text.length > LIMITS.item) problems.push(`${at}, item ${j + 1}: text is ${it.text.length} characters, more than ${LIMITS.item}.`);
    });
    for (const t of texts(s)) {
      if (/[–—]/.test(t)) problems.push(`${at} has a dash ("${t}"); use a comma, colon or full stop.`);
      for (const f of figuresIn(t)) {
        // Numbered list leads (01, 02) are not facts.
        if (/^0\d$/.test(f.digits) && its.some((it) => it.lead === f.digits)) continue;
        if (!inPost(f, postFigures)) problems.push(`${at}: "${shown(f)}" is not written that way in the post. Copy every number exactly as the post has it.`);
      }
    }
  });
  return problems;
}
