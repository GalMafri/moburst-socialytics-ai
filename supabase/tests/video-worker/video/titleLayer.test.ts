// @vitest-environment node
// The headline set as real type (16 Dec 2026): size, rows, safe area, logo, backing and the words exactly.
import { describe, expect, it } from "vitest";
import { layTitle, titleStyleOf } from "../../../functions/video-worker/video/titleLayer";
import { videoFormat } from "../../../functions/_shared/video/formats";
import type { Measure } from "../../../functions/_shared/satellite/cards/layout";

// Every character is half the size wide; an emoji is one the face cannot draw.
const measure: Measure = {
  advance: (text, size) => [...text].length * size * 0.5,
  drawable: (text) => text.replace(/\p{Extended_Pictographic}️?/gu, "").replace(/\s+/g, " ").trim(),
};
const V = { width: 1080, height: 1920 };
const vertical = videoFormat({ platform: "Instagram", format: "Reel" }, "vertical");
const lower = titleStyleOf("bold white sans-serif with a soft shadow, centered in the lower third");
const lay = (copy: string[], over: Partial<Parameters<typeof layTitle>[0]> = {}) =>
  layTitle({ copy, frame: V, spec: vertical, style: lower, measure, family: "Inter", logo: null, backing: null, ...over });
const textLayer = (r: ReturnType<typeof layTitle>) => r.spec.layers.find((l) => l.type === "text") as Extract<ReturnType<typeof layTitle>["spec"]["layers"][number], { type: "text" }>;
const words = (r: ReturnType<typeof layTitle>) => textLayer(r).lines.map((l) => l.map((s, j) => (j && s.gap ? " " : "") + s.text).join("")).join(" ");

describe("the headline set as type", () => {
  it("a 38-character line on a vertical frame wraps rather than shrinks below the floor", () => {
    const r = lay(["Every AI budget line needs one metric.", "No metric, no scale."]);
    expect(r.size).toBeGreaterThanOrEqual(Math.round(0.042 * 1920));
    expect(r.rows).toBeGreaterThan(2);
    expect(r.rows).toBeLessThanOrEqual(4);
    expect(words(r)).toBe("Every AI budget line needs one metric. No metric, no scale.");
  });
  it("the box stays inside the safe area", () => {
    for (const style of [lower, titleStyleOf("top of frame"), titleStyleOf("centered")]) {
      const { box } = lay(["Hurt at work? Report it in writing, the same day."], { style });
      expect(box.x).toBeGreaterThanOrEqual(Math.round(1080 * 0.06));
      expect(box.x + box.width).toBeLessThanOrEqual(Math.round(1080 * (1 - 0.14)));
      expect(box.y).toBeGreaterThanOrEqual(Math.round(1920 * 0.12));
      expect(box.y + box.height).toBeLessThanOrEqual(Math.round(1920 * (1 - 0.22)));
    }
  });
  it("a top headline sits below the logo with a 3% gap", () => {
    const logo = { x: 440, y: 240, width: 200, height: 120 };
    const { box } = lay(["Fresh every morning"], { style: titleStyleOf("top of frame"), logo });
    expect(box.y).toBeGreaterThanOrEqual(logo.y + logo.height + Math.round(1920 * 0.03));
  });
  it("upper case only when the style says so", () => {
    expect(words(lay(["Fresh every morning"]))).toBe("Fresh every morning");
    expect(words(lay(["Fresh every morning"], { style: titleStyleOf("bold uppercase, lower third") }))).toBe("FRESH EVERY MORNING");
    expect(titleStyleOf("upper-case serif, centered").place).toBe("middle");
  });
  it("reads weight from type words, never from a color or an outline", () => {
    expect(titleStyleOf("bold white text with a thin black outline").weight).toBe(700);
    expect(titleStyleOf("light cream lettering, centered").weight).toBe(700);
    expect(titleStyleOf("white with a soft shadow").weight).toBe(700);
    expect(titleStyleOf("clean light sans-serif, lower third").weight).toBe(400);
    expect(titleStyleOf("thin type in white").weight).toBe(400);
    expect(titleStyleOf("regular weight, bold accent words").weight).toBe(700);
  });
  it("a copy too long for the safe area at the floor still stays inside the frame", () => {
    const r = lay(Array.from({ length: 12 }, () => "Every AI budget line needs one metric to scale."));
    expect(r.box.y).toBeGreaterThanOrEqual(0);
    expect(r.box.y + r.box.height).toBeLessThanOrEqual(1920);
    expect(r.box.x + r.box.width).toBeLessThanOrEqual(1080);
  });
  it("white type has a dark outline, and a backing panel is drawn behind the rows when asked", () => {
    const plain = lay(["Fresh every morning"]);
    expect(textLayer(plain)).toMatchObject({ color: "#ffffff", outline: { color: "#000000" } });
    const backed = lay(["Fresh every morning"], { backing: { color: "#16162a" } });
    const panel = backed.spec.layers[0];
    expect(panel).toMatchObject({ type: "panel", fill: "#16162a", fillOpacity: 0.85, x: backed.box.x, y: backed.box.y, w: backed.box.width, h: backed.box.height });
    expect(textLayer(backed).outline).toBeUndefined();
  });
  it("one word wider than the safe area at the floor is set at the floor, broken at characters, inside the frame", () => {
    const r = lay(["https://www.example-law-firm-for-injured-workers.com/claims"]);
    expect(r.atFloor).toBe(true);
    expect(r.size).toBe(Math.round(0.042 * 1920));
    expect(r.box.x).toBeGreaterThanOrEqual(0);
    expect(r.box.x + r.box.width).toBeLessThanOrEqual(1080);
    for (const line of textLayer(r).lines) expect(measure.advance(line.map((s) => s.text).join(""), r.size, 700)).toBeLessThanOrEqual(1080 * 0.8 + 0.5);
  });
  it("a Hebrew headline is set and kept whole", () => {
    expect(words(lay(["פגיעה בעבודה? דווחו בכתב"]))).toBe("פגיעה בעבודה? דווחו בכתב");
  });
  it("an emoji the font cannot draw is left out and the words stay exact", () => {
    expect(words(lay(["We 💛 our regulars"]))).toBe("We our regulars");
  });
});
