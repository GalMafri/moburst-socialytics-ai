// @vitest-environment node
// QA 2 Dec 2026, TL images ("look like shit"): a person's image prompt.
//   - the person's own "never" list and the standing rules are always in it, and last;
//   - one concept, one subject, no layout that asks for a chart, a diagram or two things;
//   - the look is a system, capped, never a scene to repeat;
//   - the words are a short exact headline, spelled out, or none at all;
//   - the frame is the right one for a post and for an article cover;
//   - layouts and references move from piece to piece.
import { describe, expect, it } from "vitest";
import { buildPersonImagePrompt, capText, spelled, STANDING_NEVER } from "../../functions/generate-post-image/design-prompts/personImagePrompt.ts";
import { imageHeadline, LAYOUTS, layoutFor } from "../../functions/thought-leadership-jobs/imageJob.ts";
import { platformDesignSpec } from "../../functions/_shared/design-prompts/aspect.ts";
import { rotateReferences } from "../../functions/_shared/design-prompts/personLook.ts";

const GILAD = {
  imagery_style: "Photorealistic chrome and electric-blue 3D still-lifes of polished spheres, cubes and glass, lit by hard studio light on a dark gradient. " + "Glossy reflections everywhere. ".repeat(40),
  color_usage: "Chrome, near-black and electric blue (#1A73E8) with no other hue.",
  typography_treatment: "One big all-caps heavy sans headline, tightly tracked, white.",
  composition_patterns: "A single object centred, headline over the top third.",
  mood_and_voice_visual: "Cold, precise, premium.",
  anti_patterns: "Never a logo on the object. Never people. Never flat illustration.",
  logo_and_marks_treatment: "A chrome monogram at the bottom right.",
};
const NERIA = {
  imagery_style: "Hand-cut paper collage in warm tones.",
  color_usage: "Warm cream, terracotta and one deep green.",
  anti_patterns: "No data charts. Never corporate. Never glossy stock imagery. The logo sits bottom left.",
};
const SPEC = platformDesignSpec("linkedin", "single_image");
const base = { concept: "Design the image of a LinkedIn post for a thought leadership piece. Topic: Agency model. Its point: Pitching less wins more work.", kind: "post" as const, headline: "Agency model", spec: SPEC };

describe("the person's own never list is always applied", () => {
  it.each([["Gilad", GILAD, ["Never people", "Never flat illustration"]], ["Neria", NERIA, ["No data charts", "Never corporate", "Never glossy stock imagery"]]])(
    "%s: every anti-pattern (marks sentences aside) and every standing rule is in the prompt, after the layout",
    (_n, synthesis, never) => {
      const out = buildPersonImagePrompt({ ...base, synthesis, layout: layoutFor(0, 0) });
      for (const rule of never) expect(out).toContain(rule);
      for (const rule of STANDING_NEVER) expect(out).toContain(rule);
      // A sentence about a logo is left out, as everywhere else: the image carries none.
      expect(out).not.toMatch(/logo sits|logo on the object/i);
      expect(out.indexOf("## Never")).toBeGreaterThan(out.indexOf("## Layout of this post"));
      expect(out.indexOf("## Never")).toBeGreaterThan(out.indexOf("## The person's look"));
    },
  );

  it("still carries the standing rules (no charts, no numbers) for a person with no look", () => {
    const out = buildPersonImagePrompt({ ...base, synthesis: null });
    expect(out).toMatch(/No charts, graphs, dashboards/);
    expect(out).toMatch(/clean, neutral editorial style/);
  });
});

describe("one concept, one subject", () => {
  const out = buildPersonImagePrompt({ ...base, synthesis: GILAD, layout: layoutFor(2, 0) });

  it("asks for one focal subject and sends the idea once", () => {
    expect(out).toMatch(/ONE focal subject/);
    expect(out.match(/Pitching less wins more work/g)).toHaveLength(1);
  });

  it("does not use the calendar's LinkedIn playbook, which asked for data-viz and a data point", () => {
    expect(out).not.toMatch(/data-viz|data point|1\.91:1|Platform & format playbook/i);
  });

  it("does not contradict itself on text: no text budget of three elements, no call-to-action", () => {
    expect(out).not.toMatch(/at most three text elements|supporting line, one call-to-action|accent colour/i);
  });

  it("no layout asks for a chart, a diagram, two halves or two objects", () => {
    for (const l of LAYOUTS) expect(l).not.toMatch(/diagram|chart|\bgraphs?\b|halves|two (objects|things|paths)|before and after|side by side|contrast/i);
    for (const l of LAYOUTS) expect(l).toMatch(/one subject/i);
  });
});

describe("the look is a system, capped, and carries no hex or marks", () => {
  const out = buildPersonImagePrompt({ ...base, synthesis: GILAD });

  it("caps a long field and frames the look as how images are made, never what is in them", () => {
    const imagery = out.slice(out.indexOf("### Medium and imagery"), out.indexOf("### Colour"));
    expect(imagery.length).toBeLessThan(520);
    expect(out).toMatch(/a system, not a scene/);
    expect(out).toMatch(/Do not reuse any object, scene or prop/);
    expect(out.length).toBeLessThan(4200);
  });

  it("strips hex codes and logo and monogram sentences", () => {
    expect(out).not.toMatch(/#[0-9A-Fa-f]{3,8}\b/);
    expect(out.split("## Never")[0]).not.toMatch(/monogram/i);
  });

  it("capText cuts at a sentence end", () => {
    expect(capText("One. Two is longer. Three goes on and on and on.", 22)).toBe("One. Two is longer.");
  });
});

describe("the words in the image", () => {
  it("a headline is quoted, spelled out letter by letter, and the only words", () => {
    const out = buildPersonImagePrompt({ ...base, synthesis: GILAD });
    expect(out).toContain('"Agency model"');
    expect(out).toContain(spelled("Agency model"));
    expect(spelled("Agency model")).toBe("A-G-E-N-C-Y  M-O-D-E-L");
    expect(out).toMatch(/No other words, numbers, labels, captions/);
    expect(out).toContain("### Typography");
  });

  it("with no headline the image has no words at all and no typography instruction", () => {
    const out = buildPersonImagePrompt({ ...base, headline: null, synthesis: GILAD });
    expect(out).toMatch(/no words, letters or numbers at all/);
    expect(out).not.toContain("### Typography");
    expect(out).not.toMatch(/Spell it exactly/);
  });

  // 6 Dec 2026, owner: images "fully off-brand for that person"; most carried the topic's name ("Agency model") as their words.
  it("imageHeadline keeps a short hook or title (up to seven words), and never the topic", () => {
    const p = (o: Record<string, unknown>) => ({ kind: "post" as const, title: null, hook: null, topic: null, ...o });
    expect(imageHeadline(p({ hook: "I stopped trusting alert counts. Here is why it matters to me and to you.", topic: "Incident response" }))).toBe("I stopped trusting alert counts");
    expect(imageHeadline(p({ hook: "Most agencies pitch for free too often.", topic: "Agency model" }))).toBe("Most agencies pitch for free too often");
    expect(imageHeadline(p({ hook: "After eleven years of pitching for free I finally changed how my agency wins new work.", topic: "Agency model" }))).toBeNull();
    expect(imageHeadline(p({ hook: null, topic: "Agency model" }))).toBeNull();
    expect(imageHeadline(p({ kind: "article", title: "The case for fewer pitches", hook: "Long hook that is not used for articles at all today." }))).toBe("The case for fewer pitches");
    expect(imageHeadline(p({ hook: "#launch 🚀🚀", topic: null }))).toBeNull();
  });

  // 16 Dec 2026: Neria Baruch's image read "Scaling Monopoly GO", the hook cut at the "!" of the game's name.
  it("imageHeadline ends a sentence only where a new one starts, never at a '!' inside a name", () => {
    const p = (o: Record<string, unknown>) => ({ kind: "post" as const, title: null, hook: null, topic: null, ...o });
    expect(imageHeadline(p({ hook: "Scaling Monopoly GO! from under 1 million to over 15 million followers convinced me that growth lives in the community." }))).toBeNull();
    expect(imageHeadline(p({ hook: "It works for us. Really." }))).toBe("It works for us");
    expect(imageHeadline(p({ hook: "Why? Because nobody asked the residents first." }))).toBeNull();
    // A script with no capitals still splits at its first sentence.
    expect(imageHeadline(p({ hook: "דיור בר השגה הוא תשתית. כך אנחנו מודדים אותו היום בכל פרויקט שלנו." }))).toBe("דיור בר השגה הוא תשתית");
  });
});

describe("the frame fits the kind", () => {
  it("a post is a 16:9 feed image", () => {
    const out = buildPersonImagePrompt({ ...base, synthesis: GILAD });
    expect(out).toContain("16:9 picture");
    expect(out).toMatch(/LinkedIn post/);
    expect(out).not.toMatch(/thumbnail/);
  });

  it("an article cover has its own spec, kept central for the crop and the small thumbnail", () => {
    const cover = platformDesignSpec("linkedin", "article");
    expect(cover.label).toBe("a LinkedIn article cover");
    expect(cover.aspect).toBe("16:9");
    expect(cover.safe.top).toBeGreaterThan(SPEC.safe.top);
    const out = buildPersonImagePrompt({ ...base, kind: "article", spec: cover, synthesis: GILAD });
    expect(out).toMatch(/cover of an article/);
    expect(out).toMatch(/small thumbnail/);
  });
});

describe("variation from piece to piece", () => {
  it("six neighbouring pieces get six different layouts that reach the prompt", () => {
    const outs = [0, 1, 2, 3, 4, 5].map((i) => buildPersonImagePrompt({ ...base, synthesis: GILAD, layout: layoutFor(i, 0) }));
    expect(new Set(outs.map((o) => o.split("## Layout of this post\n")[1].split("\n")[0])).size).toBe(6);
  });

  it("each piece sees three references, a different three for the next piece", () => {
    const refs = ["a", "b", "c", "d", "e"];
    const seen = [0, 1, 2, 3, 4].map((s) => rotateReferences(refs, s));
    for (const r of seen) expect(r).toHaveLength(3);
    expect(new Set(seen.map((r) => r.join(""))).size).toBe(5);
    expect(rotateReferences(["a", "b"], 7)).toEqual(["a", "b"]);
    expect(rotateReferences(refs, -1)).toHaveLength(3);
  });
});
