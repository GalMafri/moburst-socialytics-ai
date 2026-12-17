// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { canvasPage, pictureSize } from "../../../functions/_shared/canva/finish";

// 17 Dec 2026 (Lital): designs came out soft. The image model drew at twice the page (2176x2720 for a 4:5 post) from a
// canvas and mask at the page's size (1088x1360), so the logo and everything it kept were enlarged from half size.
// The canvas is drawn by the picture service now, not in the worker, so the 13 Oct memory limit no longer applies to it.
describe("the canvas the image model draws on", () => {
  it("is the size the model draws at", () => {
    for (const page of [[1088, 1360], [1216, 1216], [1536, 864], [1088, 1936]] as [number, number][]) {
      const [w, h] = pictureSize(page);
      expect(canvasPage({ width: page[0], height: page[1] })).toEqual({ width: w, height: h });
    }
  });
  it("is what the design worker asks the picture service for", () => {
    const src = readFileSync(new URL("../../../functions/design-worker/index.ts", import.meta.url), "utf8");
    const step = src.slice(src.indexOf('callPicture(admin, "canvas"'), src.indexOf('callPicture(admin, "canvas"') + 400);
    expect(step).toContain("page: canvasPage(page)");
  });
});
