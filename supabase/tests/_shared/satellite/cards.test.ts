// @vitest-environment node
// A Satellite post's text cards (pilot review, 14 Dec 2026): the words written from the post's copy and checked (every
// figure as the post writes it, no dash, short enough to set large), laid out in the site's brand colors with
// balanced lines, and put on the post as its design in use.
import { describe, expect, it, vi } from "vitest";

vi.mock("https://esm.sh/opentype.js@1.3.4", () => ({ default: {}, parse: () => ({}) }));
vi.mock("https://esm.sh/@resvg/resvg-wasm@2.6.2", () => ({ initWasm: async () => {}, Resvg: class {} }));

import { CardError, cardKind, cardTextProblems, cardTextPrompt, figuresIn, parseCardText, type Slide } from "../../../functions/_shared/satellite/cards/text";
import { balancedLines, cardSpecs, contrast, fontFamily, hex, palette, SIZE, type Measure } from "../../../functions/_shared/satellite/cards/layout";
import { cardSite, makeCards, writeSlides, type CardDeps, type CardPost } from "../../../functions/_shared/satellite/cards/make";
import type { Layer, Span } from "../../../functions/_shared/render/layers";
import { eqs, fakeDb, op, type FakeCall } from "../../support/dbFake";

const COPY = "Generic holiday posts are easy to scroll past. One candle brand earned 2.8x ROAS on a $150,000 budget, a 3.2% CTR and $12.50 per conversion.";
const CAROUSEL: Slide[] = [
  { kind: "cover", kicker: "Case study", title: "Holiday posts are easy to scroll past", emphasis: "scroll past", subtitle: "How one brand earned 2.8x ROAS" },
  { kind: "stat", kicker: "The result", figure: "2.8x", label: "return on ad spend", detail: "on a $150,000 budget" },
  { kind: "list", kicker: "What drove it", items: [{ lead: "3.2%", text: "CTR on creator videos" }, { lead: "$12.50", text: "per conversion" }] },
  { kind: "end", kicker: "Read more", title: "Read the full teardown" },
];
const SINGLE: Slide[] = [{ kind: "cover", kicker: "Reels", title: "One story, not five", items: [{ text: "Hook first" }, { text: "One arc" }] }];

/** Every character is half the size wide, a space included. */
const measure: Measure = { advance: (t, size) => t.length * size * 0.5, drawable: (t) => t };
const words = (line: Span[]) => line.map((s) => s.text).join(" ").split(/\s+/).filter(Boolean);
const texts = (layers: Layer[]) => layers.filter((l): l is Extract<Layer, { type: "text" }> => l.type === "text");

describe("card words", () => {
  it("reads a carousel or a document as slides, anything else as one card", () => {
    expect(cardKind("carousel")).toBe("carousel");
    expect(cardKind("Document")).toBe("carousel");
    expect(cardKind("image")).toBe("single");
    expect(cardKind(null)).toBe("single");
  });

  it("reads each figure whole: sign, currency, digits and unit", () => {
    const shown = (t: string) => figuresIn(t).map((f) => `${f.sign}${f.currency}${f.digits}${f.unit}`);
    expect(shown("2.8x ROAS on $150,000, a 3.2% CTR. 1,800+ posts.")).toEqual(["2.8x", "$150,000", "3.2%", "1,800"]);
    expect(shown("Down -12% to $1.2 million in 2024-2025, 30m views, \u221212%")).toEqual(["-12%", "$1.2m", "2024", "2025", "30m", "-12%"]);
  });

  it("refuses a figure whose unit, scale or sign changed, and takes one that only leaves the currency out", () => {
    const copy = "A 2.8x ROAS on $1.2 million, CTR -12%, over 3 months, and a $150,000 budget.";
    const card = (title: string): Slide[] => [{ kind: "cover", kicker: "Result", title }];
    expect(cardTextProblems(card("2.8% ROAS"), "single", copy)).toEqual([`Slide 1: "2.8%" is not written that way in the post. Copy every number exactly as the post has it.`]);
    expect(cardTextProblems(card("Spent $1.2B"), "single", copy)).toHaveLength(1);
    expect(cardTextProblems(card("CTR up 12%"), "single", copy)).toHaveLength(1);
    expect(cardTextProblems(card("3x revenue"), "single", copy)).toHaveLength(1);
    expect(cardTextProblems(card("Spent \u20ac150,000"), "single", copy)).toHaveLength(1);
    expect(cardTextProblems(card("A 150,000 budget and $1.2M spent in 3 months"), "single", copy)).toEqual([]);
  });

  it("passes slides that keep to the post", () => {
    expect(cardTextProblems(CAROUSEL, "carousel", COPY)).toEqual([]);
    expect(cardTextProblems(SINGLE, "single", COPY)).toEqual([]);
  });

  it("refuses a figure the post does not write that way", () => {
    const rounded: Slide[] = [CAROUSEL[0], { kind: "stat", kicker: "Budget", figure: "$150K", label: "media budget" }, CAROUSEL[3]];
    expect(cardTextProblems(rounded, "carousel", COPY)).toContain(`Slide 2: "$150k" is not written that way in the post. Copy every number exactly as the post has it.`);
    const invented: Slide[] = [{ kind: "cover", kicker: "Reels", title: "Reels get 40% more reach" }];
    expect(cardTextProblems(invented, "single", COPY)).toEqual([`Slide 1: "40%" is not written that way in the post. Copy every number exactly as the post has it.`]);
    // A numbered lead is not a fact.
    expect(cardTextProblems([{ kind: "cover", kicker: "Reels", title: "One story", items: [{ lead: "01", text: "Hook first" }] }], "single", COPY)).toEqual([]);
  });

  it("refuses dashes, the wrong shape and text too long to set large", () => {
    const p = cardTextProblems([
      { kind: "stat", kicker: "The result", figure: "2.8x", label: "ROAS — in December" },
      { kind: "list", kicker: "Why", items: [{ text: "a" }, { text: "b" }, { text: "c" }, { text: "d" }] },
      { kind: "cover", kicker: "Case study", title: "x".repeat(91), emphasis: "not there" },
    ], "carousel", COPY);
    expect(p).toEqual(expect.arrayContaining([
      `The first slide must be a "cover".`,
      `The last slide must be an "end".`,
      `Slide 1 has a dash ("ROAS — in December"); use a comma, colon or full stop.`,
      "Slide 2: a list has 2 to 3 items; this one has 4.",
      "Slide 3: title is 91 characters, more than 90.",
      `Slide 3: the emphasis "not there" is not words of the title.`,
    ]));
    expect(cardTextProblems([CAROUSEL[0], CAROUSEL[0], CAROUSEL[3]], "carousel", COPY)).toEqual([`Slide 2 is a "cover"; only the first and last slides are.`]);
    expect(cardTextProblems(CAROUSEL, "single", COPY)[0]).toBe(`A single card is one "cover" slide; this answer has cover, stat, list, end.`);
  });

  it("refuses a list that labels some items with a figure and leaves others blank", () => {
    const post = "Hook fast: you can lose 45% of viewers by the 10-second mark. Aim for 3 seconds.";
    const mixed: Slide[] = [{ kind: "cover", kicker: "Reels", title: "One story", items: [{ lead: "3 seconds", text: "Hook fast" }, { text: "One arc" }] }];
    expect(cardTextProblems(mixed, "single", post).join(" ")).toMatch(/every item a lead or none/);
    const all: Slide[] = [{ kind: "cover", kicker: "Reels", title: "One story", items: [{ text: "Hook fast" }, { text: "One arc" }] }];
    expect(cardTextProblems(all, "single", post)).toEqual([]);
    expect(cardTextPrompt({ copy: post, kind: "single" } as any)).toMatch(/every item a lead or none/);
  });

  it("reads the slides out of an answer, and nothing out of one that is not JSON", () => {
    expect(parseCardText("Here they are:\n```json\n" + JSON.stringify({ slides: CAROUSEL }) + "\n```")).toEqual(CAROUSEL);
    expect(parseCardText(JSON.stringify({ slides: [{ kind: "poster", kicker: "x" }, { kind: "end", kicker: "Read", title: "More", extra: 1 }] }))).toEqual([{ kind: "end", kicker: "Read", title: "More" }]);
    expect(parseCardText("I cannot do that.")).toBeNull();
    expect(parseCardText("{ not json")).toBeNull();
  });

  it("gives the model the post, the note and the last answer's problems", () => {
    const prompt = cardTextPrompt({ copy: COPY, kind: "carousel", site: "Social Strategy Hub", note: "Lead with the ROAS.", problems: ["Slide 2 has no label."] });
    expect(prompt).toContain(COPY);
    expect(prompt).toContain("A note from the reviewer for this version: Lead with the ROAS.");
    expect(prompt).toContain("- Slide 2 has no label.");
    expect(prompt).not.toMatch(/[–—]/);
  });
});

describe("card layout", () => {
  it("takes the site's colors, and falls back to dark navy and amber when they would not read", () => {
    expect(palette({ primary_color: "#1a1a2e", secondary_color: "#7c3aed", accent_color: "#e85d40" })).toMatchObject({ background: "#1a1a2e", accent: "#e85d40", edge: "#7c3aed", text: "#ffffff" });
    const light = palette({ primary_color: "#ffffff", secondary_color: "#f4f4f4", accent_color: "#ffd400" });
    expect(light.background).toBe("#16162a");
    expect(light.accent).toBe("#ffd400");
    expect(palette(null)).toMatchObject({ background: "#16162a", accent: "#f5a524" });
    // The accent always stands out from the background, and white always reads on it.
    for (const p of [palette({ primary_color: "#0b3d2e", accent_color: "#0c3e2f" }), light, palette(null)]) {
      expect(contrast(p.accent, p.background)).toBeGreaterThanOrEqual(3);
      expect(contrast(p.text, p.background)).toBeGreaterThanOrEqual(7);
    }
  });

  it("reads colors and the font family the way brands store them", () => {
    expect(hex("#ABC")).toBe("#aabbcc");
    expect(hex(" #1A1A2E ")).toBe("#1a1a2e");
    expect(hex("navy")).toBeNull();
    expect(fontFamily({ font_family: "Inter, Nunito" })).toBe("Inter");
    expect(fontFamily({ font_family: `"Open Sans", sans-serif` })).toBe("Open Sans");
    expect(fontFamily(null)).toBe("Inter");
  });

  it("balances the lines so the last one never holds one word alone", () => {
    // Five words of 40 at size 20 (a space is 10): 220 wide fits four, leaving the fifth alone.
    const { lines, fits } = balancedLines(measure, [{ text: "aaaa bbbb cccc dddd eeee" }], 20, 220, 700, "Inter");
    expect(fits).toBe(true);
    expect(lines.map(words)).toEqual([["aaaa", "bbbb", "cccc"], ["dddd", "eeee"]]);
    // A word wider than the line is reported, so the block is set smaller.
    expect(balancedLines(measure, [{ text: "x".repeat(30) }], 20, 220, 700, "Inter").fits).toBe(false);
  });

  it("keeps the emphasis in the accent color, with the space before it", () => {
    const [cover] = cardSpecs(measure, [CAROUSEL[0]], "single", { name: "Social Strategy Hub", domain: null }, { accent_color: "#e85d40" });
    const title = texts(cover.layers).find((l) => l.size >= 48)!;
    const spans = title.lines.flat();
    expect(spans.filter((s) => s.color === "#e85d40").map((s) => s.text).join(" ")).toBe("scroll past");
    expect(spans.find((s) => s.color === "#e85d40")!.gap).toBe(true);
  });

  it("draws the emphasis without a space before the punctuation that follows it (pilot Post 2)", () => {
    const cover: Slide = { kind: "cover", kicker: "Reels", title: "A Reel that converts tells one story, not five", emphasis: "one story" };
    const [spec] = cardSpecs(measure, [cover], "single", { name: "Site", domain: null }, { accent_color: "#e85d40" });
    const title = texts(spec.layers).find((l) => l.size >= 48)!;
    const read = title.lines.map((line) => line.map((s, j) => (j && s.gap ? " " : "") + s.text).join(""));
    expect(read.join(" ")).toBe(cover.title);
  });

  it("labels every item of a list or none: a list with some figures numbers them all, the figure kept in its text", () => {
    const mixed: Slide = { kind: "cover", kicker: "Reels", title: "One story", items: [{ lead: "3 seconds", text: "Hook fast." }, { text: "Build a clear arc." }, { text: "Make every Reel count." }] };
    const [spec] = cardSpecs(measure, [mixed], "single", { name: "Site", domain: null }, { accent_color: "#e85d40" });
    const shown = texts(spec.layers).map((l) => l.lines.map((line) => line.map((s) => s.text).join(" ")).join(" "));
    expect(shown).toEqual(expect.arrayContaining(["01", "02", "03", "3 seconds: Hook fast."]));
    expect(shown).not.toContain("3 seconds");
  });

  it("sets each slide square, with the site's name, the page and the domain on the last", () => {
    const site = { name: "Social Strategy Hub", domain: "socialstrategyhub.com" };
    const specs = cardSpecs(measure, CAROUSEL, "carousel", site, null);
    expect(specs).toHaveLength(4);
    for (const [i, spec] of specs.entries()) {
      expect([spec.width, spec.height]).toEqual([SIZE, SIZE]);
      const shown = texts(spec.layers).map((l) => l.lines.flat().map((s) => s.text).join(" "));
      expect(shown).toContain("Social Strategy Hub");
      expect(shown).toContain(`${i + 1} / 4${i === 0 ? "  →" : ""}`);
      expect(shown).toContain(CAROUSEL[i].kicker.toUpperCase());
    }
    expect(texts(specs[3].layers).some((l) => l.lines.flat().some((s) => s.text === "socialstrategyhub.com"))).toBe(true);
    // One card has no page count.
    const [single] = cardSpecs(measure, SINGLE, "single", site, null);
    expect(texts(single.layers).some((l) => l.lines.flat().some((s) => s.text.includes(" / ")))).toBe(false);
  });

  it("sets long words smaller so every line fits its width and stays above the footer", () => {
    const long: Slide[] = [{ kind: "cover", kicker: "Case study", title: "Seventy characters of headline that will not fit at the first size", subtitle: "A subtitle that runs on for a good long while to fill the space below.", items: [{ text: "An item that is long enough to wrap" }, { text: "A second item that is long enough to wrap" }, { text: "A third item that is long enough to wrap too" }] }];
    const [spec] = cardSpecs(measure, long, "single", { name: "Site", domain: null }, null);
    for (const l of texts(spec.layers)) {
      for (const line of l.lines) expect(measure.advance(words(line).join(" "), l.size, 400)).toBeLessThanOrEqual(l.w + 0.5);
      if (l.y < 1050) expect(l.y + l.lines.length * l.size * (l.lineHeight ?? 1.2)).toBeLessThanOrEqual(1050);
    }
  });
});

describe("the last slide", () => {
  it("keeps the domain pill above the footer, however long the words above it", () => {
    const end: Slide[] = [CAROUSEL[0], { kind: "end", kicker: "Read more", title: "Read the full teardown of the campaign and every number in it today", subtitle: "Strategy, creative pillars, channel mix, the budget split and what we would change next time." }];
    const [, spec] = cardSpecs(measure, end, "carousel", { name: "Hub", domain: "socialstrategyhub.com" }, null);
    const pill = spec.layers.find((l) => l.type === "panel" && l.x > 0) as Extract<Layer, { type: "panel" }>;
    expect(pill.y + pill.h).toBeLessThanOrEqual(1010);
  });
});

describe("making the cards", () => {
  const post: CardPost = { id: "p-1", client_id: "c-1", post_key: "post:p-1", platform: "LinkedIn", format: "carousel", copy: COPY };
  const opts = { actAs: "u-1", actor: "schedule" as const, executionId: "job-1" };
  const deps = (answers: Array<{ text: string; stopped?: string | null }>): CardDeps & { prompts: string[] } => {
    const prompts: string[] = [];
    return {
      prompts,
      write: vi.fn(async (prompt: string) => { prompts.push(prompt); const a = answers.shift()!; return { text: a.text, stopped: a.stopped ?? null }; }),
      faces: vi.fn(async () => ({ ...measure }) as never),
      render: vi.fn(async () => new Uint8Array([137, 80, 78, 71])),
    };
  };

  it("names the site by its name and its address without www", () => {
    expect(cardSite("Social Strategy Hub", "https://www.socialstrategyhub.com/blog")).toEqual({ name: "Social Strategy Hub", domain: "socialstrategyhub.com" });
    expect(cardSite("", "example.org")).toEqual({ name: "example.org", domain: "example.org" });
    expect(cardSite("Site", "not a url")).toEqual({ name: "Site", domain: null });
  });

  it("writes the words once more with the problems named, and gives up after the second try", async () => {
    const bad = JSON.stringify({ slides: [CAROUSEL[0], { kind: "stat", kicker: "Budget", figure: "$150K", label: "budget" }, CAROUSEL[3]] });
    const d = deps([{ text: bad }, { text: JSON.stringify({ slides: CAROUSEL }) }]);
    expect(await writeSlides(post, { name: "Hub", domain: null }, opts, d)).toEqual(CAROUSEL);
    expect(d.prompts[1]).toContain(`Slide 2: "$150k" is not written that way in the post.`);

    const worse = deps([{ text: bad }, { text: "", stopped: "cut_off" }]);
    await expect(writeSlides(post, { name: "Hub", domain: null }, opts, worse)).rejects.toThrow(new CardError("The card words did not pass their checks: The answer stopped short (cut_off)."));
    await expect(writeSlides({ ...post, copy: " " }, { name: "Hub", domain: null }, opts, deps([]))).rejects.toBeInstanceOf(CardError);
  });

  it("saves one picture a slide and makes them the post's design in use, keeping a saved copy edit", async () => {
    const uploads: string[] = [];
    const { db: base, calls } = fakeDb((call: FakeCall) => {
      if (call.table === "clients") return { data: { name: "Social Strategy Hub", website_url: "https://socialstrategyhub.com", brand_identity: { primary_color: "#1a1a2e", accent_color: "#e85d40", font_family: "Inter" } } };
      if (call.table === "post_iterations" && op(call, "insert")) return { data: { id: "it-new" } };
      // In use: an earlier design with a picture, and a saved copy edit with none.
      if (call.table === "post_iterations") return { data: [{ id: "it-old", media_urls: ["https://cdn.example.com/old.png"] }, { id: "it-copy", media_urls: null }] };
      return { data: null };
    });
    const db = {
      ...base,
      storage: { from: (bucket: string) => ({
        upload: async (path: string) => { uploads.push(`${bucket}/${path}`); return { error: null }; },
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://cdn.example.com/${bucket}/${path}` } }),
      }) },
    };
    const d = deps([{ text: JSON.stringify({ slides: CAROUSEL }) }]);
    expect(await makeCards(db, post, opts, d)).toEqual({ iterationId: "it-new", slides: 4 });

    expect(uploads).toHaveLength(4);
    expect(uploads[0]).toMatch(/^generated-media\/c-1\/satellite-cards\/p-1\/[a-z0-9]+\/1\.png$/);
    expect(d.faces).toHaveBeenCalledWith(db, "Inter");
    // The new design is added first, so the post is never left without one.
    const order = calls.filter((c) => c.table === "post_iterations").map((c) => (op(c, "insert") ? "insert" : op(c, "update") ? "update" : "read"));
    expect(order).toEqual(["insert", "read", "update"]);
    const off = calls.find((c) => c.table === "post_iterations" && op(c, "update"))!;
    expect(op(off, "update")).toEqual([{ is_selected: false }]);
    expect(op(off, "in")).toEqual(["id", ["it-old"]]);
    const added = calls.find((c) => c.table === "post_iterations" && op(c, "insert"))!;
    expect(op(added, "insert")![0]).toEqual({
      client_id: "c-1", calendar_post_key: "post:p-1", platform: "LinkedIn", post_copy: COPY, format: "carousel", source: "calendar",
      media_urls: uploads.map((u) => `https://cdn.example.com/${u}`), variant_angle: "Design option 1", concept: "Text cards", is_selected: true, created_by: "u-1",
    });
    const read = calls.find((c) => c.table === "post_iterations" && op(c, "select") && !op(c, "insert"))!;
    expect(eqs(read)).toEqual({ client_id: "c-1", calendar_post_key: "post:p-1", is_selected: true });
    expect(op(read, "neq")).toEqual(["id", "it-new"]);
  });

  it("changes nothing on the post when the words cannot be written", async () => {
    const { db, calls } = fakeDb((call: FakeCall) => (call.table === "clients" ? { data: { name: "Hub", website_url: null, brand_identity: null } } : { data: null }));
    await expect(makeCards(db, post, opts, deps([{ text: "no" }, { text: "still no" }]))).rejects.toBeInstanceOf(CardError);
    expect(calls.map((c) => c.table)).toEqual(["clients"]);
  });
});
