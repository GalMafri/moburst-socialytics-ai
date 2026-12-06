// 6 Dec 2026: Jonathan Wolf's thought leadership image came back as a LinkedIn
// screenshot (a search bar, an icon row and arrows around the picture). The prompt
// said "a LinkedIn post", "LinkedIn's own interface covers the top" and listed
// "search bars, buttons, tab bars, icon rows" as things never to draw. Image models
// paint the nouns they are given, negated or not. No image prompt names a platform's
// interface or any of its parts; each says what the picture is instead.
import { describe, expect, it } from "vitest";
import { buildPersonImagePrompt, STANDING_NEVER } from "../../../supabase/functions/generate-post-image/design-prompts/personImagePrompt";
import { buildImagePrompt } from "../../../supabase/functions/generate-post-image/design-prompts/buildImagePrompt";
import { platformDesignSpec } from "../../../supabase/functions/_shared/design-prompts/aspect";
import { correctionFor } from "../../../supabase/functions/_shared/design-prompts/correction";
import { creativeImagePrompt, creativeVideoPrompt, parseCreativePlan } from "../../../supabase/functions/_shared/design-prompts/creativePlan";
import { NEUTRAL_PERSON_STYLE, NO_PEOPLE_RULE } from "../../../supabase/functions/_shared/design-prompts/personLook";

const UI_WORDS = /\binterface|search bar|input field|tab bar|icon (row|column)|\bbuttons?\b|screenshot|app frame|reply bar|profile name|duration badge|\bnavigation\b|\bnav bar\b|\btoolbar\b|\bbrowser\b/i;

const SURFACES: Array<[string | null, string | null]> = [
  ["LinkedIn", "Single Image"], ["LinkedIn", "article"], ["LinkedIn", "Carousel"], ["Instagram", "Single Image"], ["Instagram", "Story"],
  ["Facebook", "Story"], ["Instagram", "Reel/Video"], ["TikTok", "Video"], ["YouTube", "Video"], ["YouTube", "Thumbnail"], ["Pinterest", "Pin"],
  ["X", "Single Image"], [null, "banner"], [null, null],
];

describe("no image prompt names an interface or its parts", () => {
  it.each(SURFACES)("the frame note for %s %s", (platform, format) => {
    expect(platformDesignSpec(platform, format).note).not.toMatch(UI_WORDS);
  });

  it("a person's image, with no look and with a learned look, for a post and an article", () => {
    for (const kind of ["post", "article"] as const) {
      for (const synthesis of [null, { imagery_style: "Flat editorial illustration", color_usage: "Cream and green", anti_patterns: "Never glossy." }]) {
        const out = buildPersonImagePrompt({ concept: "Design the image of a post. Topic: transit. Its point: time is a kind of affordability.", kind, headline: "Time is affordability", synthesis, layout: "Centre the one subject.", spec: platformDesignSpec("linkedin", kind === "article" ? "article" : "single_image") });
        expect(out).not.toMatch(UI_WORDS);
        expect(out).not.toMatch(/linkedin/i);
      }
    }
    for (const rule of [...STANDING_NEVER, NEUTRAL_PERSON_STYLE, NO_PEOPLE_RULE]) expect(rule).not.toMatch(UI_WORDS);
  });

  it("a company post image with a strong brand", () => {
    const out = buildImagePrompt({
      basePrompt: "A launch announcement",
      platform: "LinkedIn",
      format: "Single Image",
      brandIdentity: { primary_color: "#FF5733", visual_style: "Bold" },
      synthesis: { imagery_style: "Editorial photography", composition_patterns: "Asymmetric", color_usage: "Orange and black", anti_patterns: "Never stock photos." },
      post: { copy: "We launched." },
    });
    expect(out).not.toMatch(UI_WORDS);
  });

  it("the retry correction after an off-brand image", () => {
    expect(correctionFor({ off_brand: true } as never, {})).not.toMatch(UI_WORDS);
  });

  it("the reference creative's frame and video prompts", () => {
    const frames = Array.from({ length: 3 }, (_, i) => ({ headline: `Message ${i}`, subject: `Subject ${i}`, composition: `Composition ${i}`, action: `Movement ${i}`, reference_indices: [i, (i + 1) % 3], layout: { reference_index: i, headline_position: ["top", "left", "center"][i], subject_position: ["bottom", "right", "background"][i], logo_position: "top-center" } }));
    const plan = parseCreativePlan({ brand_system: "A measured brand system", frames, logo: { reference_index: 0, x: 0.1, y: 0.1, width: 0.2, height: 0.06 }, caption_style: { color: "#ffffff", surface: "#101820", font_weight: 400 } }, 3, 3, true);
    expect(creativeImagePrompt(plan, 0, "", platformDesignSpec("Instagram", "Single Image"))).not.toMatch(UI_WORDS);
    expect(creativeVideoPrompt(plan)).not.toMatch(UI_WORDS);
  });
});
