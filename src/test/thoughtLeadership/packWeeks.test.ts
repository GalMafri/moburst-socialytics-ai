import { describe, expect, it } from "vitest";
import { packWeeks } from "@/components/thought-leadership/pieceBoard";

const w = (key: string, n: number): [string, number[]] => [key, Array.from({ length: n }, (_, i) => i)];

describe("packWeeks", () => {
  it("packs consecutive short weeks into rows of at most three pieces and leaves long weeks alone", () => {
    const runs = packWeeks([w("a", 1), w("b", 2), w("c", 3), w("d", 1), w("e", 1), w("f", 2), w("g", 6), w("h", 2)]);
    expect(runs.map((r) => r.map(([k]) => k).join(""))).toEqual(["ab", "c", "de", "f", "g", "h"]);
  });

  it("keeps the weeks in order and loses none", () => {
    const weeks = [w("a", 2), w("b", 2), w("c", 1), w("d", 1), w("e", 1)];
    const runs = packWeeks(weeks);
    expect(runs.flat().map(([k]) => k)).toEqual(["a", "b", "c", "d", "e"]);
    for (const r of runs) expect(r.reduce((n, [, l]) => n + l.length, 0)).toBeLessThanOrEqual(3);
  });
});
