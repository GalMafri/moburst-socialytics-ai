// The post inside a frame like its platform's feed post (Lital, 17 Dec 2026):
// the frame and the media's shape follow the platform and the format; long copy
// folds behind "see more"; several designs are slides with dots; a clip has controls.
import React from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { PlatformPostFrame, foldedCopy, frameFor, platformOf } from "@/components/approval/PlatformPostFrame";

const account = { name: "Kitcaster", logoUrl: "https://m/logo.png", logoBackground: "#ffffff" };
const img = (n: string) => ({ url: `https://m/${n}.png`, kind: "image" as const });
const base = { platform: "Instagram", platformKey: "instagram", format: "Single image", isStory: false, textOnly: false, time: "9:00 AM EST", copy: "Short copy", hashtags: ["#winter"], media: [img("a")] };
const draw = (over: Record<string, unknown> = {}) => render(<PlatformPostFrame post={{ ...base, ...over }} account={account} />);

describe("which frame and shape a post gets", () => {
  it.each([
    [{ platform: "Instagram", platformKey: "instagram", format: "Single image" }, "instagram", "feed", "portrait"],
    [{ platform: "Instagram", platformKey: "instagram", format: "Reel" }, "instagram", "overlay", "tall"],
    [{ platform: "Instagram", platformKey: "instagram", format: "Story", isStory: true }, "instagram", "overlay", "tall"],
    [{ platform: "LinkedIn", platformKey: "linkedin", format: "Single image" }, "linkedin", "feed", "natural"],
    [{ platform: "Facebook", platformKey: "facebook", format: "Single image" }, "facebook", "feed", "natural"],
    [{ platform: "TikTok", platformKey: "tiktok", format: "Video" }, "tiktok", "overlay", "tall"],
    [{ platform: "YouTube", platformKey: "youtube", format: "Video" }, "youtube", "feed", "wide"],
    [{ platform: "YouTube", platformKey: "youtube", format: "Short" }, "youtube", "overlay", "tall"],
    [{ platform: "X", platformKey: "x", format: "Single image" }, "x", "feed", "natural"],
    [{ platform: "Pinterest", platformKey: "pinterest", format: "Single image" }, "generic", "feed", "natural"],
  ])("%j", (post, platform, layout, shape) => {
    expect(frameFor(post as any)).toEqual({ platform, layout, shape });
  });

  it("reads X from either name", () => {
    expect(platformOf({ platform: "Twitter", platformKey: "" })).toBe("x");
    expect(platformOf({ platform: "X", platformKey: "x" })).toBe("x");
  });

  it("draws the media at that shape", () => {
    const { unmount } = draw();
    expect(screen.getByTestId("frame-media").className).toContain("aspect-[4/5]");
    unmount();
    const wide = draw({ platform: "YouTube", platformKey: "youtube", format: "Video", media: [{ url: "https://m/v.mp4", kind: "video" }] });
    expect(wide.container.querySelector("[data-frame='youtube']")).not.toBeNull();
    expect(screen.getByTestId("frame-media").className).toContain("aspect-video");
    wide.unmount();
    draw({ platform: "TikTok", platformKey: "tiktok", format: "Video" });
    expect(screen.getByTestId("frame-media").className).toContain("aspect-[9/16]");
  });

  it("leaves a LinkedIn image at its own ratio", () => {
    draw({ platform: "LinkedIn", platformKey: "linkedin" });
    const box = screen.getByTestId("frame-media");
    expect(box.className).not.toMatch(/aspect-/);
    expect(box.getAttribute("data-shape")).toBe("natural");
  });
});

describe("the account, the copy and the hashtags", () => {
  it("names the client as the account", () => {
    draw();
    expect(screen.getByText("Kitcaster")).toBeInTheDocument();
    expect(document.querySelector("[data-frame-avatar] img")?.getAttribute("src")).toBe("https://m/logo.png");
    expect(screen.getByText("#winter")).toBeInTheDocument();
  });

  it("shows short copy whole and no fold", () => {
    draw();
    expect(screen.getByText("Short copy")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "see more" })).toBeNull();
  });

  it("folds long copy behind see more and opens it", () => {
    const long = `${"A long sentence about the product launch. ".repeat(12)}The very end.`;
    draw({ platform: "LinkedIn", platformKey: "linkedin", copy: long });
    expect(screen.queryByText(/The very end\./)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "see more" }));
    expect(screen.getByText(/The very end\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "see less" }));
    expect(screen.queryByText(/The very end\./)).toBeNull();
  });

  it("folds at a whole word and not at all when it fits", () => {
    expect(foldedCopy("one two three", 100)).toBeNull();
    expect(foldedCopy("alpha beta gamma delta epsilon", 14)).toBe("alpha beta");
  });

  it("invents no numbers", () => {
    draw({ platform: "LinkedIn", platformKey: "linkedin" });
    expect(document.body.textContent).not.toMatch(/\d+\s*(likes|comments|views|shares)/i);
  });
});

describe("the media", () => {
  it("shows several designs as slides with dots, and moves between them", () => {
    draw({ media: [img("a"), img("b"), img("c")] });
    const box = screen.getByTestId("frame-media");
    expect(box.querySelectorAll("[data-slide]")).toHaveLength(3);
    const dots = () => Array.from(within(box).getByTestId("frame-dots").querySelectorAll("[data-dot]")).map((d) => d.getAttribute("data-active"));
    expect(dots()).toEqual(["true", "false", "false"]);
    fireEvent.click(screen.getByRole("button", { name: "Next slide" }));
    expect(dots()).toEqual(["false", "true", "false"]);
    fireEvent.click(screen.getByRole("button", { name: "Previous slide" }));
    expect(dots()).toEqual(["true", "false", "false"]);
  });

  it("gives a clip controls", () => {
    draw({ platform: "LinkedIn", platformKey: "linkedin", media: [{ url: "https://m/k2.mp4", kind: "video" }] });
    const video = document.querySelector("video[src='https://m/k2.mp4']") as HTMLVideoElement;
    expect(video).not.toBeNull();
    expect(video.hasAttribute("controls")).toBe(true);
  });

  it("says so when a design will not load", () => {
    draw();
    fireEvent.error(document.querySelector("img[src='https://m/a.png']")!);
    expect(screen.getByText("This design is no longer available.")).toBeInTheDocument();
  });

  it("draws a text post with no media", () => {
    draw({ platform: "LinkedIn", platformKey: "linkedin", textOnly: true, media: [] });
    expect(screen.queryByTestId("frame-media")).toBeNull();
    expect(screen.getByText("Short copy")).toBeInTheDocument();
  });

  // 17 Dec 2026, live: a LinkedIn video post with no design yet showed an empty grey box.
  it("says a tall post with no design yet has none, instead of an empty box", () => {
    draw({ platform: "LinkedIn", platformKey: "linkedin", format: "Reel or short video", media: [] });
    expect(screen.getByTestId("frame-media")).toHaveTextContent("No design yet");
  });
});
