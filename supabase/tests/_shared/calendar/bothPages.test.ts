import { describe, expect, it } from "vitest";
import { canShare, isOnPage, otherPage, pagesOf, pagesWords } from "../../../functions/_shared/calendar/bothPages";

describe("which pages a post goes to", () => {
  it("pairs only Facebook with Instagram", () => {
    expect(otherPage("Instagram")).toBe("Facebook");
    expect(otherPage("facebook")).toBe("Instagram");
    for (const p of ["LinkedIn", "X", "TikTok", "", null, undefined]) expect(otherPage(p)).toBeNull();
  });

  it("gives a shared post both pages, its main one first, from a row or from the board's post", () => {
    expect(pagesOf({ platform: "Instagram", also_on: "Facebook" })).toEqual(["Instagram", "Facebook"]);
    expect(pagesOf({ platform: "Facebook", _alsoOn: "Instagram" })).toEqual(["Facebook", "Instagram"]);
    expect(pagesWords({ platform: "Instagram", also_on: "Facebook" })).toBe("Instagram and Facebook");
    expect(isOnPage({ platform: "Instagram", also_on: "Facebook" }, "Facebook")).toBe(true);
  });

  it("leaves every other post on its one platform", () => {
    expect(pagesOf({ platform: "Instagram" })).toEqual(["Instagram"]);
    expect(pagesOf({ platform: "LinkedIn", also_on: "Facebook" })).toEqual(["LinkedIn"]);
    expect(pagesOf({ platform: "Instagram", also_on: "Instagram" })).toEqual(["Instagram"]);
    expect(pagesOf({})).toEqual([]);
    expect(pagesOf(null)).toEqual([]);
    expect(isOnPage({ platform: "Instagram" }, "Facebook")).toBe(false);
  });

  it("never shares a Story", () => {
    expect(canShare({ platform: "Instagram", format: "Story" })).toBe(false);
    expect(pagesOf({ platform: "Instagram", also_on: "Facebook", format: "Story" })).toEqual(["Instagram"]);
    expect(canShare({ platform: "Instagram", format: "Carousel" })).toBe(true);
    expect(canShare({ platform: "LinkedIn", format: "Carousel" })).toBe(false);
  });
});
