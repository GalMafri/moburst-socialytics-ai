import { describe, expect, it } from "vitest";
import { ideaAngle, pieceHeadline, postOpening } from "@/lib/thoughtLeadership";

const long = "When CMOs actually run the third-party citation audit, the bigger problem is usually being described wrongly by old reviews, comparisons and listicles.";

describe("a piece's headline stays short", () => {
  it("uses the opening line, then the title", () => {
    expect(pieceHeadline({ kind: "post", hook: "Hook", title: "Title", angle: long, topic: "t" })).toBe("Hook");
    expect(pieceHeadline({ kind: "article", hook: "Hook", title: "Title", angle: long, topic: "t" })).toBe("Title");
  });

  it("calls a long-angled idea by its topic and keeps the angle as its text", () => {
    const p = { kind: "post", hook: null, title: null, angle: long, topic: "AI search visibility" };
    expect(pieceHeadline(p)).toBe("AI search visibility");
    expect(ideaAngle(p)).toBe(long);
  });

  it("keeps a short angle as the headline and does not repeat it", () => {
    const p = { kind: "post", hook: null, title: null, angle: "Retention is a pricing problem", topic: "Growth" };
    expect(pieceHeadline(p)).toBe("Retention is a pricing problem");
    expect(ideaAngle(p)).toBeNull();
  });

  it("capitalises a lowercase topic", () => {
    expect(pieceHeadline({ kind: "post", hook: null, title: null, angle: long, topic: "leading remote teams" })).toBe("Leading remote teams");
  });
});

describe("the opening of a person's post", () => {
  it("is its first paragraph", () => {
    expect(postOpening("  Your algorithm learns what you reward.\n\nTell it more.")).toBe("Your algorithm learns what you reward.");
  });

  it("is the first sentence when the first paragraph runs long", () => {
    const rest = "And then the rest of a long paragraph goes on. ".repeat(8);
    expect(postOpening(`Most teams measure the wrong thing. ${rest}`)).toBe("Most teams measure the wrong thing.");
  });

  it("stops at a word when even the first sentence runs long", () => {
    const out = postOpening("word ".repeat(100).trim());
    expect(out.length).toBeLessThanOrEqual(241);
    expect(out.endsWith("word…")).toBe(true);
  });

  it("is empty for an empty post", () => {
    expect(postOpening("   ")).toBe("");
  });
});
