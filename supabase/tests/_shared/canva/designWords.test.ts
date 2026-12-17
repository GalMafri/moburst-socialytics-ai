// Designs carry real words (17 Dec 2026, docs/superpowers/specs/2026-12-17-designs-carry-real-words-design.md).
// A still or a carousel slide may carry, beyond its headline, the words its cards, list, figures or quote hold,
// written by the planner from the post's copy; every word is read back exactly. Video footage holds no empty
// surface, and a video's text margins are the same on both sides so a centred headline sits on the centre line.
import { describe, expect, it } from "vitest";
import { DESIGN_WORDS_RULE, MAX_DESIGN_WORDS, MAX_WORD_PIECES, carouselPlannerPrompt, parseBriefs, parseCarouselBriefs, parseVideoBriefs, plannerPrompt, sceneLettering } from "../../../functions/_shared/canva/options";
import { designPrompt, type GenerateInput } from "../../../functions/_shared/canva/brief";
import { readingFails } from "../../../functions/_shared/design/pipeline";
import { videoFormat } from "../../../functions/_shared/video/formats";

const planner = { brand: "Harbor Coffee", platform: "LinkedIn", copy: "Three ways to brew better at home: grind fresh, weigh your beans, use filtered water.", voice: null, count: 3, postCount: 4, recent: "" };

describe("the planner may give a design the words its cards carry", () => {
  it("keeps a single design's words", () => {
    const text = '{"options":[{"headline":["Brew better at home"],"words":["Grind fresh","Weigh your beans","Use filtered water"],"picture":"three glass cards over a dark counter"}]}';
    expect(parseBriefs(text)).toEqual([{ headline: ["Brew better at home"], words: ["Grind fresh", "Weigh your beans", "Use filtered water"], picture: "three glass cards over a dark counter" }]);
  });

  it("keeps a design with no words as it always was", () => {
    expect(parseBriefs('{"options":[{"headline":["Brew better"],"picture":"a kettle on a stove"}]}')).toEqual([{ headline: ["Brew better"], picture: "a kettle on a stove" }]);
  });

  it("drops the words, not the option, when they are over a limit", () => {
    const seven = Array.from({ length: MAX_WORD_PIECES + 1 }, (_, i) => `Point ${i + 1}`);
    const long = ["one two three four five six seven eight nine"];
    const total = Array.from({ length: MAX_WORD_PIECES }, () => "one two three four five six seven eight");
    for (const words of [seven, long, total]) {
      const text = JSON.stringify({ options: [{ headline: ["Brew better"], words, picture: "a kettle on a stove" }] });
      expect(parseBriefs(text)).toEqual([{ headline: ["Brew better"], picture: "a kettle on a stove" }]);
    }
    expect(MAX_DESIGN_WORDS).toBe(45);
  });

  it("drops a slide number given as words: a slide carries no numbers (Bader Law, 17 Dec 2026)", () => {
    const text = JSON.stringify({ options: [{ headline: ["Myth or Georgia law?"], words: ["MYTH", "1/5", "2 / 5"], picture: "a courthouse step at dusk" }] });
    expect(parseBriefs(text)[0].words).toEqual(["MYTH"]);
  });

  it("tells the planner the words name no brand, so no other brand's logo is drawn (Moburst, 17 Dec 2026)", () => {
    expect(DESIGN_WORDS_RULE).toMatch(/name no brand/);
    expect(DESIGN_WORDS_RULE).toMatch(/no slide numbers/);
  });

  it("keeps each carousel slide's own words", () => {
    const slide = (h: string, words?: string[]) => ({ headline: [h], ...(words ? { words } : {}), picture: `a cup for ${h}` });
    const text = JSON.stringify({ options: [{ slides: [slide("Brew better"), slide("Grind fresh", ["30 seconds before brewing"]), slide("Weigh"), slide("Filter"), slide("Try it")] }] });
    const [brief] = parseCarouselBriefs(text);
    expect(brief.slides?.[1].words).toEqual(["30 seconds before brewing"]);
    expect(brief.slides?.[0].words).toBeUndefined();
  });

  it("tells the planner cards carry words from the copy, never empty and never invented", () => {
    for (const p of [plannerPrompt(planner), carouselPlannerPrompt({ ...planner, slides: 5 })]) {
      expect(p).toContain(DESIGN_WORDS_RULE);
      expect(p).not.toContain("screens with writing");
      expect(p).toContain('"words"');
    }
    expect(DESIGN_WORDS_RULE).toMatch(/only from the copy/);
  });
});

describe("the image model is given the words to set", () => {
  const g = { brand_name: "Harbor Coffee", platform: "LinkedIn", concept: "three glass cards over a dark counter" } as GenerateInput;
  it("names each piece, spelled exactly, for a post and a carousel slide", () => {
    for (const p of [designPrompt(g, ["Brew better"], 2, undefined, ["Grind fresh", "Weigh your beans"]), designPrompt(g, ["Brew better"], 2, { index: 1, count: 5, withCover: true }, ["Grind fresh", "Weigh your beans"])]) {
      expect(p).toContain('"Grind fresh"');
      expect(p).toContain('"Weigh your beans"');
    }
  });
  it("gives a design with no words the prompt it always had", () => {
    expect(designPrompt(g, ["Brew better"], 2, undefined, [])).toBe(designPrompt(g, ["Brew better"], 2));
  });
});

describe("every word on a design is read back", () => {
  const headline = ["Brew better at home"];
  const words = ["Grind fresh", "Weigh your beans"];
  const read = (lines: string[], scene: string[] = []) => ({ lines, scene, sceneSpelled: true });

  it("passes the headline and the planned words in any order", () => {
    expect(readingFails(read(["Weigh your beans", "Brew better at home", "Grind fresh"]), headline, words)).toBeNull();
  });
  it("passes a planned piece read as lettering on a drawn screen", () => {
    expect(readingFails(read(["Brew better at home", "Grind fresh"], ["Weigh your beans"]), headline, words)).toBeNull();
  });
  it("fails a missing, misspelled or added piece", () => {
    expect(readingFails(read(["Brew better at home", "Grind fresh"]), headline, words)).toBe("words");
    expect(readingFails(read(["Brew better at home", "Grind frsh", "Weigh your beans"]), headline, words)).toBe("words");
    expect(readingFails(read(["Brew better at home", "Grind fresh", "Weigh your beans", "Learn more"]), headline, words)).toBe("words");
  });
  it("fails a headline that is out of order or broken up", () => {
    expect(readingFails(read(["better Brew at home", "Grind fresh", "Weigh your beans"]), headline, words)).toBe("words");
  });
});

describe("video footage and text", () => {
  it("tells the footage planner no empty tile, panel or screen stands in for words", () => {
    expect(sceneLettering()).toMatch(/no empty tile/i);
  });
  it("drops footage that asks for empty surfaces", () => {
    const text = JSON.stringify({ options: [{ footage: "A phone glows at the centre while a wall of empty glowing tiles snaps into place around it, camera pushing in slowly.", headline: ["Map the first mobile moment"], text: "white sans-serif, lower third, soft shadow" }] });
    expect(parseVideoBriefs(text)).toEqual([]);
  });
  it("keeps a vertical video's text margins equal, so a centred headline is centred on the frame", () => {
    const f = videoFormat({ platform: "Facebook", format: "Reel or short video" }, "vertical");
    expect(f.safe.left).toBe(f.safe.right);
    expect(f.safe.right).toBe(0.14);
  });
});
