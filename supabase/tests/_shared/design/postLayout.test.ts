// @vitest-environment node
import { describe, expect, it } from "vitest";
import { designPrompt } from "../../../functions/_shared/canva/brief";
import { parsePostReading, postReadPrompt, readingFails } from "../../../functions/_shared/design/pipeline";
import { endedFor } from "../../../functions/design-worker/design/modelSteps";

const copy = ["Shop today."];
const words = ["Save 25%", "Ends Sunday"];
const read = (lines: string[]) => ({ lines, scene: [], sceneSpelled: true });
const json = (layout?: unknown) => JSON.stringify({ lines: copy, scene: [], scene_spelled: true, empty_cards: 0, layout });
const g = { brand_name: "Test", platform: "Feed", concept: "A green chair", background: "#251433" };

describe("preserve whole text blocks", () => {
  it.each([
    ["25% Save", "Ends Sunday"], ["Save 25", "Ends Sunday"], ["Save 25%", "Sunday Ends"],
    ["Ends 25%", "Save Sunday"], ["Save 25%", "Save 25%"],
  ])("rejects altered wording in %s and %s", (a, b) => {
    expect(readingFails(read([...copy, a, b]), copy, words)).toBe("words");
  });
  it("keeps punctuation, currency and signed amounts when more than one block is planned", () => {
    expect(readingFails(read(["Shop today", ...words]), copy, words)).toBe("words");
    expect(readingFails(read([...copy, "Pay 20", "Change 8%"]), copy, ["Pay $20", "Change -8%"])).toBe("words");
  });
  it("permits wrapping, repeated prefixes, distinct cards in a different order and typography changes", () => {
    expect(readingFails(read(["SAVE", "25%", "Shop", "today.", "Ends Sunday"]), copy, words)).toBeNull();
    expect(readingFails(read(["Start here", "Start", "Start"]), ["Start"], ["Start", "Start here"])).toBeNull();
    expect(readingFails(read(["IT’S TIME", "Go now", "Go now"]), ["It's time"], ["Go now", "Go now"])).toBeNull();
  });
});

describe("full post validation and targeted retry", () => {
  it("requires an actual layout decision on a full page, never on a cropped band", () => {
    expect(postReadPrompt("Test", true)).toContain('"layout"');
    expect(postReadPrompt("Test")).not.toContain('"layout"');
    for (const bad of [undefined, "yes", [], "constructor", "clear."]) expect(parsePostReading(json(bad))).toBeNull();
    expect(parsePostReading(json("clear"))?.layout).toBe("clear");
  });
  it.each(["clipped", "overlap", "misaligned", "low_contrast", "too_small", "bad_break"])("routes %s to a specific correction", (issue) => {
    const reading = parsePostReading(json(issue))!;
    expect(reading.layout).toBe(issue);
    const reason = "layout: " + reading.layout;
    expect(endedFor([reason])).toMatch(/readable/i);
    const prompt = designPrompt(g, copy, 3, undefined, words, [reason]);
    expect(prompt).not.toBe(designPrompt(g, copy, 3, undefined, words));
    expect(prompt).toContain("Correction");
  });
  it("protects consistent type and clear space on stills, Stories and carousel slides", () => {
    for (const prompt of [
      designPrompt(g, copy, 3), designPrompt({ ...g, surface: "story" }, copy, 3),
      designPrompt(g, copy, 3, { index: 1, count: 3, withCover: true }),
    ]) {
      expect(prompt).toMatch(/common left edge|single left edge/);
      expect(prompt).toContain("#251433");
      expect(prompt).toMatch(/phone size/);
    }
  });
  it("responds to the last fault without copying untrusted text, including video cards", () => {
    const history = ["layout: clipped", "ground: untrusted content"];
    const prompt = designPrompt(g, copy, 3, undefined, [], history);
    expect(prompt).toContain("Correction");
    expect(prompt).toContain("background");
    expect(prompt).not.toContain("untrusted content");
    expect(designPrompt({ ...g, video_card: "end" }, copy, 3, undefined, [], history)).toContain("Correction");
  });
});

it("addresses both layout and empty-card feedback in the same attempt", () => {
  const p=designPrompt(g, copy, 3, undefined, [], ["layout: low_contrast + empty"]);
  expect(p).toContain("strong light and dark separation");
  expect(p).toContain("empty panels");
});
