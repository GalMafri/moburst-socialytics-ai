// @vitest-environment node
// The shape of a person's image (6 Dec 2026, owner: images "fully off-brand for that person"; every post image was 16:9
// while Gilad Bechar posts square cards). A card takes the shape of the person's own graphics, an AI photo the shape of
// their photos, an article cover the cover's shape.
import { describe, expect, it } from "vitest";
import { commonAspect, personAspect, snapAspect } from "../../functions/_shared/design-prompts/personShape.ts";

describe("snapAspect", () => {
  it("takes the nearest shape a post image can have", () => {
    expect(snapAspect(1080, 1080)).toBe("1:1");
    expect(snapAspect(1200, 1200)).toBe("1:1");
    expect(snapAspect(1080, 1350)).toBe("4:5");
    expect(snapAspect(1080, 1920)).toBe("4:5");
    expect(snapAspect(1200, 627)).toBe("16:9");
    expect(snapAspect(1600, 1200)).toBe("4:3");
    expect(snapAspect(0, 100)).toBeNull();
  });
});

describe("commonAspect", () => {
  it("is the shape most of the pictures share, the first one's on a tie, null with none", () => {
    expect(commonAspect([[1080, 1080], [1200, 627], [1200, 1200]])).toBe("1:1");
    expect(commonAspect([[1200, 627], [1080, 1080]])).toBe("16:9");
    expect(commonAspect([null, null])).toBeNull();
    expect(commonAspect([])).toBeNull();
  });
});

describe("personAspect", () => {
  const sq: Array<[number, number]> = [[1080, 1080], [1080, 1080], [1200, 627]];
  it("gives a card the shape of the person's own graphics", () => {
    expect(personAspect({ kind: "post", style: "card", refSizes: sq, photoAspect: null, fallback: "16:9" })).toBe("1:1");
  });
  it("keeps the surface's shape for a person with no graphics", () => {
    expect(personAspect({ kind: "post", style: "card", refSizes: [], photoAspect: "4:5", fallback: "16:9" })).toBe("16:9");
  });
  it("gives an AI photo the shape of the person's photos, else the surface's", () => {
    expect(personAspect({ kind: "post", style: "photo", refSizes: sq, photoAspect: "4:5", fallback: "16:9" })).toBe("4:5");
    expect(personAspect({ kind: "post", style: "photo", refSizes: sq, photoAspect: "9:16", fallback: "16:9" })).toBe("16:9");
    expect(personAspect({ kind: "post", style: "photo", refSizes: sq, photoAspect: null, fallback: "16:9" })).toBe("16:9");
  });
  it("keeps an article cover the cover's shape", () => {
    expect(personAspect({ kind: "article", style: "card", refSizes: sq, photoAspect: "4:5", fallback: "16:9" })).toBe("16:9");
  });
});
