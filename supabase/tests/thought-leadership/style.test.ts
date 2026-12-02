// @vitest-environment node
// A person's writing measured from their own posts, and where a draft strays from it (owner, 2 Dec 2026).
import { describe, expect, it } from "vitest";
import { measureStyle, readStyle, styleBlock, styleProblems } from "../../functions/thought-leadership-jobs/draft/style.ts";

const words = (n: number, extra = "") => Array.from({ length: n }, (_, i) => `word${i}`).join(" ") + extra;
const posts = [90, 100, 110, 120, 126, 130, 140, 150, 160, 170].map((n) => words(n, " Is it?"));

describe("measureStyle", () => {
  it("reads the middle half of their post lengths, their hedging and how often they end on a question", () => {
    const s = measureStyle(posts)!;
    expect(s.posts).toBe(10);
    expect(s.words.low).toBeLessThan(s.words.median);
    expect(s.words.median).toBeLessThan(s.words.high);
    expect(s.hedgesPer100).toBe(0);
    expect(s.endsOnQuestion).toBe(1);
  });

  it("says nothing from fewer than 8 real posts, and skips short notes", () => {
    expect(measureStyle(posts.slice(0, 7))).toBeNull();
    expect(measureStyle([...posts.slice(0, 7), "Thanks for having me on the podcast!"])).toBeNull();
  });

  it("does not count hashtags as words and finds hedges", () => {
    expect(readStyle("It may work. It might not. #ai #growth")).toEqual({ words: 6, hedges: 2, ends_on_question: false });
  });
});

describe("styleProblems", () => {
  const s = measureStyle(posts)!;
  const draft = (hook: string, body: string) => ({ kind: "post" as const, hook, body, hashtags: [] });

  it("flags a hedging draft and a long one for someone who writes plainly", () => {
    const out = styleProblems("Gilad", draft("Your AI search problem may not be invisibility.", words(200, " It may be. It might be. Perhaps.")), s);
    expect(out.some((p) => p.includes("runs longer"))).toBe(true);
    expect(out.some((p) => p.startsWith("It hedges 4 times"))).toBe(true);
  });

  it("passes a draft that writes like them", () => {
    expect(styleProblems("Gilad", draft("Your agency is still selling hours.", words(118)), s)).toEqual([]);
  });

  it("leaves articles alone and says nothing without a measurement", () => {
    expect(styleProblems("Gilad", { kind: "article" } as never, s)).toEqual([]);
    expect(styleProblems("Gilad", draft("x", words(400)), null)).toEqual([]);
    expect(styleBlock("Gilad", null)).toBe("");
  });
});
