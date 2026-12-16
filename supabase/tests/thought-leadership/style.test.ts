// @vitest-environment node
// A person's writing measured from their own posts, and where a draft strays from it (owner, 2 Dec 2026).
import { describe, expect, it } from "vitest";
import { countContrasts, measureStyle, readStyle, styleBlock, styleProblems } from "../../functions/thought-leadership-jobs/draft/style.ts";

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
    expect(readStyle("It may work. It might not. #ai #growth")).toEqual({ words: 6, hedges: 2, ends_on_question: false, contrasts: 0 });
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

// 16 Dec 2026: 21 of 37 upcoming drafts set up an "X, not Y" contrast; 11 of the four people's 151 own posts do.
describe("contrasts", () => {
  it("counts an 'X, not Y' turn and a short 'Not X.' fragment, and nothing else with 'not' in it", () => {
    expect(countContrasts("That person is the real audience. Not the user. The user's boss.")).toBe(1);
    expect(countContrasts("Support should increase after move-in, not taper off once the lease is signed.")).toBe(1);
    expect(countContrasts("Not because it's cute. Because it's a filter. Build it for them, not for us.")).toBe(2);
    expect(countContrasts("Whether or not it works, we ship. This is not fine and I do not agree.")).toBe(0);
  });

  it("counts fragments in a row, and leaves a one-word reply such as 'Not yet.' alone", () => {
    expect(countContrasts("Not a pitch. Not a promo. A real story.")).toBe(2);
    expect(countContrasts("Is it ready? Not yet. We ship in May.")).toBe(0);
  });

  it("measures how many of their posts use one", () => {
    const plain = posts.slice(0, 9);
    const one = words(120, " Build it for the residents, not for the board.");
    expect(measureStyle([...plain, one])!.contrastShare).toBe(0.1);
    expect(measureStyle(posts)!.contrastShare).toBe(0);
  });

  const draft = (body: string) => ({ kind: "post" as const, hook: "Your agency is still selling hours.", body: words(110, ` ${body}`), hashtags: [] });
  const withShare = (contrastShare: number) => ({ ...measureStyle(posts)!, contrastShare });

  it("sends a post back when it uses the turn more than the person does", () => {
    const out = styleProblems("Gilad", draft("The real audience is the boss, not the user."), withShare(0.1));
    expect(out.length).toBe(1);
    expect(out[0]).toMatch(/"X, not Y" contrast/);
    expect(out[0]).toMatch(/use none/);
  });

  it("lets a post keep one when the person often writes that way, and passes a post with none", () => {
    expect(styleProblems("Gilad", draft("The real audience is the boss, not the user."), withShare(0.3))).toEqual([]);
    expect(styleProblems("Gilad", draft("The boss is the real audience."), withShare(0))).toEqual([]);
  });

  it("tells the writer how often the person uses the turn", () => {
    expect(styleBlock("Gilad", withShare(0.1))).toMatch(/"X, not Y" contrast now and then/);
  });
});
