// supabase/functions/generate-post-image/design-prompts/personImagePrompt.ts
//
// The prompt of a thought leadership person's image (generate-post-image with
// person_id). QA 2 Dec 2026, TL images: the person's image went through the
// calendar's brand prompt, which is built for a company's posts: "binding"
// brand rules read as a scene to repeat, a LinkedIn playbook that asks for
// "data-viz energy" and "a data point", a 1.91:1 aspect while the canvas is
// 16:9, a three-text-elements budget against a headline-only rule, and a
// headline of up to 12 words for the image model to spell. This builder says
// one thing in order: the one idea, the person's look as a system (never a
// scene), this post's layout, the words (a short exact headline or none), and
// the person's own "never" list, always, last.

import { type DesignStyleSynthesis, withoutMarkSentences } from "../../_shared/design-prompts/flattenSynthesis.ts";
import { NEUTRAL_PERSON_STYLE, type PersonPhotoStyle } from "../../_shared/design-prompts/personLook.ts";
import { FULL_BLEED, placement, type PlatformDesignSpec } from "../../_shared/design-prompts/aspect.ts";

export interface PersonImagePromptInput {
  /** What the image is about (the piece's topic, point and why it matters now). */
  concept: string;
  kind: "post" | "article";
  /** The only words in the image, at most a few: null for an image with no words at all. */
  headline: string | null;
  /** The person's learned look; null for a person with no look yet. */
  synthesis: DesignStyleSynthesis | null;
  /** How this post is laid out (imageJob LAYOUTS). */
  layout?: string | null;
  spec: PlatformDesignSpec;
}

const HEX_RE = /#[0-9A-Fa-f]{3,8}\b/g;

/** A field cut at a sentence end when it runs long, so one long field cannot outweigh the idea. */
export function capText(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("; "));
  return (end > max * 0.5 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, "") + ".").trim();
}

const clean = (v: unknown, max: number): string => (typeof v === "string" ? capText(withoutMarkSentences(v).replace(HEX_RE, "the person's colour"), max) : "");

/** Each word's letters, so the model spells it the way it was written: AGENCY MODEL -> A-G-E-N-C-Y  M-O-D-E-L. */
export function spelled(headline: string): string {
  return headline.split(/\s+/).filter(Boolean).map((w) => [...w.toUpperCase()].join("-")).join("  ");
}

/** What every image of every person never contains, whatever the person's look says. */
export const STANDING_NEVER = [
  "No charts, graphs, dashboards, tables, scorecards, statistics, percentages or invented numbers.",
  // 6 Dec 2026: this line listed search bars, buttons and icon rows, and the image model drew them (Jonathan Wolf's
  // image came back framed as a LinkedIn page); "like a printed poster" then brought a poster's white border. Image models
  // paint the nouns they are given, so this is said as what the image is.
  "A full-bleed image: the scene runs off all four sides of the picture.",
  "No logos, wordmarks, initials, monograms or watermarks.",
  "No collage, grid, split screen or several scenes, and no second subject competing with the first.",
  "No stock business cliches: handshakes, laptops with coffee, glowing light bulbs, rising arrows, gears, puzzle pieces.",
] as const;

export function buildPersonImagePrompt(i: PersonImagePromptInput): string {
  const s = i.synthesis;
  // No platform is named: "LinkedIn" and "its interface" in this prompt made the model paint LinkedIn's page around the picture (6 Dec 2026).
  const what = i.kind === "article" ? "the cover of an article" : "a professional's post";
  const sections: string[] = [];

  sections.push(
    `## The image\nMake ONE finished image for ${what}, as a ${i.spec.aspect} picture. ` +
      `${placement(i.spec.safe)} ${FULL_BLEED}` +
      (i.kind === "article" ? " An article cover is also shown as a small thumbnail: the subject must read at a glance when small and sit near the centre." : ""),
  );

  sections.push(
    `## The idea: one concept\n${i.concept.replace(HEX_RE, "the person's colour").trim()}\n\n` +
      `Show this idea as ONE focal subject: a single visual metaphor invented for this idea. One subject, one point of focus, no secondary scenes.`,
  );

  const field = (label: string, v: unknown, max: number) => {
    const t = clean(v, max);
    return t ? `### ${label}\n${t}` : "";
  };
  const look = s
    ? [
        field("Medium and imagery", s.imagery_style, 450),
        field("Colour", s.color_usage, 350),
        field("Surface and texture", s.surface_and_texture, 300),
        field("Mood", s.mood_and_voice_visual, 300),
        field("Composition habits", s.composition_patterns, 350),
        i.headline ? field("Typography", s.typography_treatment, 350) : "",
      ].filter(Boolean)
    : [];
  if (look.length) {
    sections.push(
      `## The person's look: a system, not a scene\n` +
        `This is how this person's images are made, learned from their own graphics. Keep its medium, lighting, palette, surfaces${i.headline ? ", typography" : ""} and mood so the image is recognisably theirs. ` +
        `It never says what is IN this image. Do not reuse any object, scene or prop named below or shown in the reference images: choose the subject from the idea above.\n\n` +
        look.join("\n\n"),
    );
  } else {
    sections.push(NEUTRAL_PERSON_STYLE);
  }

  if (i.layout?.trim()) {
    sections.push(`## Layout of this post\n${i.layout.trim()}\nThis layout comes before the composition habits above. It never comes before the Never list below.`);
  }

  if (i.headline) {
    sections.push(
      `## The only words in the image\n"${i.headline}"\n` +
        `Spell it exactly, letter by letter: ${spelled(i.headline)}. Set it large, on at most two lines, with every letter whole, evenly spaced and clear of the edges and of the subject. ` +
        `No other words, numbers, labels, captions or call-to-action anywhere, and no lettering on props or walls.`,
    );
  } else {
    sections.push(`## Words\nThe image has no words, letters or numbers at all: no headline, caption, label, signage or lettering on props. It is a picture only.`);
  }

  const never = clean(s?.anti_patterns, 1200);
  sections.push(
    [
      "## Never (the person's own rules, then the standing ones; these beat everything above)",
      never,
      ...STANDING_NEVER,
    ].filter(Boolean).join("\n"),
  );

  sections.push("Before finishing, check: one subject, nothing from the Never list, and only the words given above.");
  return sections.join("\n\n");
}

export interface PersonPhotoPromptInput {
  concept: string;
  kind: "post" | "article";
  /** The person's own photo style; null makes a plain editorial photograph. */
  photo: PersonPhotoStyle | null;
  spec: PlatformDesignSpec;
}

/**
 * The subject is chosen with no writing on it. 8 Dec 2026: three of six Wendover photos showed invented writing (a
 * certificate naming "John D.", a misspelled building plan, a labeled tag): banning words was not enough once the
 * scene the model picked was paper, which it fills with made-up words.
 */
export const WRITING_FREE_SUBJECT =
  "Pick a subject that carries no writing: never papers, documents, books, a plan or drawing, notes, a certificate, a tag or label, a sign or a screen. Show the idea through a place, a material, a tool or an everyday object instead.";

/** What an AI photo never contains, whatever the person's photos show. */
export const PHOTO_NEVER = [
  "No words, letters, numbers, captions, signage or lettering anywhere in the picture.",
  "No logos, wordmarks, initials, monograms or watermarks.",
  "No charts, screens with data, dashboards or invented numbers.",
  "One photograph: no collage, grid, split screen or second scene.",
  "No stock business cliches: handshakes, laptops with coffee, glowing light bulbs, rising arrows, gears, puzzle pieces.",
] as const;

/**
 * An AI photograph in the person's own photo style (6 Dec 2026, owner: "ask if they want an ai photo in xyz style"). It
 * keeps how the person's photos are taken (setting, light, framing, finish) and shows this post's idea as a real place or
 * object, with no people (withNoPeopleRule is added after) and no words.
 */
export function buildPersonPhotoPrompt(i: PersonPhotoPromptInput): string {
  const what = i.kind === "article" ? "the cover of an article" : "a professional's post";
  const p = i.photo;
  const sections: string[] = [
    `## The image\nMake ONE realistic photograph for ${what}, as a ${i.spec.aspect} picture. ${placement(i.spec.safe)} ${FULL_BLEED}`,
    `## The idea: one subject\n${i.concept.replace(HEX_RE, "the person's colour").trim()}\n\n` +
      "Show this idea as ONE real scene or object a photographer could find or set up: a place, a material, a tool or a detail that stands for it. One subject, one point of focus. " +
      WRITING_FREE_SUBJECT,
  ];
  const field = (label: string, v: unknown, max: number) => {
    const t = clean(v, max);
    return t ? `### ${label}\n${t}` : "";
  };
  const style = p
    ? [field("In short", p.summary, 200), field("Setting", p.setting, 350), field("Light and colour", p.light_and_colour, 350), field("Framing", p.framing, 300), field("Finish", p.finish, 300)].filter(Boolean)
    : [];
  sections.push(
    style.length
      ? "## The person's photo style\nThis is how this person's own photographs look. Take this photograph the same way, so it sits naturally among theirs. " +
          "It says how the photo is taken, never what is in it: the subject comes from the idea above.\n\n" + style.join("\n\n")
      : "## Photo style\nA natural editorial photograph: real light, true colour, a shallow depth of field and an uncluttered background.",
  );
  sections.push(["## Never (these beat everything above)", ...PHOTO_NEVER].join("\n"));
  sections.push("Before finishing, check: one real photograph, one subject, no words, nothing from the Never list.");
  return sections.join("\n\n");
}
