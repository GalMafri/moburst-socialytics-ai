// @vitest-environment node
// The format table (16 Dec 2026): what a video needs, by its format and its frame's shape.
import { describe, expect, it } from "vitest";
import { LONG_VIDEO_NOT_YET, orientationOf, videoFormat } from "../../../functions/_shared/video/formats";
import { captionsAss } from "../../../functions/_shared/video/compose";

describe("the format table", () => {
  it("a vertical Reel is made, 8 seconds, with the bottom 22% kept clear", () => {
    const f = videoFormat({ platform: "Instagram", format: "Reel" }, "vertical");
    expect(f).toMatchObject({ made: true, why: null, seconds: 8, safe: { top: 0.12, bottom: 0.22, left: 0.14, right: 0.14 }, title: { size: 0.055, floor: 0.042, rows: 4 } });
  });
  it("a YouTube long_video is not made and says why", () => {
    expect(videoFormat({ platform: "YouTube", format: "long_video" }, "landscape")).toMatchObject({ made: false, why: LONG_VIDEO_NOT_YET });
    expect(videoFormat({ platform: "YouTube", format: "Short" }, "vertical").made).toBe(true);
  });
  it("a LinkedIn square video takes the square sizes", () => {
    expect(orientationOf({ width: 1080, height: 1080 })).toBe("square");
    expect(orientationOf({ width: 1080, height: 1920 })).toBe("vertical");
    expect(orientationOf({ width: 1920, height: 1080 })).toBe("landscape");
    expect(videoFormat({ platform: "LinkedIn", format: "Video" }, "square")).toMatchObject({ safe: { top: 0.06, bottom: 0.06, left: 0.06, right: 0.06 }, title: { size: 0.06, floor: 0.045, rows: 4 } });
  });
  it("captions on a 1920 frame are 80 and 100 px, from the table", () => {
    const f = videoFormat({}, "vertical");
    expect(Math.round(f.captions.lines * 1080)).toBe(80);
    expect(Math.round(f.captions.words * 1080)).toBe(100);
    const style = { captions: "lines" as const, caption_style: "", caption_font: "Inter", caption_color: "#ffffff", highlight_color: "", caption_position: "bottom" };
    expect(captionsAss([{ word: "Hi", start: 0, end: 1 }], style)).toContain("Style: Cap,Inter,80,");
    expect(captionsAss([{ word: "Hi", start: 0, end: 1 }], { ...style, captions: "words" })).toContain("Style: Cap,Inter,100,");
  });
});
