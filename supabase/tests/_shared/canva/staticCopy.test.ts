// @vitest-environment node
import { describe, expect, it } from "vitest";
import { parseBriefs, parseCarouselBriefs } from "../../../functions/_shared/canva/options";
import { designPrompt } from "../../../functions/_shared/canva/brief";
import { readingFails } from "../../../functions/_shared/design/pipeline";

describe("static headline and artwork labels", () => {
  it("keeps DermaAngel's two looks and takeaway without a second block of the same copy", () => {
    const weekday = {
      headline: ["Monday to Friday: Original", "Ultra-thin, invisible under makeup"],
      words: ["Monday to Friday", "Original: ultra-thin, invisible under makeup"],
      picture: "a patch beside a weekday makeup bag",
    };
    const weekend = {
      headline: ["Saturday: Stylish, worn loud", "Part of the look"],
      words: ["Saturday", "Stylish: worn loud, part of the look"],
      picture: "a patch with a weekend outfit",
    };
    const close = {
      headline: ["Same goal both ways", "Hands off, breakout care on"],
      words: ["Weekday or weekend", "Hands off, breakout care on"],
      picture: "the two patches together",
    };
    const layout = "a side-by-side comparison";
    const text = JSON.stringify({ options: [{ layout, slides: [
      { headline: ["Two looks"], picture: "two patches" }, weekday, weekend, close,
    ] }] });
    const [brief] = parseCarouselBriefs(text, 4);
    expect(brief.layout).toBe(layout);
    expect(brief.slides?.slice(1)).toEqual([
      { headline: weekday.headline, picture: weekday.picture },
      { headline: weekend.headline, picture: weekend.picture },
      { ...close, words: ["Weekday or weekend"] },
    ]);
    const slide = brief.slides![1];
    const prompt = designPrompt({ brand_name: "DermaAngel", platform: "Instagram", concept: slide.picture },
      slide.headline, 2, { index: 1, count: 4, withCover: true }, slide.words);
    expect(prompt.match(/original/gi)).toHaveLength(1);
    expect(prompt.match(/invisible under makeup/gi)).toHaveLength(1);
    const read = (lines: string[]) => ({ lines, scene: [], sceneSpelled: true });
    expect(readingFails(read(weekday.headline), slide.headline, slide.words)).toBeNull();
    expect(readingFails(read([...weekday.headline, ...weekday.words]), slide.headline, slide.words)).toBe("words");
  });

  it("keeps both Twos object labels even though one shares a word with the headline", () => {
    const post = {
      headline: ["Christmas looks different for everyone.", "A few minutes can make it warmer."],
      words: ["Christmas Day", "Incoming call"],
      picture: "a calendar next to a ringing phone",
    };
    expect(parseBriefs(JSON.stringify({ options: [post] }))).toEqual([post]);
  });

  it("removes a second copy of the headline split across separate labels", () => {
    const post = {
      headline: ["Just a little warmer."], words: ["Just a little", "warmer"], picture: "a mug",
    };
    expect(parseBriefs(JSON.stringify({ options: [post] }))).toEqual([{ headline: post.headline, picture: post.picture }]);
  });

  it("keeps unique labels alongside a repeated headline split between cards", () => {
    const post = {
      headline: ["Just a little warmer."], words: ["Just a little", "warmer", "Incoming call"], picture: "a phone",
    };
    expect(parseBriefs(JSON.stringify({ options: [post] }))[0].words).toEqual(["Incoming call"]);
  });

  it("matches complete phrases across lines while keeping product variants, negation and prices", () => {
    const post = {
      headline: ["Original: now $1.99", "No added sugar"],
      words: ["NOW $1.99: no added sugar.", "Original+", "Added sugar", "Now €1.99", "Now $199", "Now -$1.99"],
      picture: "a comparison table",
    };
    expect(parseBriefs(JSON.stringify({ options: [post] }))[0].words).toEqual([
      "Original+", "Added sugar", "Now €1.99", "Now $199", "Now -$1.99",
    ]);
  });

  it("removes repeated non-English phrases and keeps the original spelling of distinct labels", () => {
    const post = {
      headline: ["יום שישי: בוקר טוב", "Café chaud"],
      words: ["יום שישי", "בוקר טוב", "CAFE\u0301 CHAUD!", "בלי סוכר", "Café glacé", "café glacé"],
      picture: "a coffee menu",
    };
    expect(parseBriefs(JSON.stringify({ options: [post] }))[0].words).toEqual(["בלי סוכר", "Café glacé"]);
  });
});
