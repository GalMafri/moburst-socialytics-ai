// @vitest-environment node
// Which Satellite posts are videos (_shared/satellite/video.ts): the week's designs never start one and the API's
// redesign refuses one, so the rule must stay the one design-request uses to decide a design is a video.
import { describe, expect, it } from "vitest";
import { designKind } from "../../../functions/design-request/design/weekRules";
import { isVideoPost } from "../../../functions/_shared/satellite/video";

describe("isVideoPost", () => {
  it("tells a video post the same way design-request's designKind does", () => {
    const cases: Array<[string | null, string | null]> = [
      ["image", "Facebook"], ["carousel", "Instagram"], ["Reel", "Instagram"], ["video", "LinkedIn"], ["short", "YouTube"], [null, "TikTok"], [null, "YouTube"],
      ["image", "TikTok"], ["carousel", "TikTok"], ["document", "LinkedIn"], ["story", "Instagram"], ["text only", "LinkedIn"], [null, "Facebook"], ["Story video", "Facebook"],
    ];
    for (const [format, platform] of cases) expect(isVideoPost(format, platform), `${format} on ${platform}`).toBe(designKind(format, platform) === "video");
  });
});
