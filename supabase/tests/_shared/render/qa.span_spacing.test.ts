// Satellite pilot review, 14 Dec 2026: a highlighted word next to punctuation was drawn with a stray space
// ("one story , not five", "Why ( most ) brands fail"). A line cut into styled spans forgot whether the text had a
// space where one span ends and the next begins; every cut drew one. A space is drawn only where the text has one,
// and punctuation never starts a line. P46-01 ("Grow yourbrandtoday") still keeps its spaces.
import { describe, it, expect, vi } from "vitest";

// Every glyph is half the font size wide, so the arithmetic is plain.
vi.mock("https://esm.sh/opentype.js@1.3.4", () => {
  const ot = { parse: () => ({ getAdvanceWidth: (text: string, size: number) => [...text].length * size * 0.5 }) };
  return { ...ot, default: ot };
});
vi.mock("https://esm.sh/@resvg/resvg-wasm@2.6.2", () => ({ Resvg: class {}, initWasm: async () => {} }));

import { Faces, composeLayers, wrapSpans, type Span } from "../../../functions/_shared/render/layers";
import { composeFrameV2 } from "../../../functions/_shared/design-system/v2";

const template = {
  id: "t1", name: "t", source_path: "", score: 1, width: 1080, height: 1350, format: "4:5",
  fixed: [], hero: null, logo: null, faces: { primary: "Inter" },
  slots: [{ role: "headline", x: 100, y: 200, w: 880, h: 300, size: 40, lineHeight: 1.2, align: "left", weight: 400, color: "#fff", accent: "#f0f", maxLines: 3, sample: "" }],
} as any;
const faces = new Faces("Inter", { Inter: { 400: new Uint8Array(8), 700: new Uint8Array(8) } });
const CHAR = 20; // one glyph at 40px

function drawn(headline: string, emphasis: string) {
  const svg = composeLayers(composeFrameV2(template, faces, { headline, emphasis }, null), faces);
  return [...svg.matchAll(/<tspan x="([\d.]+)"[^>]*>([^<]*)<\/tspan>/g)].map((m) => ({ x: Number(m[1]), text: m[2] }));
}
/** A line as a reader sees it: a space only where the renderer draws one. */
const read = (line: Span[]) => line.map((s, j) => (j && s.gap ? " " : "") + s.text).join("");

describe("spaces between styled words", () => {
  it("draws no space between a highlighted word and the punctuation after it", () => {
    const spans = drawn("Grow your brand, not your costs", "brand");
    expect(spans.map((s) => s.text)).toEqual(["Grow your", "brand", ", not your costs"]);
    expect(spans[2].x).toBe(spans[1].x + 5 * CHAR);
  });

  it("draws no space between an opening bracket and the highlighted word", () => {
    const spans = drawn("Why (most) brands fail", "most");
    expect(spans.map((s) => s.text)).toEqual(["Why (", "most", ") brands fail"]);
    expect(spans[1].x).toBe(spans[0].x + 5 * CHAR);
    expect(spans[2].x).toBe(spans[1].x + 4 * CHAR);
  });

  it("still draws the spaces the text has around a highlighted word (P46-01)", () => {
    const spans = drawn("Grow your brand today", "brand");
    expect(spans.map((s) => s.text)).toEqual(["Grow your", "brand", "today"]);
    expect(spans[1].x).toBe(spans[0].x + 9 * CHAR + CHAR);
    expect(spans[2].x).toBe(spans[1].x + 5 * CHAR + CHAR);
  });

  it("reads back exactly the text it was given, at any width", () => {
    const text = "A Reel that converts tells one story, not five";
    const spans: Span[] = [{ text: "A Reel that converts tells " }, { text: "one story", color: "#f0f" }, { text: ", not five" }];
    for (const width of [2000, 700, 400, 220]) {
      const lines = wrapSpans(faces, spans, 40, width, 400);
      expect(lines.map(read).join(" ")).toBe(text);
    }
  });

  it("never starts a line with the punctuation that follows a word", () => {
    // "Grow your brand" is 300 wide; with its comma it is 320, more than the line.
    const lines = wrapSpans(faces, [{ text: "Grow your " }, { text: "brand", weight: 700 }, { text: ", not your costs" }], 40, 310, 400);
    for (const line of lines) expect(read(line)).not.toMatch(/^[,.;:!?)\]]/);
    expect(lines.map(read)[1]).toMatch(/^brand, not/);
  });
});
