// supabase/functions/_shared/design-prompts/personLook.ts
//
// generate-post-image's opt-in person look (spec:
// docs/superpowers/specs/2026-11-29-thought-leadership-design.md, 8.7). A
// call with person_id makes an image for a thought leadership person: the
// function loads the person itself (a caller never passes reference paths),
// checks the person belongs to the call's client, and uses the graphic style
// the person's learning stored (tl_people.look, written by
// thought-leadership/learn/learnJob.ts) in place of the client's. A person
// with no look gets a neutral style (NEUTRAL_PERSON_STYLE), never the
// company's. Either way the image shows no realistic people, faces or events.

import type { DesignStyleSynthesis } from "./flattenSynthesis.ts";

/** What resolveBrandContext takes in place of the client's synthesis and references. */
export interface PersonLookInput {
  synthesis: DesignStyleSynthesis;
  /** Only the images the learning kept as graphics, in the design-references bucket. */
  referencePaths: string[];
}

/**
 * How a person's own photographs look (learned with the look, never of people or faces), for an AI photo in their style.
 * 6 Dec 2026, owner: people who post photos got no look, or a look made from one stray graphic; "ask if they want an ai photo in xyz style".
 */
export interface PersonPhotoStyle {
  /** A few words for the menu: "warm, natural-light shots of sites and offices". */
  summary: string;
  setting?: string;
  light_and_colour?: string;
  framing?: string;
  finish?: string;
  /** The shape the person's photos share (personShape.ts). */
  aspect?: string | null;
}

/**
 * The version of the look learning. A person whose stored look is older is brought onto the current learning by the
 * daily upgrade sweep (enqueue_tl_look_upgrades, called with this number), and their images are remade (8 Dec 2026).
 */
export const LOOK_VERSION = 2;

/** The learning version a stored look came from: 1 for a look from before versions. */
export function lookVersion(look: unknown): number {
  const v = look && typeof look === "object" ? (look as Record<string, unknown>).version : undefined;
  return typeof v === "number" && Number.isInteger(v) && v >= 1 ? v : 1;
}

/** The fewest of a person's own graphics that make a card style: one image is a one-off (Neria Baruch's look was one meme). */
export const MIN_GRAPHICS = 2;
/** The fewest of a person's own photos that make a photo style. */
export const MIN_PHOTOS = 2;

const PHOTO_FIELDS = ["setting", "light_and_colour", "framing", "finish"] as const;

/** A stored photo style, or null when it has no summary. */
export function photoStyleOf(v: unknown): PersonPhotoStyle | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  const summary = typeof r.summary === "string" ? r.summary.replace(/\s+/g, " ").trim() : "";
  if (!summary) return null;
  const out: PersonPhotoStyle = { summary };
  for (const k of PHOTO_FIELDS) if (typeof r[k] === "string" && (r[k] as string).trim()) out[k] = (r[k] as string).trim();
  if (typeof r.aspect === "string") out.aspect = r.aspect;
  return out;
}

/** The stable code of the refusal of a client whose synthesis is from the first reference pipeline. */
export const REFERENCE_PIPELINE_V1 = "reference_pipeline_v1";

/** Added to every person image's prompt. */
export const NO_PEOPLE_RULE =
  "This image shows no realistic people, faces or events: no photographs or lifelike renderings of anyone, real or invented. " +
  "Show the idea through objects, shapes, space and light, in the person's own medium.";

/**
 * What a person's reference images are, said before them (in place of the
 * calendar's "the client's own published designs"): the person's own posts,
 * whose design language the image keeps, while this post's idea decides what
 * is shown, so the person's images differ from post to post.
 */
export const PERSON_REFERENCES_NOTE =
  "These are images from this person's own LinkedIn posts: they are the brand here. Keep their design language (typography, colour, " +
  "surfaces, how type and image share the canvas) so the new image looks like it came from the same person. Do not repeat their objects, " +
  "scenes, metaphors or words: this post has its own idea, and the image shows THAT idea with a visual made for it. " +
  "Ignore any logo, monogram, watermark or lockup you see in them: this image has none.";

/** The style of a person's image while the person has no look of their own: neutral, and never the company's. */
export const NEUTRAL_PERSON_STYLE =
  "## Style\nThis person has no visual history yet. Use a clean, neutral editorial style: a light or soft-toned ground, one restrained accent colour, " +
  "a simple sans-serif, generous space and one clear visual for this post's idea. Do not imitate any company's branding.";

/** How many of the person's reference images go with one image. All of them anchored every image to the same few pictures (QA 2 Dec 2026, TL images). */
export const PERSON_REFERENCES_PER_IMAGE = 3;

/**
 * The references for one piece's image: a window of the person's references that
 * moves by one with each seed (the piece's place in the plan plus its earlier
 * images), so neighbouring pieces see different pictures and each sees fewer,
 * which also sends less to the model.
 */
export function rotateReferences(paths: string[], seed: number, n = PERSON_REFERENCES_PER_IMAGE): string[] {
  if (paths.length <= n) return [...paths];
  const start = ((Math.trunc(seed) % paths.length) + paths.length) % paths.length;
  return Array.from({ length: n }, (_, k) => paths[(start + k) % paths.length]);
}

export function withNoPeopleRule(prompt: string): string {
  return `${prompt}\n\n## People\n${NO_PEOPLE_RULE}`;
}

const asPaths = (v: unknown): string[] => (Array.isArray(v) ? v.filter((p): p is string => typeof p === "string" && p.length > 0) : []);

/**
 * The person's look, read with the service role. An error (answered 400 by
 * the function) when the call names no client, the person is unknown, or the
 * person belongs to another client. { look: null } for a person with no look
 * of their own.
 */
// deno-lint-ignore no-explicit-any
export async function loadPersonLook(db: any, personId: string, clientId: string | null): Promise<{ look: PersonLookInput | null; photo: PersonPhotoStyle | null } | { error: string }> {
  if (!clientId) return { error: "A person's image needs the client it is for." };
  const { data, error } = await db.from("tl_people").select("id, client_id, look").eq("id", personId).maybeSingle();
  if (error) throw new Error(`Could not read the person: ${error.message}`);
  if (!data || data.client_id !== clientId) return { error: "That person is not at this client." };
  const look = data.look as { synthesis?: unknown; reference_paths?: unknown; photo_style?: unknown } | null;
  const photo = photoStyleOf(look?.photo_style);
  if (!look || !look.synthesis || typeof look.synthesis !== "object") return { look: null, photo };
  const synthesis = look.synthesis as DesignStyleSynthesis & { source_count?: unknown };
  const referencePaths = asPaths(look.reference_paths);
  // A look learned before MIN_GRAPHICS (from one image, such as a meme) is no look: the person gets the neutral style.
  const count = Number.isFinite(Number(synthesis.source_count)) ? Number(synthesis.source_count) : referencePaths.length;
  if (count < MIN_GRAPHICS) return { look: null, photo };
  return { look: { synthesis, referencePaths }, photo };
}
