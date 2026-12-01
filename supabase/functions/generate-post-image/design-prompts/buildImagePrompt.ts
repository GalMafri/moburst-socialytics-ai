// supabase/functions/generate-post-image/design-prompts/buildImagePrompt.ts

import { flattenSynthesis, type DesignStyleSynthesis } from "../../_shared/design-prompts/flattenSynthesis.ts";
import { headlineFrom } from "../../_shared/design-prompts/headline.ts";
import { pictureBrief } from "./pictureBrief.ts";
import {
  getPlaybookEntry,
  renderPlaybookSection,
} from "../../_shared/design-prompts/platformPlaybook.ts";

export interface BuildImagePromptInput {
  basePrompt: string;
  platform?: string;
  format?: string;
  brandIdentity?: any;
  synthesis?: DesignStyleSynthesis | null;
  // Reserved for future phases — accepted now so callers don't have to change later.
  // The current builder doesn't use these; richer prompts will pull from them.
  pillars?: Array<{ name: string; description: string }>;
  briefText?: string | null;
  brandNotes?: string | null;
  languages?: string[];
  geo?: string[];
  // End reserved.
  post?: {
    pillar?: string;
    language?: string;
    visual_direction?: string;
    copy?: string;
  };
  variantAngle?: string | null;
  slideContext?: {
    index: number;
    total: number;
  };
  /**
   * Forbid every rendered word. Set when the still is a video's anchor frame:
   * Veo treats the seed as ground truth, so a headline burned into it is stuck
   * on screen for the whole clip, and the video prompt's own "no text overlays"
   * rule cannot remove what the seed already contains.
   */
  noText?: boolean;
  /**
   * What this client's reviewers rejected before, from record-design-feedback.
   * Placed right after the brand language so it shapes the composition rather
   * than trailing it as a footnote.
   */
  learnings?: { avoid: string[]; prefer: string[] } | null;
}

const HEX_RE = /#[0-9A-Fa-f]{3,8}\b/g;

function stripHex(text: string): string {
  return text.replace(HEX_RE, "the brand color");
}

/**
 * Compose a clean, layered prompt for Gemini 3.1 Flash Image.
 *
 * Order matters — LLMs weight early tokens heavier. When the client has a
 * synthesized design language, that language leads (so the brand IS the
 * anchor); the creative direction follows as the specific application. When
 * no synthesis exists, creative direction leads. This split prevents
 * generic-flavored creative direction text from overriding strong brand
 * patterns.
 *
 * No hex codes appear anywhere in the returned string. Colors are described
 * qualitatively via the synthesis. The base prompt is sanitized of any hex
 * codes it may contain.
 */
export function buildImagePrompt(input: BuildImagePromptInput): string {
  // Fresh social references supersede report-era art direction. Keep this
  // route concise: long historic prompts recreated their props and copy even
  // when later instructions explicitly overrode them.
  if (input.synthesis?.reference_pipeline_version === 1 && input.post?.copy && !input.slideContext && !input.noText) {
    const headline = headlineFrom(input.post.copy);
    const correction = input.basePrompt.includes("CRITICAL CORRECTIONS,") ? input.basePrompt.slice(input.basePrompt.indexOf("CRITICAL CORRECTIONS,"), input.basePrompt.indexOf("CRITICAL CORRECTIONS,") + 1800) : "";
    const guide = flattenSynthesis(input.synthesis);
    const compactGuide = guide.split(/(?=### )/).map(section => section.length > 650 ? section.slice(0, 650).replace(/\s+\S*$/, "") + "." : section).join("\n");
    return [
      "Create ONE polished social graphic matching the attached client social-post references. They define visual design, not content to copy.",
      `THE ONLY VISIBLE TEXT, reproduce exactly in sentence case: "${headline}". Break into balanced lines, large and legible. No other words, caption, CTA, labels, statistics or microcopy.`,
      "Deliver the artwork edge-to-edge, never a preview of a post inside a frame. Do not render any platform name, format label, title bar or outer mat.",
      "Build the composition around this headline and one restrained visual metaphor for its meaning. Do not render a literal dashboard, scorecard, phone, product interface or fabricated performance chart. Do not use stock portraits unless this post identifies that person. Avoid generic growth arrows and scattered decorative gems. Give the headline generous breathing room.",
      stripHex(compactGuide),
      correction ? stripHex(correction) : "",
      "Use the reference typography, contrast, spacing, background treatment and text containers. Follow recurring patterns; do not copy campaign props or text from a reference. A frosted headline card is allowed when present in the references. Keep the focal point clear and the composition uncluttered.",
      "No logos, wordmarks, initials, watermarks or technical color notation. No fake UI, blank placeholders, collage or tiny unreadable copy. The headline above is the complete text. No added or omitted words."
    ].join("\n\n");
  }
  const sections: string[] = [];

  const synthesisMd = flattenSynthesis(input.synthesis);
  const hasStrongBrand = !!synthesisMd;

  // -1. SLIDE COUNT GUARD — when this call is for ONE slide of an N-slide
  //     carousel, the single-slide instruction MUST come before anything else
  //     so the model's primary instruction is "one image, one slide". Burying
  //     this section later in the prompt (as we did previously) means the
  //     model has already absorbed the brief — and if the brief leaks
  //     multi-slide language, the model produces a contact sheet despite
  //     later guardrails. Front-loading is the fix.
  if (input.slideContext) {
    const { index, total } = input.slideContext;
    const slideRole =
      index === 0
        ? `slide 1 of ${total} — the COVER / hook. A single magazine-cover composition: a strong headline + one supporting visual idea.`
        : `slide ${index + 1} of ${total} — an INTERIOR slide. One clear idea, different from the cover, but the same visual system.`;
    sections.push(
      `# CRITICAL OUTPUT FORMAT — READ THIS FIRST\n` +
        `This API call produces exactly ONE image showing exactly ONE slide of a larger series. ` +
        `You are generating ${slideRole}\n\n` +
        `**Hard, non-negotiable rules — these override any conflicting language in the brief:**\n` +
        `- Output ONE single continuous image that fills the entire canvas with this slide's content.\n` +
        `- DO NOT show multiple slides in one image.\n` +
        `- DO NOT compose a grid, contact sheet, mosaic, storyboard, or any multi-panel layout.\n` +
        `- DO NOT subdivide the canvas into sections labelled "Slide 1", "Slide 2", etc.\n` +
        `- DO NOT show thumbnails, previews, or numbered indicators of other slides.\n` +
        `- DO NOT include "1 of ${total}" overlays or progress dots unless the brief explicitly asks for them.\n` +
        `- If the creative direction below describes "a ${total}-slide carousel" or similar multi-slide framing, IGNORE that framing — render only the content relevant to THIS specific slide as a standalone post.\n` +
        `- The other ${total - 1} slide${total - 1 === 1 ? "" : "s"} ${total - 1 === 1 ? "is" : "are"} being generated by separate API calls; do not draw ${total - 1 === 1 ? "it" : "them"} in this image.\n\n` +
        `Treat this like a single magazine cover or single full-bleed editorial page. One canvas, one slide, one continuous design.`,
    );
  }

  // 0. Primary objective — sets the model's priority order before anything else.
  if (hasStrongBrand) {
    sections.push(
      `## Primary objective\n` +
        `Produce a single ready-to-post social media graphic that visually belongs to this ` +
        `client's brand — one a follower would recognise as theirs before reading a word. ` +
        `The BRAND DESIGN LANGUAGE below is binding: composition, typography, imagery treatment, ` +
        `colour usage, surface, mood and platform adaptations are rules, not suggestions.\n\n` +
        `The creative direction names the SUBJECT only — who or what appears and what the post is about. ` +
        `It does not decide the look. Layout zones, which colour fills each zone, where the subject sits, ` +
        `how any photograph is treated, where type will go: all of that comes from the brand design language. ` +
        `Where the direction describes a look the brand language forbids (a clean corporate office, ` +
        `smiling professionals, soft aspirational lighting, a generic stock scene), the brand language wins ` +
        `and the subject is re-staged inside the brand system.\n\n` +
        `Work in this order: first, from the brand design language and its platform adaptation for this ` +
        `format, fix the layout — the zones, their colours, the treatment of any photograph, the empty ` +
        `field kept for type. Then place the subject from the creative direction into that layout. ` +
        `Never the other way round.`,
    );
  } else {
    sections.push(
      `## Primary objective\n` +
        `Produce a single ready-to-post social media graphic with the look and feel of work ` +
        `a senior in-house designer would ship. Not a stock template, not abstract decoration.`,
    );
  }

  if (!input.noText && input.post?.copy) {
    sections.push(`## Approved message\n${input.post.copy}\n\nVisible headline, reproduce exactly: "${headlineFrom(input.post.copy)}". Render this headline only, with no supporting sentence, trailing word, CTA or extra caption. Do not invent a slogan, offer, statistic, score, claim or call-to-action. Reference images supply design treatment only: never copy their campaign wording, subjects, props or products. Any visual direction from an older report is subordinate to the current reference images and brand language.`);
  }

  // Picture-only generations never see the copy: wording in the brief is
  // wording the model paints, and the app's typed headline then lands on top.
  const sanitizedBase = input.noText ? pictureBrief(stripHex(input.basePrompt)) : stripHex(input.basePrompt);
  const pillarLabel = input.post?.pillar ? `\nContent pillar: ${input.post.pillar}` : "";
  const langLabel = input.post?.language ? `\nLanguage of any visible text: ${input.post.language}` : "";

  // 1. BRAND DESIGN LANGUAGE first when present — it's the binding style guide.
  //    Otherwise creative direction leads.
  if (hasStrongBrand) {
    sections.push(
      `## BRAND DESIGN LANGUAGE — REQUIRED STYLE\n` +
        `Every choice (layout, typography, imagery treatment, color application, surface, ` +
        `logo handling, mood) MUST follow the rules below. Treat each section as a hard ` +
        `requirement, not a description. If any rule conflicts with the creative direction, ` +
        `apply the rule — translate the creative direction to fit the brand, not the other way.\n\n` +
        synthesisMd.replace(/^## Brand design language\n?/, ""),
    );
    sections.push(
      `## Creative direction (what to depict)\n` +
        `${sanitizedBase}${pillarLabel}${langLabel}\n\n` +
        `Apply the BRAND DESIGN LANGUAGE above to render this brief. The brief tells you the ` +
        `subject and concept; the language above dictates the execution.`,
    );
  } else if (input.brandIdentity) {
    // No synthesis — fall back to brand_identity fields, then creative direction.
    sections.push(
      `## Creative direction\n` +
        `${sanitizedBase}${pillarLabel}${langLabel}\n\n` +
        `This is a complete, ready-to-post social media image — not a placeholder, abstract ` +
        `background, or generic stock. Treat it like work a senior social media designer would ship.`,
    );
    const fallback: string[] = ["## Brand design language"];
    if (input.brandIdentity.visual_style) {
      fallback.push(`### Visual style\n${input.brandIdentity.visual_style}`);
    }
    if (input.brandIdentity.design_elements) {
      fallback.push(`### Design elements\n${input.brandIdentity.design_elements}`);
    }
    if (input.brandIdentity.background_style) {
      fallback.push(`### Background\n${input.brandIdentity.background_style}`);
    }
    if (input.brandIdentity.tone_of_voice) {
      fallback.push(`### Tone\n${input.brandIdentity.tone_of_voice}`);
    }
    if (input.brandIdentity.font_family) {
      fallback.push(`### Typography\nPrefer ${input.brandIdentity.font_family}-style typography or a close-feel sans alternative.`);
    }
    if (fallback.length > 1) sections.push(fallback.join("\n\n"));
  } else {
    // No synthesis, no brand identity — creative direction stands alone.
    sections.push(
      `## Creative direction\n` +
        `${sanitizedBase}${pillarLabel}${langLabel}\n\n` +
        `This is a complete, ready-to-post social media image — not a placeholder, abstract ` +
        `background, or generic stock. Treat it like work a senior social media designer would ship.`,
    );
  }

  // 2a. The brand's own "never" list, repeated on its own after the direction.
  //     Inside the language it is one section of nine and the model treats it
  //     as colour; the direction that follows it usually describes exactly the
  //     scene it forbids ("attorney in a bright office"). Said again here, as
  //     the last thing before the rules of the format, it holds.
  const never = (input.synthesis?.anti_patterns || "").trim();
  if (hasStrongBrand) {
    const lines = [
      "## Never: this brand's own rules, and they beat the creative direction",
      ...(never
        ? [never.split(/(?<=[.!?])\s+/).filter((sentence) => !/\b(logo|lockup|monogram|watermark)\b/i.test(sentence)).join(" ").trim()]
        : []),
      "Never draw interface furniture: no search bars, input fields, empty button-shaped rectangles, phone or app frames, tab bars, icon rows or placeholder blocks. " +
        "A post is a picture, not a screenshot of an app.",
      "Never fill the canvas with a grid of small panels or a collage of scenes. Exactly ONE photograph or one subject in the image zone: " +
        "not two side by side, not a 2x2 of stock shots, not a strip of thumbnails. If several ideas are in the brief, pick the single strongest and drop the rest.",
      "Never depict what the creative direction describes if it is on this list: keep its subject, drop its setting, lighting, mood and styling, and re-stage the subject the way this brand shoots.",
    ].filter(Boolean);
    sections.push(lines.join("\n"));
  }

  // 2b. What the reviewers have already rejected for this client.
  if (input.learnings && (input.learnings.avoid.length || input.learnings.prefer.length)) {
    const lines: string[] = ["## Learned from this client's reviews", "Designs were rejected before for the reasons below. Treat these as brand rules."];
    for (const a of input.learnings.avoid.slice(0, 6)) lines.push(`- Avoid: ${a}`);
    for (const p of input.learnings.prefer.slice(0, 4)) lines.push(`- Prefer: ${p}`);
    sections.push(lines.join("\n"));
  }

  // 2c. A still that will carry typed text later leaves room for it.
  if (input.noText) {
    sections.push(
      `## Composition for typed text\n` +
        `The headline${input.slideContext ? ", this slide's supporting line" : " and any call-to-action"} will be set as real typography on top of this image afterwards. ` +
        `Compose for that: the zone the brand design language gives to headline type is left as a plain field ` +
        `in the brand's colour for that zone — a flat navy or red block, a plain wall, a soft depth-of-field ground — ` +
        `with nothing in it: one flat area of one colour covering at least a quarter of the canvas, part of the layout itself. ` +
        `Do NOT draw a separate box, card, panel, frame, pill, button or blank rectangle anywhere as a stand-in for text or a button; ` +
        `do NOT write the post's words, a slide counter ("1 of 5"), or any label from this brief; ` +
        `a white or light empty rectangle on the design is a failure. Everything else follows the brand's layout as usual. No text of any kind in the image itself.`,
    );
  }

  // 3. Platform & format playbook. When a slideContext is present, the renderer
  //    strips multi-slide language ("users swipe through", "cover vs interior
  //    slides") so the playbook doesn't fight the single-slide directive.
  const playbook = getPlaybookEntry(input.platform, input.format);
  sections.push(
    renderPlaybookSection(playbook, input.platform, input.format, input.slideContext),
  );

  // 4. Slide context reminder — a compact mid-prompt reinforcement of the
  //    single-slide directive established at the top. Multi-instance prompting:
  //    repeating the critical instruction in different words after the creative
  //    direction prevents the model from "forgetting" it once it's deep in
  //    rendering decisions.
  if (input.slideContext) {
    const { index, total } = input.slideContext;
    const role = index === 0 ? "the cover/hook" : `interior slide ${index + 1}`;
    sections.push(
      `## SINGLE-SLIDE OUTPUT — REMINDER\n` +
        `Reminder: this output is ONE image of ${role} of ${total}. ` +
        `One canvas, one slide, one continuous design — no grid, no contact sheet, ` +
        `no panel labels, no slide counter overlays. The other ${total - 1} ` +
        `slide${total - 1 === 1 ? "" : "s"} are being produced by separate API ` +
        `calls; do not draw them in this image.`,
    );
  }

  // 5. Underlying palette (qualitative only — NO hex codes)
  // Only emit when there's an actual design language section above to reference.
  const hasDesignLanguage = !!synthesisMd || !!input.brandIdentity;
  if (hasDesignLanguage) {
    sections.push(
      `## Underlying palette\n` +
        `Use the brand's primary, secondary, and accent colors as established in the design language above. ` +
        `Apply them per the composition patterns and color usage rules. White and neutral darks are fine for contrast.`,
    );
  }

  // 6. Variant angle (Phase 6 will populate this)
  if (input.variantAngle && input.variantAngle.trim()) {
    sections.push(`## Variant angle\n${input.variantAngle.trim()}`);
  }

  // 7. Hard constraints (short, qualitative)
  sections.push(
    `## Constraints\n` +
      `- No company logos, brand wordmarks, or watermarks — the client adds those later. ` +
      `That includes a large initial, monogram or single letter used as a background or decorative element: no letterforms anywhere except the words of the message itself.\n` +
      `- Text budget (for a still that carries text): at most three text elements — one headline, one supporting line, one call-to-action — ` +
      `at most 12 words in total and at most 6 words on any one line. Short lines set in a single clean sans-serif; nothing in a second typeface. ` +
      `Every word must be spelled exactly as written in the brief, with no letter doubled, smeared, cut off at an edge or overlapping another. ` +
      `If a line will not fit at a readable size, shorten the line rather than shrink the type.\n` +
      `- One accent colour only. The call-to-action, if there is one, is set in the brand's stated accent colour and nothing else on the canvas uses that colour. ` +
      `Every colour on the canvas comes from the palette in the design language above; introduce no colour that is not there.\n` +
      (input.noText
        ? `- **Render NO text of any kind.** No headline, no caption, no title card, no subtitle, ` +
          `no label, no signage, no lettering on props or walls, no numbers. The words in the brief ` +
          `describe what to DEPICT — they are never to be written on the image. A frame with any ` +
          `readable word in it is a failed frame.\n`
        : `- No invented company names or brand text — only use text that appears in the creative direction.\n`) +
      `- No hex color codes, RGB values, or any technical color notation visible as text in the image.\n` +
      `- One photograph only. Two or more photos tiled, split-screen or gridded on one canvas is a failed image.\n` +
      `- No stock-photo cliché or template-generator look.`,
  );

  return sections.join("\n\n");
}
