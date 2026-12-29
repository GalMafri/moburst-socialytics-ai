// @vitest-environment node
import { describe, expect, it } from "vitest";
import { acceptedFiles, acceptedLine, fileKind, ownDesignProblems, type OwnFile } from "../../functions/design-request/ownDesign";

const MB = 1024 * 1024;
const file = (name: string, type: string, over: Partial<OwnFile> = {}): OwnFile => ({ name, type, size: MB, ...over });
const png = (n = 1) => file(`${n}.png`, "image/png");
const mp4 = (over: Partial<OwnFile> = {}) => file("film.mp4", "video/mp4", over);
const pdf = file("deck.pdf", "application/pdf");
const instagram = { platform: "Instagram", format: "Carousel" };
const linkedin = { platform: "LinkedIn", format: "Document" };

describe("what a file is", () => {
  it("is read from its type, and from its name only when it has none", () => {
    expect(fileKind({ name: "a.JPEG", type: "image/jpeg" })).toEqual({ kind: "image", ext: "jpg" });
    expect(fileKind({ name: "a.mov", type: "" })).toEqual({ kind: "video", ext: "mov" });
    expect(fileKind({ name: "a.png", type: "text/html" })).toBeNull();
    expect(fileKind({ name: "a.svg", type: "image/svg+xml" })).toBeNull();
  });
  it("is offered as the post's network takes it: a PDF on LinkedIn only", () => {
    expect(acceptedFiles("LinkedIn")).toContain("application/pdf");
    expect(acceptedFiles("Instagram")).not.toContain("application/pdf");
    expect(acceptedLine("Instagram")).toBe("PNG or JPG images, or an MP4 or MOV video.");
  });
});

describe("what a post takes", () => {
  it("is one image, several images, one video, and a PDF on LinkedIn", () => {
    expect(ownDesignProblems(instagram, [png()])).toEqual([]);
    expect(ownDesignProblems(instagram, [png(1), png(2), png(3)])).toEqual([]);
    expect(ownDesignProblems({ platform: "Instagram", format: "Reel" }, [mp4({ seconds: 20 })])).toEqual([]);
    expect(ownDesignProblems(linkedin, [pdf], 12)).toEqual([]);
  });
  it.each([
    ["a PDF on Instagram", instagram, [pdf], "A PDF can only go on a LinkedIn post."],
    ["a PDF beside other files", linkedin, [pdf, png()], "Upload the PDF on its own."],
    ["a video beside an image", instagram, [mp4(), png()], "Upload one video on its own."],
    ["an image that is too large", instagram, [file("big.png", "image/png", { size: 21 * MB })], "big.png is over 20 MB, the largest image this post takes."],
    ["an Instagram video over Sprout's limit", instagram, [mp4({ size: 301 * MB })], "film.mp4 is over 300 MB, the largest video this post takes."],
    ["a video that is too long", { platform: "LinkedIn", format: "Video" }, [mp4({ seconds: 601 })], "film.mp4 is longer than 10 minutes, the longest video LinkedIn takes."],
    ["a video that is too short", { platform: "Instagram", format: "Reel" }, [mp4({ seconds: 2 })], "film.mp4 is shorter than 3 seconds, the shortest video Instagram takes."],
    ["two images on a Story", { platform: "Instagram", format: "Story" }, [png(1), png(2)], "A Story is one image or one video."],
  ])("is not %s, and says so", (_what, post, files, said) => {
    expect(ownDesignProblems(post, files)).toContain(said);
  });
  it("names a file it cannot use", () => {
    expect(ownDesignProblems(instagram, [file("logo.gif", "image/gif")])).toEqual(["logo.gif can't be used here. This post takes PNG or JPG images, or an MP4 or MOV video."]);
  });
  it("is a PDF of up to 30 pages", () => {
    expect(ownDesignProblems(linkedin, [pdf], 31)).toEqual(["The PDF has 31 pages. This post takes up to 30."]);
  });
});

describe("what a post on both Facebook and Instagram takes", () => {
  const shared = { platform: "Facebook", format: "Reel", also_on: "Instagram" };
  it("is only what both take, whichever is its main platform", () => {
    const long = [mp4({ size: 301 * MB, seconds: 20 })];
    expect(ownDesignProblems({ platform: "Facebook", format: "Reel" }, long)).toEqual([]);
    expect(ownDesignProblems(shared, long)).toEqual(["film.mp4 is over 300 MB, the largest video this post takes."]);
    expect(ownDesignProblems({ platform: "Facebook", format: "Reel", _alsoOn: "Instagram" }, long)).toHaveLength(1);
  });
  it("says a problem both have once", () => {
    const many = Array.from({ length: 11 }, (_, i) => png(i));
    const one = ownDesignProblems({ platform: "Instagram", format: "Carousel" }, many);
    const both = ownDesignProblems({ platform: "Instagram", format: "Carousel", also_on: "Facebook" }, many);
    expect(both).toContain(one[0]);
    expect(new Set(both).size).toBe(both.length);
  });
});
