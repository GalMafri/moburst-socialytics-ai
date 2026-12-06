import { describe, expect, it } from "vitest";
import { traitParts } from "@/lib/traitParts";

describe("a learned trait as parts a tile shows at a glance", () => {
  it("pulls quoted openings out as examples and keeps the rest as points", () => {
    const p = traitParts("Typically starts with a personal reflective or appreciative statement ('I often read...', 'One of the things I appreciate most...', 'What an honor...', 'Grateful to see...'). Sometimes starts with a stark problem framing about housing, homelessness or loneliness.");
    expect(p.examples).toEqual(["I often read...", "One of the things I appreciate most...", "What an honor...", "Grateful to see..."]);
    expect(p.points).toEqual([
      "Typically starts with a personal reflective or appreciative statement.",
      "Sometimes starts with a stark problem framing about housing, homelessness or loneliness.",
    ]);
    expect(p.figure).toBeNull();
  });

  it("gives a word range as one figure, and drops its bracket", () => {
    const p = traitParts("About 3 to 8 sentences (roughly 60 to 150 words). Link and announcement posts are shorter.");
    expect(p.figure).toBe("60–150 words");
    expect(p.points).toEqual(["About 3 to 8 sentences.", "Link and announcement posts are shorter."]);
  });

  it("splits a long description into its sentences and never takes an apostrophe for a quote", () => {
    const p = traitParts("Short prose paragraphs that move from a specific anecdote or statistic, to its larger meaning. Data occasionally appears as a brief arrow-style list. The person's own words lead.");
    expect(p.examples).toEqual([]);
    expect(p.points).toHaveLength(3);
    expect(p.points[2]).toBe("The person's own words lead.");
  });

  it("keeps words that sit beside quotes in a bracket", () => {
    const p = traitParts("Opens with a question (for example 'Why now?').");
    expect(p.examples).toEqual(["Why now?"]);
    expect(p.points.join(" ")).toContain("for example");
  });
});
