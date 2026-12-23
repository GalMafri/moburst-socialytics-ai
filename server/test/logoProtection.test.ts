// @vitest-environment node
import { describe, expect, it } from "vitest";
import { stampOutcome } from "../../supabase/functions/design-worker/design/logoChoice.ts";
import type { Rect, Rgb } from "../../supabase/functions/_shared/picture/contract.ts";
import { blank, box, copyOf, drawLogo, flat, mark } from "../../supabase/tests/_shared/design/draw.ts";
import { finishPicture } from "../src/picture/finish.ts";
import type { Raster } from "../src/picture/raster.ts";
import { slotFile } from "../src/picture/slot.ts";

const frame: [number, number] = [320, 240];
const rect = { x: 120, y: 48, width: 80, height: 32 };
const white: Rgb = [255, 255, 255], navy: Rgb = [11, 14, 26];
const blue: Rgb = [50, 64, 165], purple: Rgb = [144, 80, 194];
const logo = box(box(mark(80, 32, blue), 48, 0, 80, 14, purple), 60, 20, 72, 32, white);
// A brighter accent also rules out a gray backdrop between purple and white.
box(logo, 26, 10, 38, 24, [30, 166, 228]);
const files = [{ file: "stored" as const, path: "original.png" }];

function rgb(picture: Raster, x: number, y: number) {
  const i = (y * picture.width + x) * 4;
  return Array.from(picture.data.slice(i, i + 3));
}

describe("local logo contrast", () => {
  it("rejects a hidden mark without painting a halo over the original picture", () => {
    for (const ground of [blue, purple, [89, 81, 76]] as Rgb[]) {
      const picture = flat(...frame, ground);
      const original = copyOf(picture);
      const slot = slotFile(picture, rect, frame, "stored", [{ file: "stored", raster: logo }]);
      expect.soft(slot.ground).toEqual(ground);
      expect.soft(stampOutcome({ files }, slot, "Example").next).toBe("again");
      expect.soft(() => finishPicture(picture, logo, rect, frame, picture)).toThrow();
      expect.soft(Buffer.from(original.data).equals(Buffer.from(picture.data))).toBe(true);
    }
  });

  it("leaves a working background byte-for-byte alone and still prefers a listed alternate that works", () => {
    const other = mark(80, 32, white);
    for (const ground of [[0, 113, 250], [89, 79, 78]] as Rgb[]) {
      const picture = flat(...frame, ground);
      const slot = slotFile(picture, rect, frame, "stored", [{ file: "stored", raster: logo }, { file: "other", raster: other }]);
      expect(slot).toMatchObject({ ground, file: "other" });
      const expected = drawLogo(copyOf(picture), other, rect);
      const out = finishPicture(picture, other, slot.rect, frame, picture);
      expect(Buffer.from(out.data).equals(Buffer.from(expected.data))).toBe(true);
    }
  });

  it("keeps looking for a leftover drawing on the unmodified ground", () => {
    const original = mark(80, 32, white);
    const picture = drawLogo(flat(...frame, white), original, rect, navy);
    const slot = slotFile(picture, rect, frame, "stored", [{ file: "stored", raster: original }], { file: "stored", ground: navy });
    expect(stampOutcome({ files }, slot, "Example").next).toBe("clean");
  });

  it("requires visible ink in the fitted page intersection while allowing transparent overhang", () => {
    const padded = box(blank(160, 64), 16, 8, 144, 56, white);
    const picture = flat(...frame, navy);
    const hidden = { ...rect, x: 316 }, visible = { ...rect, x: 248 };
    const stamps = [{ file: "stored" as const, raster: padded }];
    const slot = slotFile(picture, hidden, frame, "stored", stamps);
    expect.soft(stampOutcome({ files }, slot, "Example").next).toBe("again");
    expect.soft(() => finishPicture(copyOf(picture), padded, hidden, frame, picture)).toThrow();
    expect(slotFile(picture, visible, frame, "stored", stamps).file).toBe("stored");
    expect(rgb(finishPicture(picture, padded, visible, frame, picture), 319, 56)).toEqual(white);
  });

  it("refuses an empty file, an off-page slot and an original that loses a part on every neutral", () => {
    const allTones = blank(96, 16);
    for (let i = 0; i < 12; i++) {
      const v = Math.round(i * 255 / 11);
      box(allTones, i * 8, 0, i * 8 + 8, 16, [v, v, v]);
    }
    for (const [raster, at] of [[blank(80, 32), rect], [logo, { ...rect, x: 350 }], [allTones, rect]] as [Raster, Rect][]) {
      const answer = slotFile(flat(...frame, white), at, frame, "stored", [{ file: "stored", raster }]);
      expect.soft(stampOutcome({ files }, answer, "Example").next).toBe("again");
      const picture = flat(...frame, white);
      expect.soft(() => finishPicture(picture, raster, at, frame, picture)).toThrow();
    }
  });
});
