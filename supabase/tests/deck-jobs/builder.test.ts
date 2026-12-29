// @vitest-environment node
// How a deck is planned and filled: cards go over more, wider cards and a long text over more cards, never a smaller
// font and never cut; an empty box leaves its slide; a link stays white; a client's own {{ is only text; a copy with a
// token not found is named.
import { describe, expect, it } from "vitest";
import { deckBuilder, fitsBox, lines, linesOf, paras, rows, splitText, type Card } from "../../functions/deck-jobs/deck/builder";
import { deckRequests, findArchetypes, unfilled } from "../../functions/deck-jobs/deck/fill";
import { cardBoxes } from "../../functions/deck-jobs/deck/layout";
import { fakePresentation } from "../support/fakeSlides";
import { drawnTemplate, finished, measure, textsOf } from "./deckHarness";

const card = (label: string, body: string): Card => ({ label, body });
const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(" ");

describe("the cards", () => {
  it("are all on one slide when they fit, and wider on more slides when they do not", () => {
    expect(rows(measure, Array.from({ length: 5 }, (_, i) => card(`C${i}`, "Short."))).map((r) => r.length)).toEqual([5]);
    expect(rows(measure, Array.from({ length: 6 }, (_, i) => card(`C${i}`, "Short."))).map((r) => r.length)).toEqual([3, 3]);
    const long = "A body that needs a wide card to be read in full. ".repeat(6).trim();
    expect(fitsBox(measure, long, cardBoxes(4, 0).body)).toBe(false);
    expect(rows(measure, Array.from({ length: 4 }, (_, i) => card(`C${i}`, long))).map((r) => r.length)).toEqual([2, 2]);
    expect(rows(measure, [], 5)).toEqual([]);
  });

  it("split a text no card can hold over more cards, with every word kept and every part fitting", () => {
    const body = words(260);
    const out = rows(measure, [card("Summary", body)]).flat();
    expect(out.length).toBeGreaterThan(2);
    expect(out.map((c) => c.body).join(" ")).toBe(body);
    expect(out[0].label).toBe(`Summary (1 of ${out.length})`);
    for (const c of out) expect(fitsBox(measure, c.body, cardBoxes(2, 0).body)).toBe(true);
  });

  it("break at the end of a sentence where one ends, and never in the middle of a figure", () => {
    const text = Array.from({ length: 14 }, (_, i) => `Reach grew 2.${i} times in a week that held.`).join(" ");
    const parts = splitText(measure, text, cardBoxes(2, 0).body);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.join(" ")).toBe(text);
    for (const p of parts) expect(p.endsWith("held.")).toBe(true);
  });

  it("move a title over two lines into the text, so it is still read in full", () => {
    const title = words(40);
    const [c] = rows(measure, [card(title, "Why it matters.")]).flat();
    expect(c.label.endsWith("...")).toBe(true);
    expect(fitsBox(measure, c.label, cardBoxes(2, 0).label)).toBe(true);
    expect(c.body.replace(/\s+/g, " ")).toContain(title);
  });

  // Measured on a finished deck: eight lines of 10pt fit a card. Seven were counted, and one line over made a second card.
  it("hold eight lines, and nine make a second card", () => {
    const of = (n: number) => rows(measure, [card("LinkedIn", Array.from({ length: n }, (_, i) => `Line ${i}`).join("\n"))]).flat().map((c) => c.label);
    expect(of(8)).toEqual(["LinkedIn"]);
    expect(of(9)).toEqual(["LinkedIn (1 of 2)", "LinkedIn (2 of 2)"]);
  });

  it("count a word wider than its box as the lines it breaks into", () => {
    expect(linesOf(measure, "a".repeat(100), 10, "Light", 100)).toBe(5);
    expect(linesOf(measure, "one\ntwo", 10, "Light", 100)).toBe(2);
  });
});

describe("the cover", () => {
  it("has the name and the kind on one line, or the name alone when the two are longer", () => {
    const cover = (client: string) => { const d = deckBuilder("organic", measure); d.cover(client, "Monthly Report", "Nov 1 to 30, 2026"); return d.plan(); };
    expect(cover("Acme").slides[0]).toMatchObject({ archetype: "cover-1", text: { title: "Acme | Monthly Report", line: "Nov 1 to 30, 2026" } });
    expect(cover("Adaptive Sound Labs").slides[0]).toMatchObject({ archetype: "cover-1", text: { title: "Adaptive Sound Labs", line: "Monthly Report · Nov 1 to 30, 2026" } });
    const long = cover("The Very Long Brand Name Company");
    expect(long.slides[0].archetype).toBe("cover-2");
    expect(long.over).toEqual([]);
  });
});

describe("a filled copy", () => {
  const plan = () => {
    const d = deckBuilder("organic", measure);
    d.cover("Acme", "Monthly Report", "Nov 1 to 30, 2026");
    d.section("How Acme did");
    d.cards("Top Posts", "Each title opens the post.", [{ label: "LinkedIn", body: "", link: "https://x.example/p/1" }, { label: "TikTok", body: "Uses {{title}} in its caption", link: "javascript:alert(1)" }]);
    d.stats("At a Glance", "", [{ label: "Impressions", value: "12.4K", note: "" }]);
    d.cards("Next Steps", "What we do next", [card("1", "Post more reels.")]);
    d.chart("Platforms", "Where it came from", "p", { svg: "<svg/>", width: 10 });
    d.chart("Nothing", "", "n", null);
    d.close();
    return d.plan();
  };

  it("has the plan's slides in the plan's order, no template slide, no token and no empty box", () => {
    const slides = finished(plan());
    expect(slides.map((s) => s.id)).toEqual(plan().slides.map((_, i) => `deck_0${i + 1}`));
    expect(slides).toHaveLength(7);
    const all = slides.flatMap(textsOf);
    expect(all.every((t) => t.trim())).toBe(true);
    expect(all.filter((t) => t.includes("{{"))).toEqual([]);
    // The client's own braces stay readable and never take a token's text.
    expect(all).toContain("Uses { {title}} in its caption");
    expect(slides[5].elements.find((e) => e.url === "https://signed.example/p.png")).toBeTruthy();
    expect(textsOf(slides[6])).toEqual(["Thank you"]);
  });

  it("links a title to its post in white, and only to a web address", () => {
    const [li, tt] = ["LinkedIn", "TikTok"].map((t) => finished(plan())[2].elements.find((e) => e.text === t)!);
    expect(li.style).toMatchObject({ link: { url: "https://x.example/p/1" }, foregroundColor: { opaqueColor: { rgbColor: { red: 1, green: 1, blue: 1 } } } });
    expect(tt.style.link).toBeUndefined();
  });

  it("names a token that was not found, and refuses a slide the template lacks or a chart with no picture", () => {
    const p = fakePresentation(drawnTemplate());
    const arch = findArchetypes(p.read());
    const made = plan();
    const { requests, required } = deckRequests(made, arch, { p: "https://signed.example/p.png" });
    const replies = p.apply(requests);
    expect(unfilled(required, replies)).toEqual([]);
    replies[required[0].index] = { replaceAllText: {} };
    expect(unfilled(required, replies)).toEqual(["slide 1: {{title}}"]);
    expect(() => deckRequests(made, arch, {})).toThrow("no picture for p");
    expect(() => deckRequests({ slides: [{ archetype: "organic-cards-9", text: {}, images: {} }] }, arch, {})).toThrow("organic-cards-9");
  });
});

it("lists and paragraphs leave out what is empty, with no bullet characters", () => {
  expect(lines(["a", "", null, false, "b"])).toBe("a\nb");
  expect(paras(["a", undefined, "b"])).toBe("a\n\nb");
});
