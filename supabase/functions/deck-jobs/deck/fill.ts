// supabase/functions/deck-jobs/deck/fill.ts
//
// A plan on a copy of the template, as Google's merge guide documents it: one batchUpdate that duplicates each planned
// slide's archetype (ids set by code), fills it with replaces scoped to that slide, links what has a link, puts the
// slides in order and deletes the archetypes. A copy whose tokens were not all found did not fill (unfilled).

// deno-lint-ignore no-explicit-any
type Any = any;

export interface PlannedSlide {
  archetype: string;
  text: Record<string, string>;
  /** Image tokens and the chart that fills each. */
  images: Record<string, string>;
  /** Text tokens whose text opens an address. */
  links?: Record<string, string>;
}
export interface DeckPlan {
  slides: PlannedSlide[];
  charts: Record<string, { svg: string; width: number }>;
  /** Texts that did not fit their box, for the job's log. */
  over: string[];
}
export interface Archetype {
  slideId: string;
  elementIds: string[];
  /** Where the archetype's name is, among elementIds. */
  marker: number;
  /** Where each token's box is, among elementIds. */
  tokens: Record<string, number>;
}

function textOf(el: Any): string {
  return (el?.shape?.text?.textElements ?? []).map((t: Any) => t?.textRun?.content ?? "").join("").trim();
}

/** The archetype slides of a copy by name. */
export function findArchetypes(presentation: { slides?: Any[] }): Record<string, Archetype> {
  const out: Record<string, Archetype> = {};
  for (const slide of presentation.slides ?? []) {
    const elements = (slide.pageElements ?? []) as Any[];
    const names = elements.map((e) => /^\{\{([a-z0-9_:-]+)\}\}$/.exec(textOf(e))?.[1] ?? null);
    const marker = names.findIndex((n) => n?.startsWith("a:"));
    if (marker < 0) continue;
    const name = names[marker]!.slice(2);
    if (out[name]) continue;
    out[name] = {
      slideId: String(slide.objectId), elementIds: elements.map((e) => String(e.objectId)), marker,
      tokens: Object.fromEntries(names.flatMap((n, j) => (n && j !== marker ? [[n, j]] : []))),
    };
  }
  return out;
}

export interface DeckRequests {
  requests: Any[];
  /** For each replace request, by its index: the token it must find. */
  required: Array<{ index: number; token: string; slide: number }>;
}

/** Text as it goes on a slide: a client's own {{ is never read as one of the template's tokens. */
export const slideText = (v: string) => String(v).replace(/\r\n?/g, "\n").replace(/\{(?=\{)/g, "{ ");

export function deckRequests(plan: Pick<DeckPlan, "slides">, archetypes: Record<string, Archetype>, images: Record<string, string>): DeckRequests {
  const requests: Any[] = [];
  const required: DeckRequests["required"] = [];
  const ids = plan.slides.map((_, i) => `deck_${String(i + 1).padStart(2, "0")}`);
  plan.slides.forEach((s, i) => {
    const a = archetypes[s.archetype];
    if (!a) throw new Error(`The template has no ${s.archetype} slide.`);
    requests.push({ duplicateObject: { objectId: a.slideId, objectIds: { [a.slideId]: ids[i], ...Object.fromEntries(a.elementIds.map((e, j) => [e, `${ids[i]}_e${j}`])) } } });
  });
  plan.slides.forEach((s, i) => {
    const a = archetypes[s.archetype];
    const page = [ids[i]];
    requests.push({ deleteObject: { objectId: `${ids[i]}_e${a.marker}` } });
    for (const [token, value] of Object.entries(s.text)) {
      // A box with nothing to say leaves the slide, so no empty box is left on it.
      if (!value && a.tokens[token] !== undefined) { requests.push({ deleteObject: { objectId: `${ids[i]}_e${a.tokens[token]}` } }); continue; }
      required.push({ index: requests.length, token, slide: i });
      requests.push({ replaceAllText: { containsText: { text: `{{${token}}}`, matchCase: true }, replaceText: slideText(value), pageObjectIds: page } });
    }
    for (const [token, chart] of Object.entries(s.images)) {
      if (!images[chart]) throw new Error(`The deck has no picture for ${chart}.`);
      required.push({ index: requests.length, token, slide: i });
      requests.push({ replaceAllShapesWithImage: { imageUrl: images[chart], imageReplaceMethod: "CENTER_INSIDE", containsText: { text: `{{${token}}}`, matchCase: true }, pageObjectIds: page } });
    }
    for (const [token, url] of Object.entries(s.links ?? {})) {
      if (!/^https?:\/\/\S+$/.test(url) || a.tokens[token] === undefined || !s.text[token]) continue;
      // A link turns its text blue unless the same request says otherwise.
      requests.push({ updateTextStyle: { objectId: `${ids[i]}_e${a.tokens[token]}`, textRange: { type: "ALL" }, style: { link: { url }, underline: true, foregroundColor: { opaqueColor: { rgbColor: { red: 1, green: 1, blue: 1 } } } }, fields: "link,underline,foregroundColor" } });
    }
  });
  // Google puts each copy right after the slide it copies, so a template slide used twice has its second copy before
  // its first, and one move of every slide would list them out of their current order (refused 8 Nov 2026). Each slide
  // moves alone to its place: with the slides before it already in place, it is never above its own index.
  ids.forEach((id, i) => requests.push({ updateSlidesPosition: { slideObjectIds: [id], insertionIndex: i } }));
  for (const a of Object.values(archetypes)) requests.push({ deleteObject: { objectId: a.slideId } });
  return { requests, required };
}

/** The tokens a reply says were not found: any of them means the copy did not fill. */
export function unfilled(required: DeckRequests["required"], replies: Any[]): string[] {
  return required.filter((r) => {
    const reply = replies[r.index] ?? {};
    const n = reply.replaceAllText?.occurrencesChanged ?? reply.replaceAllShapesWithImage?.occurrencesChanged ?? 0;
    return !(n >= 1);
  }).map((r) => `slide ${r.slide + 1}: {{${r.token}}}`);
}
