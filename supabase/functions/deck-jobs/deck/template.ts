// supabase/functions/deck-jobs/deck/template.ts
//
// The one template presentation every deck is a copy of, drawn through the Slides API from the master's geometry
// (layout.ts) and artwork (public/deck, served by the app). One slide per archetype, each marked by an {{a:<name>}}
// text the filled copy drops: the cover (a one or two line title), a department cover per frame, card rows and number
// rows of 1 to 5 per frame, a chart per frame, and the rocket to close.
//
// Google fetches a picture at each place it is asked for, so each is asked for once: an inner slide is drawn once per
// frame and duplicated, and a card row's glow is one picture duplicated under each card. The whole template is one
// batchUpdate, which Google applies whole or not at all.

import { CARD, cardBoxes, cardWidth, cardX, CHART, CLOSE_LINE, COVER, HEADER, MAX_CARDS, PAGE, SECTION_LINE, type Box, type Frame, type TextBox, type Weight } from "./layout.ts";

// deno-lint-ignore no-explicit-any
type Any = any;

export const FRAMES: Frame[] = ["strategy", "organic"];
export const WEIGHT_OF: Record<Weight, number> = { Light: 300, Regular: 400, Medium: 500, Bold: 700 };
/** The animated cover, and its still for when Google does not take the 16 MB file. */
export const COVER_ART = "cover.gif";
export const COVER_STILL = "cover.jpg";

const WHITE = { red: 1, green: 1, blue: 1 };
/** Moon Rock (#272D3B), the hairline of cards. */
const MOON_ROCK = { red: 0.15294118, green: 0.1764706, blue: 0.23137255 };
const pt = (v: number) => ({ magnitude: Math.round(v * 100) / 100, unit: "PT" });
const place = (page: string, b: Box) => ({
  pageObjectId: page,
  size: { width: pt(b.w), height: pt(b.h) },
  transform: { scaleX: 1, scaleY: 1, translateX: Math.round(b.x * 100) / 100, translateY: Math.round(b.y * 100) / 100, unit: "PT" },
});

const slide = (id: string, art: string): Any[] => [
  { createSlide: { objectId: id, slideLayoutReference: { predefinedLayout: "BLANK" } } },
  { updatePageProperties: { objectId: id, pageProperties: { pageBackgroundFill: { stretchedPictureFill: { contentUrl: art } } }, fields: "pageBackgroundFill" } },
];
const image = (id: string, page: string, url: string, b: Box): Any => ({ createImage: { objectId: id, url, elementProperties: place(page, b) } });

function text(id: string, page: string, token: string, b: TextBox): Any[] {
  return [
    { createShape: { objectId: id, shapeType: "TEXT_BOX", elementProperties: place(page, b) } },
    { insertText: { objectId: id, text: `{{${token}}}` } },
    { updateTextStyle: { objectId: id, textRange: { type: "ALL" }, style: { weightedFontFamily: { fontFamily: "Geist", weight: WEIGHT_OF[b.weight] }, fontSize: pt(b.size), foregroundColor: { opaqueColor: { rgbColor: WHITE } } }, fields: "weightedFontFamily,fontSize,foregroundColor" } },
    { updateParagraphStyle: { objectId: id, textRange: { type: "ALL" }, style: { alignment: b.align, lineSpacing: b.spacing ?? 115 }, fields: "alignment,lineSpacing" } },
    { updateShapeProperties: { objectId: id, shapeProperties: { contentAlignment: b.middle ? "MIDDLE" : "TOP" }, fields: "contentAlignment" } },
  ];
}
/** The archetype's name, dropped from every filled copy. */
const marker = (page: string, name: string) => text(`${page}_m`, page, `a:${name}`, { x: 4, y: PAGE.h - 20, w: 200, h: 18, size: 8, weight: "Light", align: "START" });

function glass(id: string, page: string, b: Box): Any[] {
  return [
    { createShape: { objectId: id, shapeType: "ROUND_RECTANGLE", elementProperties: place(page, b) } },
    { updateShapeProperties: {
      objectId: id,
      shapeProperties: { shapeBackgroundFill: { solidFill: { color: { rgbColor: WHITE }, alpha: 0.0253 } }, outline: { outlineFill: { solidFill: { color: { rgbColor: MOON_ROCK }, alpha: 1 } }, weight: pt(0.75) } },
      fields: "shapeBackgroundFill.solidFill.color,shapeBackgroundFill.solidFill.alpha,outline.outlineFill.solidFill.color,outline.outlineFill.solidFill.alpha,outline.weight",
    } },
  ];
}
function rule(id: string, page: string, x: number, y: number, w: number): Any[] {
  return [
    { createLine: { objectId: id, lineCategory: "STRAIGHT", elementProperties: place(page, { x, y, w, h: 0 }) } },
    { updateLineProperties: { objectId: id, lineProperties: { lineFill: { solidFill: { color: { rgbColor: MOON_ROCK }, alpha: 1 } }, weight: pt(0.75) }, fields: "lineFill.solidFill.color,lineFill.solidFill.alpha,weight" } },
  ];
}

/** Every request that draws the template on an empty presentation. art: the address of a file of public/deck. */
export function templateRequests(art: (file: string) => string, cover: string = COVER_ART): Any[] {
  const out: Any[] = [];
  for (const n of [1, 2] as const) {
    const id = `tpl_cover-${n}`;
    out.push(...slide(id, art(cover)), image(`${id}_logo`, id, art("logo.png"), COVER.logo), image(`${id}_glow`, id, art("cover-glow.png"), COVER.glow),
      ...text(`${id}_title`, id, "title", n === 1 ? COVER.title : COVER.title2), ...text(`${id}_line`, id, "line", COVER.line), ...marker(id, `cover-${n}`));
  }
  for (const frame of FRAMES) {
    const section = `tpl_section-${frame}`;
    out.push(...slide(section, art(`cover-${frame}.jpg`)), ...text(`${section}_line`, section, "line", SECTION_LINE), ...marker(section, `section-${frame}`));

    // The frame's inner slide, drawn once and duplicated: its header, and the glow that goes under each card.
    const base = `tpl_${frame}-base`;
    out.push(...slide(base, art(`inner-${frame}.png`)), image(`${base}_glow`, base, art("title-glow.png"), HEADER.glow),
      ...text(`${base}_title`, base, "title", HEADER.title), ...text(`${base}_intro`, base, "intro", HEADER.intro),
      image(`${base}_foot`, base, art("foot-glow.png"), { x: 0, y: CARD.glow.y, w: CARD.glow.w, h: CARD.glow.h }));
    const inner = (name: string): string => {
      const id = `tpl_${frame}-${name}`;
      out.push({ duplicateObject: { objectId: base, objectIds: { [base]: id, ...Object.fromEntries(["glow", "title", "intro", "foot"].map((p) => [`${base}_${p}`, `${id}_${p}`])) } } });
      return id;
    };
    for (const kind of ["cards", "stats"] as const) {
      for (let n = 1; n <= MAX_CARDS; n++) {
        const id = inner(`${kind}-${n}`);
        for (let i = 0; i < n; i++) {
          const c = `${id}_c${i + 1}`, b = cardBoxes(n, i), x = cardX(n, i), w = cardWidth(n);
          out.push(...glass(c, id, { x, y: CARD.y, w, h: CARD.h }), ...rule(`${c}_rule`, id, x + CARD.rule.dx, CARD.rule.y, w - 2 * CARD.rule.dx),
            ...text(`${c}_label`, id, `c${i + 1}_label`, b.label),
            ...(kind === "cards" ? text(`${c}_body`, id, `c${i + 1}_body`, b.body) : [...text(`${c}_value`, id, `c${i + 1}_value`, b.value), ...text(`${c}_note`, id, `c${i + 1}_note`, b.note)]),
            { duplicateObject: { objectId: `${id}_foot`, objectIds: { [`${id}_foot`]: `${c}_foot` } } },
            { updatePageElementTransform: { objectId: `${c}_foot`, applyMode: "RELATIVE", transform: { scaleX: 1, scaleY: 1, translateX: Math.round((x + (w - CARD.glow.w) / 2) * 100) / 100, translateY: 0, unit: "PT" } } });
        }
        out.push({ deleteObject: { objectId: `${id}_foot` } }, ...marker(id, `${frame}-${kind}-${n}`));
      }
    }
    const chart = inner("chart");
    out.push(...glass(`${chart}_box`, chart, CHART.container),
      { createShape: { objectId: `${chart}_card`, shapeType: "RECTANGLE", elementProperties: place(chart, CHART.card) } },
      { updateShapeProperties: { objectId: `${chart}_card`, shapeProperties: { shapeBackgroundFill: { solidFill: { color: { rgbColor: WHITE }, alpha: 1 } }, outline: { propertyState: "NOT_RENDERED" } }, fields: "shapeBackgroundFill.solidFill.color,shapeBackgroundFill.solidFill.alpha,outline.propertyState" } },
      ...text(`${chart}_chart`, chart, "chart", { ...CHART.image, size: 10, weight: "Light", align: "CENTER" }),
      image(`${chart}_wide`, chart, art("foot-glow-wide.png"), CHART.glow), { deleteObject: { objectId: `${chart}_foot` } }, ...marker(chart, `${frame}-chart`),
      { deleteObject: { objectId: base } });
  }
  out.push(...slide("tpl_close", art("close.jpg")), ...text("tpl_close_line", "tpl_close", "line", CLOSE_LINE), ...marker("tpl_close", "close"));
  return out;
}

/** Every archetype the template holds. */
export const ARCHETYPES: string[] = [
  "cover-1", "cover-2",
  ...FRAMES.flatMap((f) => [`section-${f}`, ...(["cards", "stats"] as const).flatMap((k) => Array.from({ length: MAX_CARDS }, (_, i) => `${f}-${k}-${i + 1}`)), `${f}-chart`]),
  "close",
];
