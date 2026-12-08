// @vitest-environment node
// A logo spot chosen for one design on Regenerate (team sync, 2 Dec 2026,
// Sinéad: "move the logo on this design from the bottom to the top"). The
// six spots, their words, the spot a note clearly names, and where the logo
// goes on the page for a spot, the client's own size and margin kept.
import { describe, expect, it } from "vitest";
import { LOGO_SPOTS } from "../../../functions/_shared/canva/options";
import { canvasLogoRect } from "../../../functions/_shared/canva/brief";
import { FRAME, placementAt, toPlacement, type Placement } from "../../../functions/_shared/lifecycle/designSettings";
import { SPOTS, cleanLogoSpot, spotFromNote, spotWords } from "../../../functions/_shared/design/logoSpot";
import { logoFound } from "../../../functions/_shared/design/logoMatch";
import { DARK, searchTemplates } from "../../../functions/_shared/design/logoTone";
import { drawLogo, flat, inked, mark } from "./draw";

describe("the spots", () => {
  it("are the six the design settings know, in the same order", () => {
    expect([...SPOTS]).toEqual([...LOGO_SPOTS]);
  });

  it("are said in plain words", () => {
    expect(SPOTS.map(spotWords)).toEqual(["top left", "top centre", "top right", "bottom left", "bottom centre", "bottom right"]);
  });

  it("take only one of the six, anything else is no choice", () => {
    expect(cleanLogoSpot("bottom-right")).toBe("bottom-right");
    for (const v of [null, undefined, "", "middle", "TOP-LEFT", "end", 3, {}]) expect(cleanLogoSpot(v)).toBeNull();
  });
});

describe("the spot a note clearly names", () => {
  it("reads where the note puts the logo", () => {
    const cases: Array<[string, string]> = [
      ["Put the logo at the top", "top-center"],
      ["move the logo from the bottom to the top", "top-center"],
      ["Logo in the top left corner please", "top-left"],
      ["logo bottom right", "bottom-right"],
      ["Show the rink. Move the logo to the upper right.", "top-right"],
      ["logo at the bottom centre", "bottom-center"],
      ["Place the logo at the bottom middle", "bottom-center"],
      ["move the logo from the top-right to the bottom-left", "bottom-left"],
    ];
    for (const [note, spot] of cases) expect(spotFromNote(note), note).toBe(spot);
  });

  it("reads only the words about the logo, never another element's place", () => {
    for (const note of [
      "Make the logo smaller and move the headline to the top",
      "Put the headline at the top and the logo on the right",
      "Make the logo bigger and put the headline at the top",
      "Keep the logo as it is, the caption goes at the bottom",
    ]) expect(spotFromNote(note), note).toBeNull();
    expect(spotFromNote("Put the headline at the top and move the logo to the bottom left")).toBe("bottom-left");
    expect(spotFromNote("Move the logo to the top, right")).toBe("top-right");
    expect(spotFromNote("Logo at the bottom and make it bigger")).toBe("bottom-center");
  });

  it("names nothing when the note does not clearly say", () => {
    for (const note of [
      "", "Use a darker background", "Put the headline at the top", "Make the logo bigger",
      "Don't put the logo at the top", "logo at the top or the bottom", "logo on the left",
    ]) expect(spotFromNote(note), note).toBeNull();
  });
});

describe("where the logo goes for a chosen spot", () => {
  // The client's own spot: top centre, a third of the page wide, 4.8% from the top.
  const usual: Placement = { anchor: "center", width: 0.323, top: 0.048 };
  const aspect = 701 / 251;

  it("keeps the client's logo width and its distance from the edge", () => {
    const p = placementAt("bottom-right", usual, aspect);
    expect(p).toEqual(toPlacement("bottom-right", 0.323, 0.048, aspect));
    const rect = canvasLogoRect(p, 701, 251, FRAME.w, FRAME.h);
    expect(rect.y + rect.height).toBeGreaterThan(FRAME.h * 0.9);
    expect(rect.x + rect.width).toBeGreaterThan(FRAME.w * 0.9);
    // The usual spot again for the spot the client already has.
    expect(placementAt("top-center", usual, aspect)).toEqual({ anchor: "center", width: 0.323, top: 0.048 });
  });

  it("measures the margin from the bottom for a logo that sits at the bottom", () => {
    const bottom = toPlacement("bottom-left", 0.2, 0.06, aspect);
    expect(placementAt("top-left", bottom, aspect)).toEqual(toPlacement("top-left", 0.2, 0.06, aspect));
  });

  it("is where the search for the drawn logo looks, so a logo the model drew at the chosen spot is found", () => {
    // The model drew the logo at the bottom right of a 4:5 page; the client's usual spot is the top centre.
    const W = 272, H = 340;
    const shape = mark(40, 16, [24, 28, 40]);
    const moved = placementAt("bottom-right", usual, 40 / 16);
    const at = canvasLogoRect(moved, 40, 16, W, H);
    const design = drawLogo(flat(W, H, [10, 12, 30]), shape, at, [255, 255, 255]);
    const templates = [{ file: "stored" as const, raster: inked(shape, [255, 255, 255]), ground: DARK }];
    const scales: [number, number] = [0.75, 1.3];
    const found = (p: Placement) => { const f = searchTemplates(design, templates, p, scales); return logoFound({ width: f.rect.width, score: f.score }, f.usual.width); };
    expect(found(usual)).toBe(false);
    expect(found(moved)).toBe(true);
  });
});
