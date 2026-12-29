// @vitest-environment node
// The template every deck is a copy of, drawn on a stand-in for Google Slides: every slide the plans can ask for with
// the boxes they fill, only the master's type sizes, each picture asked of Google once, and nothing off the page.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ARCHETYPES, COVER_ART, COVER_STILL, templateRequests, WEIGHT_OF } from "../../functions/deck-jobs/deck/template";
import { findArchetypes } from "../../functions/deck-jobs/deck/fill";
import { MAX_CARDS, PAGE, TYPE_SIZES } from "../../functions/deck-jobs/deck/layout";
import { fakePresentation } from "../support/fakeSlides";
import { drawnTemplate } from "./deckHarness";

const art = (f: string) => `https://app.example/deck/${f}`;

describe("the drawn template", () => {
  it("has every slide a deck can ask for, once, each with its own boxes to fill", () => {
    const p = fakePresentation(drawnTemplate());
    const found = findArchetypes(p.read());
    expect(Object.keys(found).sort()).toEqual([...ARCHETYPES].sort());
    expect(p.slides).toHaveLength(ARCHETYPES.length);
    const tokens = (name: string) => Object.keys(found[name].tokens).sort();
    expect(tokens("cover-1")).toEqual(["line", "title"]);
    expect(tokens("section-organic")).toEqual(["line"]);
    expect(tokens("strategy-chart")).toEqual(["chart", "intro", "title"]);
    expect(tokens("close")).toEqual(["line"]);
    for (let n = 1; n <= MAX_CARDS; n++) {
      const row = (parts: string[]) => ["intro", "title", ...Array.from({ length: n }, (_, i) => parts.map((x) => `c${i + 1}_${x}`)).flat()].sort();
      expect(tokens(`organic-cards-${n}`)).toEqual(row(["label", "body"]));
      expect(tokens(`strategy-stats-${n}`)).toEqual(row(["label", "value", "note"]));
    }
  });

  it("sets only the master's type sizes, in Geist", () => {
    for (const s of drawnTemplate()) for (const e of s.elements.filter((x) => x.kind === "text")) {
      expect(TYPE_SIZES as readonly number[], `${s.id} ${e.text}`).toContain(e.style.fontSize.magnitude);
      expect(e.style.weightedFontFamily.fontFamily).toBe("Geist");
      expect(Object.values(WEIGHT_OF)).toContain(e.style.weightedFontFamily.weight);
    }
  });

  it("keeps everything on the page", () => {
    for (const r of templateRequests(art)) {
      const at = Object.values(r as Record<string, { elementProperties?: { size: { width: { magnitude: number }; height: { magnitude: number } }; transform: { translateX: number; translateY: number } } }>)[0].elementProperties;
      if (!at) continue;
      expect(at.transform.translateX).toBeGreaterThanOrEqual(0);
      expect(at.transform.translateX + at.size.width.magnitude).toBeLessThanOrEqual(PAGE.w + 0.01);
      expect(at.transform.translateY + at.size.height.magnitude).toBeLessThanOrEqual(PAGE.h + 0.01);
    }
  });

  it("uses only artwork the app serves, the animated cover or its still", () => {
    const files = (cover?: string) => new Set([...JSON.stringify(templateRequests(art, cover)).matchAll(/deck\/([\w.-]+)"/g)].map((m) => m[1]));
    for (const f of [...files(), COVER_STILL]) expect(existsSync(join(process.cwd(), "public", "deck", f)), f).toBe(true);
    expect(files().has(COVER_ART)).toBe(true);
    expect(files(COVER_STILL).has(COVER_ART)).toBe(false);
    // Google fetches a picture each time it is asked for: the 16 MB cover only for its two slides, an inner slide once per frame.
    const asked = JSON.stringify(templateRequests(art));
    expect(asked.split(COVER_ART).length - 1).toBe(2);
    expect(asked.split("inner-organic.png").length - 1).toBe(1);
  });
});
