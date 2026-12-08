// 6 Dec 2026: Jonathan Wolf's thought leadership image came back as a LinkedIn
// screenshot (a search bar, an icon row and arrows around the picture). The prompt
// said "a LinkedIn post", "LinkedIn's own interface covers the top" and listed
// "search bars, buttons, tab bars, icon rows" as things never to draw. Image models
// paint the nouns they are given, negated or not. No image prompt names a platform's
// interface or any of its parts; each says what the picture is instead.
import { describe, expect, it } from "vitest";
import { buildPersonImagePrompt, buildPersonPhotoPrompt, PHOTO_NEVER, STANDING_NEVER, WRITING_FREE_SUBJECT } from "../../../supabase/functions/generate-post-image/design-prompts/personImagePrompt";
import { buildImagePrompt } from "../../../supabase/functions/generate-post-image/design-prompts/buildImagePrompt";
import { platformDesignSpec } from "../../../supabase/functions/_shared/design-prompts/aspect";
import { correctionFor } from "../../../supabase/functions/_shared/design-prompts/correction";
import { creativeImagePrompt, creativeVideoPrompt, parseCreativePlan } from "../../../supabase/functions/_shared/design-prompts/creativePlan";
import { NEUTRAL_PERSON_STYLE, NO_PEOPLE_RULE } from "../../../supabase/functions/_shared/design-prompts/personLook";

const UI_WORDS = /\binterface|search bar|input field|tab bar|icon (row|column)|\bbuttons?\b|screenshot|app frame|reply bar|profile name|duration badge|\bnavigation\b|\bnav bar\b|\btoolbar\b|\bbrowser\b/i;

// 6 Dec 2026, the remake of the same image: the prompt then said "with generous margins" and "like a printed poster",
// and the picture came back inside a white border. No prompt names a margin, border, poster or the platform; each places
// the subject by distance from the sides and says the scene fills the picture.
const BAND_WORDS = /\bmargins?\b|\bborders?\b|\bposter\b|\bpage\b|passe-?partout|\bmat(te)?\b|\bwhite edge/i;
// 8 Dec 2026: 3 of Jonathan Wolf's 7 AI photos came back framed (a white surround, white side bars, an inset panel). The
// photo prompt asked for the picture "in a 4:5 frame"; the image model drew one. A person's prompt says "picture", never "frame".
const FRAME_WORDS = /\bframe[sd]?\b/i;
const PLATFORMS = /linkedin|instagram|facebook|tiktok|youtube|pinterest|twitter|\bX post\b|stories|reels|shorts/i;

const SURFACES: Array<[string | null, string | null]> = [
  ["LinkedIn", "Single Image"], ["LinkedIn", "article"], ["LinkedIn", "Carousel"], ["Instagram", "Single Image"], ["Instagram", "Story"],
  ["Facebook", "Story"], ["Instagram", "Reel/Video"], ["TikTok", "Video"], ["YouTube", "Video"], ["YouTube", "Thumbnail"], ["Pinterest", "Pin"],
  ["X", "Single Image"], [null, "banner"], [null, null],
];

describe("no image prompt names an interface or its parts", () => {
  it.each(SURFACES)("the frame note for %s %s", (platform, format) => {
    const { note } = platformDesignSpec(platform, format);
    expect(note).not.toMatch(UI_WORDS);
    expect(note).not.toMatch(BAND_WORDS);
    expect(note).not.toMatch(PLATFORMS);
    expect(note).toMatch(/Place the hero subject .* at least \d+% below the top/);
    expect(note).toMatch(/fill the whole picture right up to all four sides/);
  });

  it("a person's image, with no look and with a learned look, for a post and an article", () => {
    for (const kind of ["post", "article"] as const) {
      for (const synthesis of [null, { imagery_style: "Flat editorial illustration", color_usage: "Cream and green", anti_patterns: "Never glossy." }]) {
        const out = buildPersonImagePrompt({ concept: "Design the image of a post. Topic: transit. Its point: time is a kind of affordability.", kind, headline: "Time is affordability", synthesis, layout: "Centre the one subject.", spec: platformDesignSpec("linkedin", kind === "article" ? "article" : "single_image") });
        expect(out).not.toMatch(UI_WORDS);
        expect(out).not.toMatch(/linkedin/i);
        expect(out.split("## The idea")[0]).not.toMatch(BAND_WORDS);
        expect(out.split("## The idea")[0]).not.toMatch(FRAME_WORDS);
        expect(out).toMatch(/at least \d+% below the top/);
      }
    }
    for (const rule of [...STANDING_NEVER, NEUTRAL_PERSON_STYLE, NO_PEOPLE_RULE]) expect(rule).not.toMatch(UI_WORDS);
    for (const rule of STANDING_NEVER) expect(rule).not.toMatch(BAND_WORDS);
  });

  it("an AI photo in the person's photo style, and with none", () => {
    for (const photo of [null, { summary: "Warm natural-light shots of sites", setting: "Building sites and offices", light_and_colour: "Golden hour", framing: "Wide, low angle", finish: "Soft grain" }]) {
      const out = buildPersonPhotoPrompt({ concept: "Topic: housing. Its point: delay is a cost.", kind: "post", photo, spec: platformDesignSpec("linkedin", "single_image") });
      expect(out).not.toMatch(UI_WORDS);
      expect(out).not.toMatch(BAND_WORDS);
      expect(out.split("## The idea")[0]).not.toMatch(FRAME_WORDS);
      expect(out).not.toMatch(PLATFORMS);
      expect(out).toMatch(/realistic photograph/);
    }
    for (const rule of PHOTO_NEVER) expect(rule).not.toMatch(BAND_WORDS);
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
    expect(correctionFor({ off_brand: true } as never, {})).not.toMatch(BAND_WORDS);
  });

  it("the reference creative's frame and video prompts", () => {
    const frames = Array.from({ length: 3 }, (_, i) => ({ headline: `Message ${i}`, subject: `Subject ${i}`, composition: `Composition ${i}`, action: `Movement ${i}`, reference_indices: [i, (i + 1) % 3], layout: { reference_index: i, headline_position: ["top", "left", "center"][i], subject_position: ["bottom", "right", "background"][i], logo_position: "top-center" } }));
    const plan = parseCreativePlan({ brand_system: "A measured brand system", frames, logo: { reference_index: 0, x: 0.1, y: 0.1, width: 0.2, height: 0.06 }, caption_style: { color: "#ffffff", surface: "#101820", font_weight: 400 } }, 3, 3, true);
    expect(creativeImagePrompt(plan, 0, "", platformDesignSpec("Instagram", "Single Image"))).not.toMatch(UI_WORDS);
    expect(creativeImagePrompt(plan, 0, "", platformDesignSpec("Instagram", "Single Image"))).not.toMatch(BAND_WORDS);
    expect(creativeVideoPrompt(plan)).not.toMatch(UI_WORDS);
  });
});

// 8 Dec 2026: three of six Wendover photos showed invented writing (a certificate naming "John D.", a misspelled
// building plan, a labeled tag): the scene the model chose was paper, and paper comes out written on.
describe("an AI photo's subject carries no writing", () => {
  it("steers the subject away from paper, labels, signs and screens", () => {
    const out = buildPersonPhotoPrompt({ concept: "Topic: training. Its point: train for the conversation.", kind: "post", photo: null, spec: platformDesignSpec("linkedin", "single_image") });
    expect(out).toContain(WRITING_FREE_SUBJECT);
    expect(out.indexOf(WRITING_FREE_SUBJECT)).toBeLessThan(out.indexOf("## Never"));
    expect(WRITING_FREE_SUBJECT).toMatch(/certificate/);
    expect(WRITING_FREE_SUBJECT).toMatch(/plan/);
    expect(WRITING_FREE_SUBJECT).toMatch(/label/);
  });
});
