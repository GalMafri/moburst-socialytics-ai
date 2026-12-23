import { describe, expect, it } from "vitest";
import { STORY_NOT_SCHEDULABLE, publishProblems, sentAsPdf } from "../../../functions/_shared/sprout/publishRules";

const ready = { text: "Captains pay last.", mediaUrls: ["https://x.supabase.co/storage/v1/object/public/generated-media/c1/final.png"] };

describe("publishProblems and Stories", () => {
  it("answers a Story with how it is posted instead, on Instagram and on Facebook", () => {
    expect(STORY_NOT_SCHEDULABLE).toBe("Stories can't be scheduled through Sprout. Post this one from the Instagram or Facebook app, or Meta Business Suite.");
    for (const network of ["instagram", "fb_instagram_account", "facebook", "Instagram"]) {
      expect(publishProblems({ ...ready, network, format: "Story" }), network).toEqual([STORY_NOT_SCHEDULABLE]);
    }
  });

  it("leaves every other post to the network's own rules", () => {
    expect(publishProblems({ ...ready, network: "instagram", format: "Single image" })).toEqual([]);
    expect(publishProblems({ ...ready, network: "instagram" })).toEqual([]);
    // A post called Story on another network is checked as it always was.
    expect(publishProblems({ ...ready, network: "linkedin", format: "Story" })).toEqual([]);
  });
});

describe("a LinkedIn carousel goes as one PDF", () => {
  const slides = (n: number) => Array.from({ length: n }, (_, i) => `https://x.supabase.co/storage/v1/object/public/generated-media/c1/${i}.png`);

  it("is a carousel or document of images on LinkedIn, whatever its format is called", () => {
    for (const format of ["Carousel", "carousel", "document", "Document/PDF", "Document carousel"]) {
      for (const network of ["LinkedIn", "linkedin_company"]) expect(sentAsPdf({ network, format, mediaUrls: slides(5) }), `${network} ${format}`).toBe(true);
    }
    expect(sentAsPdf({ network: "linkedin", format: "Single Image", mediaUrls: slides(2) })).toBe(false);
    expect(sentAsPdf({ network: "linkedin", format: null, mediaUrls: slides(2) })).toBe(false);
    expect(sentAsPdf({ network: "linkedin", format: "Carousel", mediaUrls: slides(1) })).toBe(false);
    expect(sentAsPdf({ network: "linkedin", format: "Carousel", mediaUrls: [...slides(1), "https://x.test/a.mp4"] })).toBe(false);
    expect(sentAsPdf({ network: "linkedin", format: "document", mediaUrls: ["https://x.test/a.pdf"] })).toBe(false);
    expect(sentAsPdf({ network: "instagram", format: "Carousel", mediaUrls: slides(5) })).toBe(false);
  });

  it("is not held to LinkedIn's nine images", () => {
    expect(publishProblems({ network: "linkedin", text: "t", format: "Carousel", mediaUrls: slides(12) })).toEqual([]);
    expect(publishProblems({ network: "linkedin", text: "t", format: "Carousel", mediaUrls: slides(31) })).toEqual(["31 slides are attached. A LinkedIn carousel takes up to 30."]);
    expect(publishProblems({ network: "linkedin", text: "t", format: "Single Image", mediaUrls: slides(12) })).toEqual(["12 files are attached. LinkedIn takes up to 9."]);
  });
});
