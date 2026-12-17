// @vitest-environment node
// The check of the finished design for empty cards (17 Dec 2026). The image
// model sometimes draws plain rectangles that read as empty cards (a staircase
// of identical frosted bars, glass dominoes, blank panels, screens, tiles,
// bubbles). The planned picture's word guard only catches a brief that says
// "blank" or "empty", so the finished picture is read for them too, and a
// design with one is made again, as a design with misspelled words is.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { emptyReason, parseReading, postReadPrompt, readingFails } from "../../../functions/_shared/design/pipeline";

// Invented copy: no client's words.
const HEADLINE = ["Bright mornings start early.", "Pack the green thermos today."];
const read = (extra: Record<string, unknown> = {}) =>
  parseReading(JSON.stringify({ lines: HEADLINE, scene: [], scene_spelled: true, ...extra }))!;

describe("the empty-card question in the design's reading", () => {
  it("asks whether the picture holds a card, panel, screen, tile, bar, bubble or frame that carries nothing", () => {
    const p = postReadPrompt("Brand");
    expect(p).toContain('"empty_cards"');
    expect(p).toContain('"empty_where"');
    for (const w of ["card", "panel", "screen", "sign", "tile", "slab", "bar", "bubble", "page", "frame"]) expect(p).toContain(w);
    // The headline's open space, the background and a surface that carries the design's words do not count.
    expect(p).toMatch(/headline/i);
    expect(p).toMatch(/background/i);
  });

  // 17 Dec 2026: a live Moburst design passed with a stack of "Ranked results" rows whose only text was grey
  // placeholder bars. A card or row that stands in for text with bars or lines is as empty as a blank one.
  it("counts a card or row whose only text is placeholder bars or lines as empty", () => {
    const p = postReadPrompt("Moburst");
    expect(p).toContain("placeholder bars or lines");
    expect(p).toContain("a heading or an icon on it does not make it full");
  });

  // 17 Dec 2026: a live Bader Law design was made again twice for a blank licence plate on a parked car. The picture
  // keeps lettering off objects, so a plain plate, package or building sign is the rule working, not an empty card.
  it("leaves out everyday objects kept plain because the picture carries no lettering", () => {
    const p = postReadPrompt("Bader Law");
    expect(p).toContain("licence plates");
    expect(p).toContain("kept plain because the picture carries no lettering on objects");
  });

  it("keeps the two groups and the logo's exclusion the prompt always had", () => {
    const p = postReadPrompt("Brand");
    expect(p).toContain('"lines"');
    expect(p).toContain('"scene_spelled"');
    expect(p).toContain("Leave out the Brand logo.");
  });

  it("reads the number and where, and takes a reply without them as none", () => {
    const r = read({ empty_cards: 3, empty_where: "a staircase of grey bars at the right" });
    expect(r.emptyCards).toBe(3);
    expect(r.emptyWhere).toBe("a staircase of grey bars at the right");
    expect(read().emptyCards).toBe(0);
    expect(read().emptyWhere).toBe("");
    expect(read({ empty_cards: "many" }).emptyCards).toBe(0);
    expect(read({ empty_cards: -2 }).emptyCards).toBe(0);
    expect(read({ empty_cards: "2" }).emptyCards).toBe(2);
    expect(parseReading('{"lines":["One"]}')).toMatchObject({ lines: ["One"], emptyCards: 0 });
  });
});

describe("a design with empty cards", () => {
  it("fails as empty when the picture shows one or more, and passes when it shows none", () => {
    expect(readingFails(read({ empty_cards: 1, empty_where: "a blank panel" }), HEADLINE)).toBe("empty");
    expect(readingFails(read({ empty_cards: 5 }), HEADLINE)).toBe("empty");
    expect(readingFails(read({ empty_cards: 0 }), HEADLINE)).toBeNull();
    expect(readingFails(read(), HEADLINE)).toBeNull();
    // A reading made by hand without the field passes as before.
    expect(readingFails({ lines: HEADLINE, scene: [], sceneSpelled: true }, HEADLINE)).toBeNull();
  });

  it("is judged also when the design carries planned words", () => {
    const words = ["Weigh your beans"];
    const r = parseReading(JSON.stringify({ lines: [...HEADLINE, ...words], scene: [], scene_spelled: true, empty_cards: 2 }))!;
    expect(readingFails(r, HEADLINE, words)).toBe("empty");
    expect(readingFails({ ...r, emptyCards: 0 }, HEADLINE, words)).toBeNull();
  });

  it("lets wrong words and misspelled lettering win, as they come first", () => {
    const wrongWords = { lines: ["Bright mornings start erly.", "Pack the green thermos today."], scene: [], sceneSpelled: true, emptyCards: 2 };
    expect(readingFails(wrongWords, HEADLINE)).toBe("words");
    expect(readingFails({ lines: HEADLINE, scene: ["Patiient"], sceneSpelled: false, emptyCards: 2 }, HEADLINE)).toBe("scene");
  });

  it("names the count and the place as the reason the design is made again", () => {
    expect(emptyReason(1, "a blank panel")).toBe("empty: the design shows 1 empty card at a blank panel");
    expect(emptyReason(3, "")).toBe("empty: the design shows 3 empty cards");
  });
});

describe("the verify step", () => {
  const verify = readFileSync(new URL("../../../functions/design-worker/index.ts", import.meta.url), "utf8");

  it("makes the design again for an empty card, with its reason", () => {
    expect(verify).toMatch(/wrong === "empty"[\s\S]{0,80}emptyReason\(/);
  });

  it("does not judge the Story's band for empty cards: the band is a crop of a picture already judged whole", () => {
    expect(verify).toMatch(/readingFails\(\{ \.\.\.inBand, emptyCards: 0 \}/);
  });
});
